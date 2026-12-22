package lila.oauth

import org.apache.pekko.stream.scaladsl.Source
import play.api.libs.json.*
import reactivemongo.api.bson.*
import reactivemongo.pekkostream.cursorProducer
import scalalib.net.{ Bearer, UserAgent }

import lila.common.Json.given
import lila.core.misc.oauth.{ AccessTokenId, TokenRevoke }
import lila.core.net.Origin
import lila.db.dsl.{ *, given }

final class AccessTokenApi(
    coll: Coll,
    cacheApi: lila.memo.CacheApi,
    userApi: lila.core.user.UserApi
)(using Executor, org.apache.pekko.stream.Materializer):

  import OAuthScope.given
  import AccessToken.{ BSONFields as F, given }

  private def createAndRotate(token: AccessToken): Fu[AccessToken] = for
    oldDocs <- coll
      .find(bdoc(F.userId -> token.userId, F.clientOrigin -> token.clientOrigin), bdoc(F.id -> true).some)
      .sort(bdoc(F.usedAt -> -1, F.created -> -1))
      .skip(30)
      .cursor[Bdoc](ReadPref.sec)
      .listAll()
    oldIds = oldDocs.flatMap(_.getAsOpt[AccessTokenId](F.id))
    _ <- oldIds.nonEmpty.so:
      coll.delete.one(bdoc(F.id.in(oldIds))).void
    _ <- coll.insert.one(token)
  yield
    lila.common.Bus.pub(AccessToken.Create(token))
    token

  def create(setup: OAuthTokenForm.Data, isStudent: Boolean)(using me: MyId, ua: UserAgent): Fu[AccessToken] =
    for
      noBot <- fuccess(isStudent) >>| userApi.isManaged(me)
      plain = Bearer.randomPersonal()
      token = AccessToken(
        id = AccessToken.idFrom(plain),
        plain = plain,
        userId = me,
        description = setup.description.some,
        created = nowInstant.some,
        scopes = TokenScopes:
          setup.scopes
            .flatMap(OAuthScope.byKey.get)
            .filterNot(_ == OAuthScope.Bot.Play && noBot)
            .filterNot(OAuthScope.concealedScopes)
            .toList
        ,
        clientOrigin = None,
        userAgent = ua.some,
        expires = None
      )
      res <- createAndRotate(token)
    yield res

  def create(granted: AccessTokenRequest.Granted)(using ua: UserAgent): Fu[AccessToken] =
    create(granted.userId, granted.scopes, granted.redirectUri.origin)

  def create(userId: UserId, scopes: TokenScopes, origin: Origin)(using ua: UserAgent): Fu[AccessToken] =
    val plain = Bearer.random()
    createAndRotate:
      AccessToken(
        id = AccessToken.idFrom(plain),
        plain = plain,
        userId = userId,
        description = None,
        created = nowInstant.some,
        scopes = scopes,
        clientOrigin = origin.some,
        userAgent = ua.some,
        expires = nowInstant.plusMonths(12).some
      )

  def adminChallengeTokens(
      setup: OAuthTokenForm.AdminChallengeTokensData,
      admin: User
  )(using ua: UserAgent): Fu[Map[UserId, AccessToken]] = for
    users <- userApi.enabledByIds(setup.usernames)
    scope = OAuthScope.Challenge.Write
    tokens <- users.sequentially: user =>
      coll
        .one[AccessToken]:
          bdoc(
            F.userId -> user.id,
            F.clientOrigin -> setup.description,
            F.scopes -> scope.key
          )
        .getOrElse:
          val plain = Bearer.randomPersonal()
          createAndRotate:
            AccessToken(
              id = AccessToken.idFrom(plain),
              plain = plain,
              userId = user.id,
              description = s"Challenge admin: ${admin.username}".some,
              created = nowInstant.some,
              scopes = TokenScopes(List(scope)),
              clientOrigin = Origin(setup.description).some,
              userAgent = ua.some,
              expires = Some(nowInstant.plusMonths(6))
            )
        .map(user.id -> _)
  yield tokens.toMap

  def clasStudentToken(clasName: String, student: UserId)(using UserAgent): Fu[AccessToken] =
    given MyId = student.into(MyId)
    val scopes = OAuthScopes(List(OAuthScope.Team.Read, OAuthScope.Team.Write))
    findCompatiblePersonal(scopes).flatMap:
      _.filter(_.description.contains(clasName)) match
        case Some(token) => fuccess(token)
        case None =>
          create(
            OAuthTokenForm.Data(
              description = clasName,
              scopes = scopes.value.map(_.key)
            ),
            isStudent = true
          )

  def listPersonal(using me: MyId): Fu[List[AccessToken]] =
    coll
      .find:
        bdoc(
          F.userId -> me,
          F.clientOrigin -> exists(false)
        )
      .sort(sort.desc(F.created)) // c.f. isBrandNew
      .cursor[AccessToken]()
      .list(100)

  def modRelevantTokens(user: UserId): Fu[List[AccessToken]] =
    coll
      .aggregateList(30): framework =>
        import framework.*
        Match(
          bdoc(
            F.userId -> user,
            F.scopes.in(OAuthScope.relevantToMods.value.map(_.key)),
            F.usedAt.exists(true)
          )
        ) -> List(
          Sort(Descending(F.usedAt)),
          Group(
            bdoc(
              F.scopes -> s"$$${F.scopes}",
              F.description -> s"$$${F.description}",
              F.clientOrigin -> s"$$${F.clientOrigin}"
            )
          )("token" -> FirstField("$ROOT")),
          Sort(Descending(s"token.${F.usedAt}"))
        )
      .map(_.flatMap(_.getAsOpt[AccessToken]("token")))

  def countPersonal(using me: MyId): Fu[Int] =
    coll.countSel:
      bdoc(
        F.userId -> me,
        F.clientOrigin -> exists(false)
      )

  def findCompatiblePersonal(scopes: OAuthScopes)(using me: MyId): Fu[Option[AccessToken]] =
    coll.one[AccessToken]:
      bdoc(
        F.userId -> me,
        F.clientOrigin -> exists(false),
        F.scopes.all(scopes.value)
      )

  def listClients(limit: Int)(using me: MyId): Fu[List[AccessTokenApi.Client]] =
    coll
      .aggregateList(limit): framework =>
        import framework.*
        Match(
          bdoc(
            F.userId -> me,
            F.clientOrigin -> exists(true)
          )
        ) -> List(
          Unwind(path = F.scopes, includeArrayIndex = None, preserveNullAndEmptyArrays = Some(true)),
          GroupField(F.clientOrigin)(
            F.usedAt -> MaxField(F.usedAt),
            F.scopes -> AddFieldToSet(F.scopes)
          ),
          Sort(Descending(F.usedAt)),
          Limit(limit)
        )
      .map: docs =>
        for
          doc <- docs
          origin <- doc.getAsOpt[Origin]("_id")
          usedAt = doc.getAsOpt[Instant](F.usedAt)
          scopes <- doc.getAsOpt[List[OAuthScope]](F.scopes)(using collectionReader)
        yield AccessTokenApi.Client(origin, usedAt, scopes)

  def revokeById(id: AccessTokenId)(using me: MyId): Funit =
    for _ <- coll.delete.one(bdoc(F.id -> id, F.userId -> me))
    yield onRevoke(id)

  def revokeAllByUser(userId: UserId): Funit =
    coll
      .find(bdoc(F.userId -> userId))
      .cursor[AccessToken]()
      .documentSource()
      .mapAsyncUnordered(4)(token => revokeById(token.id)(using userId.into(MyId)))
      .run()
      .void

  def revokeByClientOrigin(clientOrigin: Origin)(using me: MyId): Funit =
    coll
      .find(
        bdoc(
          F.userId -> me,
          F.clientOrigin -> clientOrigin
        )
      )
      .cursor[AccessToken]()
      .documentSource()
      .mapAsyncUnordered(4)(token => revokeById(token.id))
      .run()
      .void

  def userIdsByClientOrigin(clientOrigin: Origin, seenSince: FiniteDuration): Source[UserId, ?] =
    coll
      .aggregateWith[Bdoc](readPreference = ReadPref.sec): framework =>
        import framework.*
        List(
          Match(bdoc(F.clientOrigin -> clientOrigin, F.usedAt.gt(nowInstant.minus(seenSince)))),
          Group(BSONNull)("u" -> AddFieldToSet("userId")),
          Project(bdoc("_id" -> 0)),
          Unwind("u")
        )
      .documentSource()
      .mapConcat(_.getAsOpt[UserId]("u").toList)

  def recentlySeenUserIdsByClientOrigin(clientOrigin: Origin, since: Instant): Fu[List[UserId]] =
    coll
      .aggregateOne(readPref = _.sec): framework =>
        import framework.*
        Match(bdoc(F.clientOrigin -> clientOrigin) ++ F.usedAt.gt(since)) -> List(
          Group(BSONNull)("u" -> AddFieldToSet("userId")),
          Project(bdoc("_id" -> 0))
        )
      .map:
        _.headOption.so(_.getAsOpt[List[UserId]]("u")).orZero

  def revoke(bearer: Bearer) =
    val id = AccessToken.idFrom(bearer)
    for _ <- coll.delete.one(bid(id)) yield onRevoke(id)

  private[oauth] def get(bearer: Bearer) = accessTokenCache.get(AccessToken.idFrom(bearer))

  def test(bearers: List[Bearer]): Fu[Map[Bearer, Option[AccessToken]]] =
    coll
      .optionsByOrderedIds[AccessToken, AccessTokenId](
        bearers.map(AccessToken.idFrom),
        readPref = _.sec
      )(_.id)
      .flatMap: tokens =>
        userApi.filterDisabled(tokens.flatten.map(_.userId)).map { closedUserIds =>
          val openTokens = tokens.map(_.filter(token => !closedUserIds(token.userId)))
          bearers.zip(openTokens).toMap
        }

  private def hasTakex3Token(userId: UserId) =
    coll.exists(bdoc(F.userId -> userId, F.scopes -> OAuthScope.Web.Takex3.key))

  def canSetRating(userId: UserId)(using me: Me) =
    me.is(UserId.t3).so(hasTakex3Token(userId))

  def secretScanning(scans: List[AccessTokenApi.GithubSecretScan]): Fu[List[(AccessToken, String)]] = for
    found <- test(scans.map(_.token))
    res <- scans.sequentially: scan =>
      val compromised = found.get(scan.token).flatten
      lila.mon.security.secretScanning(scan.`type`, scan.source, compromised.isDefined).increment()
      compromised match
        case Some(token) =>
          logger.info(s"github revoking token ${token.id} for user ${token.userId}")
          revoke(token.plain).inject((token, scan.url).some)
        case None =>
          logger.info(s"github ignoring token of type ${scan.`type`} from ${scan.source}")
          fuccess(none)
  yield res.flatten

  private val accessTokenCache =
    cacheApi[AccessTokenId, Option[AccessToken.ForAuth]](16_384, "oauth.access_token"):
      _.expireAfterWrite(5.minutes).buildAsyncFuture(fetchAccessToken)

  private def fetchAccessToken(id: AccessTokenId): Fu[Option[AccessToken.ForAuth]] =
    coll.findAndUpdateSimplified[AccessToken.ForAuth](
      selector = bid(id),
      update = set(F.usedAt -> nowInstant),
      fields = AccessToken.forAuthProjection.some
    )

  private def onRevoke(id: AccessTokenId): Unit =
    accessTokenCache.put(id, fuccess(none))
    lila.common.Bus.pub(TokenRevoke(id))

object AccessTokenApi:
  case class Client(origin: Origin, usedAt: Option[Instant], scopes: List[OAuthScope])

  case class GithubSecretScan(token: Bearer, `type`: String, url: String, source: String)
  given Reads[GithubSecretScan] = Json.reads[GithubSecretScan]
