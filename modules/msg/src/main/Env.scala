package lila.msg

import com.softwaremill.macwire.*

import lila.common.Bus
import lila.common.Json.given
import lila.common.autoconfig.given
import lila.core.config.*
import lila.core.socket.remote.TellUserIn

@Module
final class Env(
    appConfig: play.api.Configuration,
    baseUrl: BaseUrl,
    db: lila.db.Db,
    lightUserApi: lila.core.user.LightUserApi,
    isOnline: lila.core.socket.IsOnline,
    userApi: lila.core.user.UserApi,
    userRepo: lila.core.user.UserRepo,
    userCache: lila.core.user.CachedApi,
    relationApi: lila.core.relation.RelationApi,
    prefApi: lila.core.pref.PrefApi,
    notifyApi: lila.core.notify.NotifyApi,
    ircApi: lila.core.irc.IrcApi,
    cacheApi: lila.memo.CacheApi,
    reportApi: lila.core.report.ReportApi,
    shutupApi: lila.core.shutup.ShutupApi,
    spam: lila.core.security.SpamApi,
    textAnalyser: lila.core.shutup.TextAnalyser,
    mongoCache: lila.memo.MongoCache.Api
)(using
    Executor,
    Scheduler,
    org.apache.pekko.stream.Materializer,
    lila.core.i18n.Translator,
    lila.core.config.RateLimit
):

  private val colls = wire[MsgColls]

  private val contactApi = ContactApi(userRepo.coll)

  val json = wire[MsgJson]

  private val notifier = wire[MsgNotify]

  private val security = wire[MsgSecurity]

  val api: MsgApi = wire[MsgApi]

  val search = wire[MsgSearch]

  val unreadCount = wire[MsgUnreadCount]

  val compat = wire[MsgCompat]

  val systemMsg = wire[MsgByLichess]

  lila.common.Cli.handle(_.NotifyMany):
    case "msg" :: "multi" :: orig :: dests :: words =>
      api.cliMultiPost(
        UserStr(orig),
        UserId.from(dests.map(_.toLower).split(',').toIndexedSeq),
        words.mkString(" ")
      )

  Bus.sub[lila.core.msg.SystemMsg](api.systemPost(_))

  private val payoutsUrl = appConfig.get[Url]("payouts.portal")

  Bus.sub[lila.core.msg.PayoutMessages]: p =>
    payoutsUrl.value.nonEmpty.so:
      p.userIds.foreach: userId =>
        api.postPreset(userId, MsgPreset.payoutEligible(payoutsUrl, p))

  Bus.sub[TellUserIn]:
    case TellUserIn.Read(userId, msg) =>
      given MyId = userId.into(MyId)
      msg.get[UserId]("d").foreach(api.setRead)
    case TellUserIn.Send(userId, msg) =>
      for
        obj <- msg.obj("d")
        dest <- obj.get[UserId]("dest")
        text <- obj.str("text")
      yield api.post(userId, dest, text)

  Bus.sub[lila.core.mod.ChatTimeout]: to =>
    systemMsg.chatTimeout(to.user)

  val textForm = play.api.data.Form:
    import play.api.data.Forms.{ mapping, optional, nonEmptyText }
    import lila.common.Form.into
    import scalalib.net.Bearer
    mapping(
      "text" -> nonEmptyText,
      "destToken" -> optional(nonEmptyText.into[Bearer])
    )(Tuple2.apply)(_ => None)

private class MsgColls(db: lila.db.Db):
  val thread = db(CollName("msg_thread"))
  val msg = db(CollName("msg_msg"))
