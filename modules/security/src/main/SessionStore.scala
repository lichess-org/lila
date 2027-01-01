package lila.security

import reactivemongo.api.bson.{ BSONDocumentHandler, BSONDocumentReader, BSONNull, Macros }
import reactivemongo.pekkostream.{ PekkoStreamCursor, cursorProducer }
import scalalib.net.UserAgent

import scala.concurrent.blocking

import lila.common.HTTPRequest
import lila.core.id.AuthId
import lila.core.misc.oauth.AccessTokenId
import lila.core.net.{ ApiVersion, IpAddress }
import lila.core.security.FingerHash
import lila.core.socket.Sri
import lila.db.dsl.{ *, given }

final class SessionStore(val coll: Coll, cacheApi: lila.memo.CacheApi)(using Executor):

  import SessionStore.*
  import FingerHash.given

  private val authCache = cacheApi[AuthId, Option[AuthInfo]](65_536, "security.session.info"):
    _.expireAfterAccess(5.minutes).buildAsyncFuture[AuthId, Option[AuthInfo]]: id =>
      coll
        .find(bdoc("_id" -> id, "up" -> true))
        .one[Bdoc]
        .map:
          _.flatMap: doc =>
            if doc.getAsOpt[Instant]("date").forall(_.isBefore(nowInstant.minusHours(12))) then
              coll.updateFieldUnchecked(bid(id), "date", nowInstant)
            doc.getAsOpt[UserId]("user").map(AuthInfo(_, doc.contains("fp")))

  def loginWithAuthId(authId: AuthId)(using Req): Fu[Option[AuthInfo]] =
    if canLogin(authId) then authCache.get(authId)
    else
      logger.warn(s"oauth session login attempt ($authId) by ${HTTPRequest.print}")
      fuccess(none)

  private def canLogin(authId: AuthId): Boolean =
    authId.value.startsWith(oauthAuthIdPrefix).not

  private def uncache(authId: AuthId): Unit =
    blocking(blockingUncache(authId))
  private def uncacheAllOf(userId: UserId): Funit =
    coll.distinctEasy[AuthId, Seq]("_id", bdoc("user" -> userId)).map { ids =>
      blocking:
        ids.foreach(blockingUncache)
    }
  // blocks loading values! https://github.com/ben-manes/caffeine/issues/148
  private def blockingUncache(authId: AuthId) =
    authCache.underlying.synchronous.invalidate(authId)

  private[security] def save(
      isSignup: Boolean,
      userId: UserId,
      req: Req,
      apiVersion: Option[ApiVersion],
      fp: Option[FingerPrint],
      proxy: lila.core.security.IsProxy,
      pwned: IsPwned
  ): Fu[AuthId] =
    val authId = AuthId(scalalib.SecureRandom.nextString(22))
    val baseDoc = bdoc(
      "user" -> userId,
      "ip" -> HTTPRequest.ipAddress(req),
      "ua" -> HTTPRequest.userAgent(req).some.filter(_ != UserAgent.zero)
    )
    val newDoc = baseDoc ++ bdoc(
      "_id" -> authId,
      "date" -> nowInstant,
      "api" -> apiVersion, // lichobile
      "fp" -> fp.flatMap(lila.security.FingerHash.from),
      "proxy" -> proxy.yes.option(proxy),
      "pwned" -> pwned.yes.option(true)
    )
    val updateDb =
      if isSignup then
        val doc = newDoc ++ bdoc("signup" -> true, "up" -> false)
        coll.insert.one(doc).void
      else
        val prevSelector = baseDoc ++ bdoc("up" -> false, "signup".neq(true))
        for
          _ <- coll.delete.one(prevSelector)
          doc = newDoc ++ bdoc("up" -> true)
          _ <- coll.insert.one(doc)
        yield ()
    for _ <- updateDb yield authId

  // this is only about keeping a trace of the connection; it cannot be used to log in.
  private[security] def upsertOAuth(
      userId: UserId,
      tokenId: AccessTokenId,
      mobile: Option[lila.core.net.LichessMobileUa],
      req: Req
  ): Funit =
    val id = s"${oauthAuthIdPrefix}${tokenId.value.take(20)}"
    val ua = mobile
      .map(Mobile.LichessMobileUaTrim.write)
      .getOrElse(HTTPRequest.userAgent(req).value)
    coll.update
      .one(
        bid(id),
        bdoc(
          "_id" -> id,
          "user" -> userId,
          "ip" -> HTTPRequest.ipAddress(req),
          "ua" -> ua,
          "date" -> nowInstant,
          "up" -> true,
          "fp" -> mobile.map(_.sri.value)
        ),
        upsert = true
      )
      .void

  def delete(authId: AuthId): Funit =
    for _ <- coll.update.one(bid(authId), set("up" -> false))
    yield uncache(authId)

  def closeUserAndAuthId(userId: UserId, authId: AuthId): Funit =
    for _ <- coll.update.one(bdoc("user" -> userId, "_id" -> authId, "up" -> true), set("up" -> false))
    yield uncache(authId)

  def closeUserExceptAuthId(userId: UserId, authId: AuthId): Funit =
    for _ <- coll.update.one(
        bdoc("user" -> userId, "_id" -> neq(authId), "up" -> true),
        set("up" -> false),
        multi = true
      )
    yield uncacheAllOf(userId)

  def closeAllSessionsOf(userId: UserId): Funit =
    for _ <- coll.update.one(
        bdoc("user" -> userId, "up" -> true),
        set("up" -> false),
        multi = true
      )
    yield uncacheAllOf(userId)

  def deleteAllSessionsOf(userId: UserId): Funit =
    for _ <- coll.delete.one(bdoc("user" -> userId))
    yield uncacheAllOf(userId)

  private given BSONDocumentHandler[UserSession] = Macros.handler[UserSession]
  def openSessions(userId: UserId, nb: Int): Fu[List[UserSession]] =
    coll
      .find(bdoc("user" -> userId, "up" -> true))
      .sort(bdoc("date" -> -1))
      .cursor[UserSession](ReadPref.sec)
      .list(nb)

  def allSessions(userId: UserId): PekkoStreamCursor[UserSession] =
    coll
      .find(bdoc("user" -> userId))
      .sort(bdoc("date" -> -1))
      .cursor[UserSession](ReadPref.sec)

  def setFingerPrint(id: AuthId, fp: FingerPrint): Fu[FingerHash] =
    lila.security.FingerHash.from(fp) match
      case None => fufail(s"Can't hash $id's fingerprint $fp")
      case Some(hash) =>
        for
          _ <- coll.updateField(bid(id), "fp", hash)
          _ = canLogin(id)
            .so(authCache.get(id))
            .foreach:
              _.foreach: i =>
                authCache.put(id, fuccess(i.copy(hasFp = true).some))
        yield hash

  def chronoInfoByUser(user: User): Fu[List[Info]] =
    coll
      .find(
        bdoc(
          "user" -> user.id,
          "date".gt(nowInstant.minusYears(1))
        )
      )
      .sort(sort.desc("date"))
      .cursor[Info](ReadPref.sec)
      .list(1000)

  // remains of never-confirmed accounts that got cleaned up
  private[security] def deletePreviousSessions(user: User) =
    coll.delete.one(bdoc("user" -> user.id, "date".lt(user.createdAt))).void

  private case class DedupInfo(_id: AuthId, ip: String, ua: String):
    def compositeKey = s"$ip $ua"
  private given BSONDocumentReader[DedupInfo] = Macros.reader

  def dedup(userId: UserId, keepAuthId: AuthId): Funit = for
    auths <- coll
      .find(bdoc("user" -> userId, "up" -> true))
      .sort(bdoc("date" -> -1))
      .cursor[DedupInfo]()
      .list(1000)
    olds = auths
      .groupBy(_.compositeKey)
      .view
      .values
      .flatMap(_.drop(1))
      .filter(_._id != keepAuthId)
      .map(_._id)
    _ <- coll.delete.one(inIds(olds)).void
    _ <- uncacheAllOf(userId)
  yield ()

  def shareAnIpOrFp(users: PairOf[UserId]): Fu[Boolean] =
    coll.aggregateExists(_.sec): framework =>
      import framework.*
      Match(bdoc("user".in(users.asList))) -> List(
        Limit(500),
        Project(
          bdoc(
            "_id" -> false,
            "user" -> true,
            "x" -> barr("$ip", "$fp")
          )
        ),
        UnwindField("x"),
        GroupField("x")("users" -> AddFieldToSet("user")),
        Match(
          bdoc(
            "_id".neq(BSONNull),
            "users.1".exists(true)
          )
        ),
        Limit(1)
      )

  private[security] def recentByIpExists(ip: IpAddress, since: FiniteDuration): Fu[Boolean] =
    coll.secondary.exists:
      bdoc("ip" -> ip, "date" -> gt(nowInstant.minusMinutes(since.toMinutes.toInt)))

  private[security] def recentByPrintExists(fp: FingerPrint): Fu[Boolean] =
    lila.security.FingerHash.from(fp).so { hash =>
      coll.secondary.exists:
        bdoc("fp" -> hash, "date" -> gt(nowInstant.minusDays(7)))
    }

private object SessionStore:

  val oauthAuthIdPrefix = "TOK-"

  case class Info(ip: IpAddress, ua: UserAgent, fp: Option[FingerHash], date: Instant):
    def datedIp = Dated(ip, date)
    def datedFp = fp.map(Dated(_, date))
    def datedUa = Dated(ua, date)

  given BSONDocumentReader[Info] = Macros.reader[Info]
