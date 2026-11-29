package lila.relay

import chess.tiebreak.Tiebreak
import chess.{ FideTC, TournamentClock }
import io.mola.galimatias.URL
import reactivemongo.api.bson.Macros.Annotations.Key
import scalalib.model.Language

import java.time.ZoneId

import lila.core.id.ImageId
import lila.core.net.Continent
import lila.core.study.Visibility
import lila.memo.{ Dimensions, PicfitUrl }

case class RelayTour(
    @Key("_id") id: RelayTourId,
    name: RelayTour.Name,
    info: RelayTour.Info,
    markup: Option[Markdown] = None,
    ownerIds: NonEmptyList[UserId],
    createdAt: Instant,
    visibility: Visibility,
    tier: Option[RelayTour.Tier], // if present, it's an official broadcast
    active: Boolean, // a round is scheduled or ongoing
    live: Option[Boolean], // a round is live, i.e. started and not finished
    syncedAt: Option[Instant], // last time a round was synced
    spotlight: Option[RelayTour.Spotlight] = None,
    showScores: Boolean = true,
    showRatingDiffs: Boolean = true,
    tiebreaks: Option[List[Tiebreak]] = None,
    teamTable: Boolean = false,
    players: Option[RelayPlayersTextarea] = None,
    teams: Option[RelayTeamsTextarea] = None,
    showTeamScores: Boolean = false,
    image: Option[ImageId] = None,
    dates: Option[RelayTour.Dates] = None, // denormalized from round dates
    pinnedStream: Option[RelayPinnedStream] = None,
    extraStreams: Option[List[RelayPinnedStream]] = None, // admin-curated, listed in the streamer menu
    note: Option[String] = None,
    orphanWarn: Boolean = true
):
  def slug = name.toSlug

  def withRounds(rounds: List[RelayRound]) = RelayTour.WithRounds(this, rounds)

  def official = tier.isDefined

  def extraStreamList: List[RelayPinnedStream] = extraStreams.orZero

  def hasCuratedStreams = pinnedStream.isDefined || extraStreamList.nonEmpty

  def isOwnedBy[U: UserIdOf](u: U): Boolean = ownerIds.contains(u.id)

  def communityOwner: Option[UserId] = tier.isEmpty.option(ownerIds.head)

  def giveOfficialToBroadcasterIf(cond: Boolean) =
    if !cond || official == isOwnedBy(UserId.broadcaster) then this
    else
      copy(
        ownerIds =
          if official then ownerIds.append(UserId.broadcaster)
          else ownerIds.filterNot(_ == UserId.broadcaster).toNel | ownerIds
      )

  def call = routes.RelayTour.show(slug, id)

  def tierIs(selector: RelayTour.Tier.Selector) = tier.has(selector(RelayTour.Tier))

  def isPublic = visibility == Visibility.public
  def isPrivate = visibility == Visibility.`private`

  def canView(using me: Option[Me]) = !isPrivate || me.so(isOwnedBy)

  def daysSinceFinished =
    import java.time.temporal.ChronoUnit
    dates.flatMap(_.end).map(ChronoUnit.DAYS.between(_, nowInstant))

object RelayTour:

  val maxRelays = Max(64)

  opaque type Name = String
  object Name extends OpaqueString[Name]:
    extension (name: Name)
      def translate(using lila.core.i18n.Translate): String = RelayI18n(name)
      def toSlug =
        val s = scalalib.StringOps.slug(name.value)
        if s.isEmpty then "-" else s

  enum Tier(val v: Int):
    case normal extends Tier(3)
    case high extends Tier(4)
    case best extends Tier(5)
    def key = toString

  object Tier:
    type Selector = RelayTour.Tier.type => RelayTour.Tier

    given cats.Order[Tier] = cats.Order.by(_.v)

    def apply(s: Selector) = s(Tier)

    val byV = values.mapBy(_.v)
    val byKey = values.mapBy(_.key)
    val options = List(
      "" -> "Non official",
      normal.v.toString -> "Official: normal tier",
      high.v.toString -> "Official: high tier",
      best.v.toString -> "Official: best tier"
    )

  case class Info(
      format: Option[String],
      tc: Option[String],
      fideTC: Option[FideTC],
      location: Option[String],
      timeZone: Option[ZoneId],
      players: Option[String],
      website: Option[URL],
      standings: Option[URL],
      regulations: Option[URL]
  ):
    def nonEmpty =
      List(format, tc, fideTC, location, players, website, standings, regulations).exists(_.nonEmpty)
    override def toString = List(format, tc, fideTC, location, players).flatten.mkString(" | ")
    lazy val fideTCOrGuess: FideTC = fideTC | FideTC.standard
    def timeZoneOrDefault: ZoneId = timeZone | ZoneId.systemDefault
    def clock: Option[TournamentClock] = tc.flatMap(TournamentClock.parse(false))

  case class Dates(start: Instant, end: Option[Instant])

  case class Spotlight(
      enabled: Boolean,
      language: Language,
      title: Option[String],
      continent: Option[Continent] = none
  ):
    def isEmpty = !enabled && specialLanguage.isEmpty && title.isEmpty && continent.isEmpty
    def visibleFrom(c: Option[Continent]) = continent.forall(c.contains)
    def specialLanguage: Option[Language] = (language != lila.core.i18n.defaultLanguage).option(language)

  case class WithRounds(tour: RelayTour, rounds: List[RelayRound])

  case class WithLastRound(tour: RelayTour, round: RelayRound, group: Option[RelayGroup.Name])
      extends RelayRound.AndTourAndGroup:
    def link = round
    def display = round

  case class WithFirstRound(tour: RelayTour, round: RelayRound, group: Option[RelayGroup.Name])
      extends RelayRound.AndTourAndGroup:
    def link = round
    def display = round

  case class TourPreview(
      @Key("_id") id: RelayTourId,
      name: Name,
      active: Boolean,
      live: Option[Boolean]
  )

  case class WithGroup(tour: RelayTour, group: Option[RelayGroup])
  case class WithGroupTours(tour: RelayTour, group: Option[RelayGroup.WithTours])

  object thumbnail:
    enum Size(val width: Int, aspectRatio: Float = 2.0f):
      def height: Int = (width / aspectRatio).toInt
      def dimensions = Dimensions(width, height)
      case Large extends Size(800)
      case Small extends Size(400)
      case Small16x9 extends Size(400, 16.0f / 9)
    type SizeSelector = thumbnail.type => Size

    def apply(picfitUrl: PicfitUrl, image: ImageId, size: SizeSelector) =
      picfitUrl.thumbnail(image)(size(thumbnail).dimensions)

  def makeId = RelayTourId(scalalib.ThreadLocalRandom.nextString(8))

  private[relay] def tierPriority(t: RelayTour) = -t.tier.so(_.v)
