package lila.round

import chess.IntRating
import scalalib.ThreadLocalRandom

import scala.util.matching.Regex

import lila.core.net.IpAddress
import lila.memo.SettingStore
import lila.rating.UserPerfsExt.bestRating
import lila.user.UserApi

final class SelfReport(
    roundApi: lila.core.round.RoundApi,
    userApi: UserApi,
    proxyRepo: GameProxyRepo,
    noteApi: lila.core.user.NoteApi,
    settingStore: lila.memo.SettingStore.Builder
)(using ec: Executor, scheduler: Scheduler):

  import SettingStore.Regex.given
  val endGameSetting = settingStore[Regex](
    "selfReportEndGame",
    default = "-".r,
    text = "Self reports that end the game".some,
    perm = _.Admin
  )

  val markUserSetting = settingStore[Regex](
    "selfReportMarkUser",
    default = "-".r,
    text = "Self reports that mark the user".some,
    perm = _.Admin
  )

  private val logOnceEvery = scalalib.cache.OnceEvery[IpAddress](1.minute)

  private lazy val logger = lila.log("cheat.jslog")

  def apply(userId: Option[UserId], fullId: GameFullId, name: String)(using
      ip: IpAddress,
      me: Option[Me]
  ): Funit =
    (name != "err").so:
      val gameUrl = s"https://lichess.org/$fullId"
      if name != "ceval" && logOnceEvery(ip) then
        logger.info(s"$ip $gameUrl ${userId | "-"} $name")
        lila.mon.cheat.selfReport(name, userId.isDefined).increment()
      userId.so(userApi.withPerfs).flatMapz { u =>
        proxyRepo
          .pov(fullId)
          .mapz: pov =>
            if pov.player.userId.exists(uid => me.forall(_.isnt(uid)))
            then logger.warn(s"Self report $name on ${pov.ref} by ${me.fold("anon")(_.userId)}")
            else
              if endGameSetting.get().matches(name)
              then roundApi.tell(pov.gameId, lila.core.round.Cheat(pov.color))
              val banDelay = markUserSetting
                .get()
                .matches(name)
                .option:
                  val rating = pov.player.rating | u.perfs.bestRating
                  val delayBase =
                    if rating > IntRating(2500) then 2
                    else if rating > IntRating(2300) then 10
                    else if rating > IntRating(2000) then 30
                    else if rating > IntRating(1800) then 60
                    else 120
                  delayBase.minutes + ThreadLocalRandom.nextInt(delayBase * 60).seconds
              val msg = s"Self-report $name on $gameUrl, " +
                banDelay.fold("no ban")(d => s"ban in ${d.toMinutes} minutes")
              noteApi.lichessWrite(u.user, msg)
              banDelay.foreach: d =>
                scheduler.scheduleOnce(d):
                  lila.common.Bus.pub(lila.core.mod.SelfReportMark(u.id, name, fullId))
      }
