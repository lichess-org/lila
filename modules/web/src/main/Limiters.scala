package lila.web

import lila.common.{ ClientName, HTTPRequest }
import lila.core.limit.*
import lila.core.net.{ ASN, IpAddress }
import lila.core.perm.Granter
import lila.core.security.IsProxy
import lila.core.socket.Sri
import lila.memo.RateLimit
import lila.ui.Context
import lila.core.security.ReqProxy

final class Limiters(using Executor, lila.core.config.RateLimit):

  import RateLimit.*

  def authOrAsnIp(key: String)(credits: Credits, period: FiniteDuration)(using
      reqProxy: ReqProxy
  ): ReqLimiter =

    def authCost(using ctx: lila.core.Context) =
      if Granter.opt(_.ApiHog)(using ctx.me) then 2
      else if ctx.userIs(_.isVerified) then 3
      else 10

    val authLimiter = RateLimit[UserId](credits * 10, period, s"$key.auth")

    val anonLimiter: ReqLimiter =
      val strategy = lila.common.constants.defaultRateLimitStrategy
      val asnLimit = RateLimit[ASN](200, 3.minutes, s"$key.asn")
      val ipLimit = RateLimit[IpAddress](credits * 10, period, s"$key.anon")
      (cost, limited) =>
        compute =>
          ctx ?=>
            reqProxy(ctx.req).flatMap: proxy =>
              val multiplier =
                if HTTPRequest.ipTier(ctx.req).yes then 1
                else if ClientName(ctx.req).isMobile then 5
                else 10
              val reqCost = (cost * multiplier * strategy(proxy)).toInt
              def ip = HTTPRequest.ipAddress(ctx.req)
              def postAsn = ipLimit(ip, limited, reqCost)(compute)
              HTTPRequest
                .asn(ctx.req)
                .fold(postAsn): asn =>
                  val asnCost = if proxy.isFloodish then 3 else if proxy.isVpn then 1 else 0
                  asnLimit(asn, limited, reqCost * asnCost, msg = s"$proxy $ip")(compute)

    (cost, limited) =>
      compute =>
        ctx ?=>
          ctx.me match
            case Some(me) => authLimiter(me.userId, limited, cost * authCost)(compute)
            case None => anonLimiter(cost, limited)(compute)

  val events = CtxConcurrencyLimiter("api.events", 4, 4, 8)
  val download = CtxConcurrencyLimiter("api.download", 2, 3, 8)

  val setupPost = RateLimit[IpAddress](5, 1.minute, "setup.post", log = false)

  val setupAnonHook = RateLimit
    .composite[IpAddress](
      key = "setup.hook.anon"
    )(
      ("fast", 8, 1.minute),
      ("slow", 300, 1.day)
    )
    .ctxCost: me ?=>
      me.isEmpty.so(1)

  val setupBotAi = RateLimit[UserId](20, 1.day, "setup.post.bot.ai").ctxCost: me ?=>
    me.exists(_.isBot).so(1)

  val boardApiConcurrency = ConcurrencyLimit[Either[Sri, UserId]](
    key = "boardApiHook.concurrency.limit.user",
    ttl = 10.minutes,
    maxConcurrency = 1
  )

  val forumPost = RateLimit[IpAddress](4, 5.minutes, "forum.post")
  val forumTopic = RateLimit[IpAddress](2, 5.minutes, "forum.topic")

  val apiMe = RateLimit[UserId](30, 5.minutes, "api.account.user")
  val apiMobileHome = RateLimit[UserId | IpAddress](30, 3.minutes, "api.mobile.home")

  val userGames = RateLimit[IpAddress](500, 10.minutes, "user_games.web.ip")

  val crosstable = RateLimit[IpAddress](30, 10.minutes, "crosstable.api.ip")

  val eventStreamApi = RateLimit[UserId](30, 10.minutes, "api.stream.event.api", log = false)
  val eventStreamWebsite = RateLimit[UserId](30, 2.minutes, "api.stream.event.website", log = false)

  def eventStream(fromWebsite: Boolean) = if fromWebsite then eventStreamWebsite else eventStreamApi

  val userActivity = RateLimit[IpAddress](15, 2.minutes, "user_activity.api.ip")

  val challenge = RateLimit[IpAddress](500, 10.minute, "challenge.create.ip")
  val challengeUser = RateLimit.composite[UserId](
    key = "challenge.create.user"
  )(
    ("fast", 5 * 5, 1.minute),
    ("slow", 40 * 5, 1.day)
  )

  val exportImage: RateLimiter[(Unit, IpAddress)] = combine(
    RateLimit[Unit](600, 1.minute, "export.image.global"),
    RateLimit[IpAddress](15, 1.minute, "export.image.ip")
  )

  val gameImport = RateLimit
    .composite[IpAddress](
      key = "import.game.ip"
    )(
      ("fast", 10, 1.minute),
      ("slow", 150, 1.hour)
    )
    .ctxCost: me ?=>
      if me.isDefined then 1 else 2

  private val imageUploadLimiter: RateLimiter[(IpAddress, UserId)] = combine(
    RateLimit.composite[IpAddress](key = "image.upload.ip")(
      ("fast", 10, 2.minutes),
      ("slow", 60, 1.day)
    ),
    RateLimit.composite[UserId](key = "image.upload.user")(
      ("fast", 10, 5.minutes),
      ("slow", 30, 1.day)
    )
  )
  def imageUpload[A](limited: => Fu[A])(using ctx: Context, me: Me) =
    imageUploadLimiter(ctx.ip -> me.userId, limited)

  val preview = RateLimit[UserId](30, 3.minutes, "preview.user")

  val oauthTokenTest = RateLimit[IpAddress](10_000, 10.minutes, "api.token.test")

  val planCheckout = RateLimit.composite[lila.core.net.IpAddress](
    key = "plan.checkout.ip"
  )(
    ("fast", 8, 10.minute),
    ("slow", 40, 1.day)
  )

  val planCapture = RateLimit.composite[lila.core.net.IpAddress](
    key = "plan.capture.ip"
  )(
    ("fast", 8, 10.minute),
    ("slow", 40, 1.day)
  )

  val follow = RateLimit[UserId](150, 72.hour, "follow.user")

  val search = RateLimit[UserId](20, 5.minutes, "search.games.user")
  val searchConcurrency = lila.web.FutureConcurrencyLimit[UserId](
    key = "search.games.concurrency.user",
    ttl = 10.minutes,
    maxConcurrency = 1
  )

  val recapAwaitConcurrency = lila.web.FutureConcurrencyLimit[UserId](
    key = "recap.await.concurrency.user",
    ttl = 3.minutes,
    maxConcurrency = 2
  )

  val tourJoinOrResume =
    RateLimit[UserId](30, 10.minutes, "tournament.user.joinOrResume")

  val tourCreate = RateLimit[UserId](240, 1.day, "tournament.user").myCostAdjusted: me ?=>
    if me.is(UserId.lichess) then 1
    else if Granter(_.ManageTournament) then 2
    else 20

  val streamerOnlineCheck: RateLimiter[(UserId, IpAddress)] = combine(
    RateLimit[UserId](1, 1.minute, "streamer.checkOnline.user"),
    RateLimit[IpAddress](1, 1.minute, "streamer.checkOnline.ip")
  )

  val studyPgnImport = RateLimit[UserId](1000, 24.hour, "study.import-pgn.user")

  val studyClone: RateLimiter[(UserId, IpAddress)] = combine(
    RateLimit[UserId](10 * 3, 24.hour, "study.clone.user"),
    RateLimit[IpAddress](20 * 3, 24.hour, "study.clone.ip")
  )

  val studyCreate = RateLimit[UserId](30 * 2, 24.hour, "study.create.user")

  val anyPageByUser = RateLimit[MyId](40, 2.minutes, "page.user")

  val teamKick =
    RateLimit.composite[MyId](key = "team.kick.api.user")(("fast", 10, 2.minutes), ("slow", 50, 1.day))

  object relay:

    val roundCreate = combine(
      RateLimit[UserId](120 * 10, 24.hour, "broadcast.round.user"),
      RateLimit[IpAddress](120 * 10, 24.hour, "broadcast.round.ip")
    ).myCost: me ?=>
      if Granter(_.StudyAdmin) then 1
      else if Granter(_.Relay) then 2
      else if me.hasTitle || me.isVerified then 5
      else 10

    val tourCreate = combine(
      RateLimit[UserId](20 * 10, 24.hour, "broadcast.tournament.user"),
      RateLimit[IpAddress](20 * 10, 24.hour, "broadcast.tournament.ip")
    ).myCost: me ?=>
      if Granter(_.StudyAdmin) then 1
      else if Granter(_.Relay) then 2
      else if me.hasTitle || me.isVerified then 5
      else 10

    val push = RateLimit[UserId](120 * 3, 1.minutes, "broadcast.round.push").myCost:
      if Granter(_.Relay) then 1 else 3

    val stream = CtxConcurrencyLimiter("broadcast.stream", 2, 8, 32)

  final class CtxConcurrencyLimiter(key: String, anon: Int, auth: Int, verified: Int):
    private val anonLimit = ConcurrencyLimit[IpAddress](anon, s"$key.anon")
    private val authLimit = ConcurrencyLimit[UserId](auth, s"$key.auth")
    private val verifiedLimit = ConcurrencyLimit[UserId](verified, s"$key.verified")
    def apply[T](using ctx: Context): ConcurrencyLimit.Limiter[T] = ctx.me match
      case None => anonLimit(ctx.ip)
      case Some(me) if me.isVerified => verifiedLimit(me.userId)
      case Some(me) => authLimit(me.userId)
