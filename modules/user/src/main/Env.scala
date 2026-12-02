package lila.user

import com.softwaremill.macwire.*
import com.softwaremill.tagging.*

import lila.common.Bus
import lila.core.config.*
import lila.core.user.RealName
import lila.core.{ userId, LightUser }

@Module
final class Env(
    db: lila.db.Db,
    getFile: lila.common.config.GetRelativeFile,
    yoloDb: lila.db.AsyncDb @@ lila.db.YoloDb,
    mongoCache: lila.memo.MongoCache.Api,
    cacheApi: lila.memo.CacheApi,
    isOnline: lila.core.socket.IsOnline,
    onlineIds: lila.core.socket.OnlineIds
)(using Executor)(using scheduler: Scheduler):

  val perfsRepo = UserPerfsRepo(db(CollName("user_perf")))
  val repo = UserRepo(db(CollName("user4")))

  val api = wire[UserApi]

  given lightUserApi: LightUserApi = wire[LightUserApi]
  given lightUser: LightUser.Getter = lightUserApi.async

  export lightUserApi.{
    asyncFallback as lightUserFallback,
    sync as lightUserSync,
    syncFallback as lightUserSyncFallback,
    isBotSync
  }

  lazy val jsonView = wire[JsonView]

  lazy val noteApi = NoteApi(db(CollName("note")))

  lazy val trophyApi = TrophyApi(db(CollName("trophy")), db(CollName("trophyKind")), cacheApi)

  private lazy val rankingColl = yoloDb(CollName("ranking")).failingSilently()

  lazy val rankingApi = wire[RankingApi]

  lazy val cached: Cached = wire[Cached]
  def rankingsOf: UserId => lila.core.rating.UserRankMap = cached.rankingsOf

  lazy val forms = wire[UserForm]

  val flairApi = wire[FlairApi]

  val flagApi: lila.core.user.FlagApi = Flags

  Bus.sub[lila.core.mod.MarkCheater]:
    case lila.core.mod.MarkCheater(userId, true) =>
      rankingApi.remove(userId)
      repo.setRoles(userId, Nil)

  Bus.sub[lila.core.mod.MarkBooster]: m =>
    if m.value then
      rankingApi.remove(m.userId)
      repo.setRoles(m.userId, Nil)

  Bus.sub[lila.core.mod.RankBan]: k =>
    if k.value then rankingApi.remove(k.userId)

  Bus.sub[lila.core.misc.puzzle.StreakRun]: r =>
    api.addPuzRun("streak", r.userId, r.score)

  lila.common.Cli.handle(_.SetTitle):
    case "user" :: "real-name" :: id :: name =>
      val realName = RealName(name.mkString(" "))
      UserStr
        .read(id)
        .so: uid =>
          repo.setRealName(uid.id, realName).inject(s"Set real name of $id to $realName")

  scheduler.scheduleAtFixedRate(1.hour, 1.hour): () =>
    repo.unsetFlairs(FlairApi.badFlairs.flush())
