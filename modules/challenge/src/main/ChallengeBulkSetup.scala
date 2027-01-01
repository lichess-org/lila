package lila.challenge

import cats.mtl.Handle.*
import chess.format.Fen
import chess.variant.{ FromPosition, Variant }
import chess.{ ByColor, Clock, Rated }
import org.apache.pekko.stream.scaladsl.*
import play.api.data.*
import play.api.data.Forms.*
import play.api.libs.json.Json
import scalalib.ThreadLocalRandom
import scalalib.model.Days
import scalalib.net.Bearer

import lila.common.Form.into
import lila.core.data.Template
import lila.core.game.GameRule
import lila.game.IdGenerator
import lila.oauth.{ EndpointScopes, OAuthScope, OAuthServer }

final class ChallengeBulkSetup(setupForm: lila.core.setup.SetupForm):

  import ChallengeBulkSetup.*

  private def timestampInNearFuture = longNumber(
    min = 0,
    max = nowInstant.plusDays(7).toMillis
  )

  def form(using Me) = Form[BulkFormData](
    mapping(
      "players" -> nonEmptyText
        .verifying("Not enough tokens", t => extractTokenPairs(t).nonEmpty)
        .verifying(
          s"Too many tokens (max: ${maxGamesPerBulk * 2})",
          t => extractTokenPairs(t).sizeIs <= maxGamesPerBulk || unlimitedUser
        ),
      setupForm.variant,
      setupForm.clock,
      setupForm.optionalDays,
      "fen" -> optional(lila.common.Form.fen.mapping),
      "rated" -> boolean.into[Rated],
      "pairAt" -> optional(timestampInNearFuture),
      "startClocksAt" -> optional(timestampInNearFuture),
      setupForm.message,
      setupForm.rules
    ) {
      (
          tokens: String,
          variant: Option[Variant.LilaKey],
          clock: Option[Clock.Config],
          days: Option[Days],
          fen: Option[Fen.Full],
          rated: Rated,
          pairTs: Option[Long],
          clockTs: Option[Long],
          message: Option[String],
          rules: Option[Set[GameRule]]
      ) =>
        BulkFormData(
          tokens,
          Variant.orDefault(variant),
          clock,
          days,
          rated,
          pairTs.map(millisToInstant),
          clockTs.map(millisToInstant),
          message.map(Template.apply),
          ~rules,
          fen
        ).autoVariant
    }(_ => None)
      .verifying(
        "clock or correspondence days required",
        c => c.clock.isDefined || c.days.isDefined
      )
      .verifying("invalidFen", _.validFen)
      .verifying(
        "Tokens must be unique for real-time games (not correspondence)",
        data =>
          data.allowMultiplePairingsPerUser || {
            val tokens = extractTokenPairs(data.tokens).view.flatMap { case (w, b) => Vector(w, b) }.toVector
            tokens.size == tokens.distinct.size
          }
      )
  )

final class ChallengeBulkSetupApi(
    oauthServer: OAuthServer,
    idGenerator: IdGenerator
)(using Executor, org.apache.pekko.stream.Materializer, lila.core.config.RateLimit):

  import ChallengeBulkSetup.*

  private val rateLimit = lila.memo.RateLimit[UserId](
    credits = maxGamesPerTenMinutes * 3,
    duration = 10.minutes,
    limiterKey = "challenge.bulk"
  )

  private val endpointScopes = OAuthScope.select(_.Challenge.Write, _.Web.Takex3).into(EndpointScopes)

  def apply(data: BulkFormData)(using me: Me): FuRaise[ScheduleError, ScheduledBulk] =
    Source(extractTokenPairs(data.tokens))
      .mapConcat: (whiteToken, blackToken) =>
        List(whiteToken, blackToken) // flatten now, re-pair later!
      .mapAsync(8): token =>
        allow:
          oauthServer
            .auth(token -> none, endpointScopes)
            .map(Right(_))
        .rescue: err =>
          fuccess(Left(BadToken(token, err)))
      .runFold[Either[List[BadToken], List[UserId]]](Right(Nil)):
        case (Left(bads), Left(bad)) => Left(bad :: bads)
        case (Left(bads), _) => Left(bads)
        case (Right(_), Left(bad)) => Left(bad :: Nil)
        case (Right(users), Right(scoped)) => Right(scoped.me.userId :: users)
      .flatMap:
        case Left(errors) => ScheduleError.BadTokens(errors.reverse).raise
        case Right(allPlayers) =>
          lazy val dups = allPlayers
            .groupBy(identity)
            .view
            .mapValues(_.size)
            .collect:
              case (u, nb) if nb > 1 => u
            .toList
          if !data.allowMultiplePairingsPerUser && dups.nonEmpty
          then ScheduleError.DuplicateUsers(dups).raise
          else
            val pairs = allPlayers.reverse
              .grouped(2)
              .collect { case List(w, b) => (w, b) }
              .toList
            val nbGames = pairs.size
            val cost =
              if unlimitedUser then 0
              else nbGames * (if me.isVerifiedOrChallengeAdmin || me.isApiHog then 1 else 3)
            rateLimit(me.userId, ScheduleError.RateLimited.raise, cost = cost):
              lila.mon.api.challenge.bulk.scheduleNb(me.userId).increment(nbGames)
              idGenerator
                .games(nbGames)
                .map(_.toList.zip(pairs))
                .map:
                  _.map:
                    case (id, (w, b)) => ScheduledGame(id, w, b)
                .map:
                  ScheduledBulk(
                    id = ThreadLocalRandom.nextString(8),
                    by = me.userId,
                    _,
                    data.variant,
                    data.clockOrDays,
                    data.rated,
                    pairAt = data.pairAt | nowInstant,
                    startClocksAt = data.startClocksAt,
                    message = data.message,
                    rules = data.rules,
                    scheduledAt = nowInstant,
                    fen = data.fen.filterNot(_.isInitial)
                  )

object ChallengeBulkSetup:

  val maxGamesPerBulk = 500
  val maxGamesPerTenMinutes = 500
  val maxGamesPending = 1000
  val maxBulks = 20

  def unlimitedUser(using me: Me) = me.is(UserId.t3)

  case class BadToken(token: Bearer, error: OAuthServer.AuthError)

  case class ScheduledGame(id: GameId, white: UserId, black: UserId):
    def userIds = ByColor(white, black)

  type ID = String
  import reactivemongo.api.bson.Macros.Annotations.Key
  case class ScheduledBulk(
      @Key("_id") id: ID,
      by: UserId,
      games: List[ScheduledGame],
      variant: Variant,
      clock: Either[Clock.Config, Days],
      rated: Rated,
      pairAt: Instant,
      startClocksAt: Option[Instant],
      scheduledAt: Instant,
      message: Option[Template],
      rules: Set[GameRule] = Set.empty,
      pairedAt: Option[Instant] = None,
      fen: Option[Fen.Full] = None
  ):
    private def userSet = games.flatMap(g => List(g.white, g.black)).toSet
    // players can have many correspondence games at once, but only one real-time game
    def collidesWith(other: ScheduledBulk) = clock.isLeft && other.clock.isLeft && {
      pairAt == other.pairAt || startClocksAt.exists(other.startClocksAt.contains)
    } && userSet.exists(other.userSet.contains)
    def nonEmptyRules = rules.nonEmpty.option(rules)
    def perfType = lila.rating.PerfType(variant, chess.Speed(clock.left.toOption))

  enum ScheduleError:
    case BadTokens(tokens: List[BadToken])
    case DuplicateUsers(users: List[UserId])
    case RateLimited

  case class BulkFormData(
      tokens: String,
      variant: Variant,
      clock: Option[Clock.Config],
      days: Option[Days],
      rated: Rated,
      pairAt: Option[Instant],
      startClocksAt: Option[Instant],
      message: Option[Template],
      rules: Set[GameRule],
      fen: Option[Fen.Full] = None
  ):
    def clockOrDays = clock.toLeft(days | Days(3))

    def allowMultiplePairingsPerUser = clock.isEmpty

    def validFen = Variant.isValidInitialFen(variant, fen)

    def autoVariant =
      if variant.standard && fen.exists(!_.isInitial) then copy(variant = FromPosition)
      else this

  def toJson(bulk: ScheduledBulk) =
    import bulk.*
    import lila.common.Json.given
    import lila.game.JsonView.given
    Json
      .obj(
        "id" -> id,
        "games" -> games.map: g =>
          Json.obj(
            "id" -> g.id,
            "white" -> g.white,
            "black" -> g.black
          ),
        "variant" -> variant.key,
        "rated" -> rated,
        "pairAt" -> pairAt,
        "startClocksAt" -> startClocksAt,
        "scheduledAt" -> scheduledAt,
        "pairedAt" -> pairedAt
      )
      .add("clock" -> bulk.clock.left.toOption.map: c =>
        Json.obj(
          "limit" -> c.limitSeconds,
          "increment" -> c.incrementSeconds
        ))
      .add("correspondence" -> bulk.clock.toOption.map: days =>
        Json.obj("daysPerTurn" -> days))
      .add("message" -> message.map(_.value))
      .add("rules" -> nonEmptyRules)
      .add("fen" -> fen)

  private[challenge] def extractTokenPairs(str: String): List[PairOf[Bearer]] =
    str
      .split(',')
      .view
      .map(_.split(":"))
      .collect:
        case Array(w, b) =>
          w.trim -> b.trim
      .collect:
        case (w, b) if w.nonEmpty && b.nonEmpty => (Bearer(w), Bearer(b))
      .toList
