package lila.appeal

import lila.appeal.Appeal.Id as AppealId
import lila.core.userId.ModId
import lila.db.dsl.{ *, given }

final class AppealApi(
    coll: Coll,
    snoozer: lila.memo.Snoozer[Appeal.SnoozeKey]
)(using Executor):

  import BsonHandlers.given

  def byTopic[U: UserIdOf](u: U): Fu[UserAppeals] = UserAppeals.from:
    findAll(u).map(_.groupBy(_.topic).view.mapValues(_.head).toMap)

  def latestBy[U: UserIdOf](u: U): Fu[Option[Appeal]] =
    findAll(u).map(_.headOption)

  def find[U: UserIdOf](u: U, topic: AppealTopic): Fu[Option[Appeal]] =
    coll.find(bdoc("user" -> u.id, "topic" -> topic)).one[Appeal]

  def findAll[U: UserIdOf](u: U): Fu[List[Appeal]] =
    coll.find(bdoc("user" -> u.id)).sort(sort.desc("updatedAt")).cursor[Appeal]().listAll()

  def byUserIds(userIds: List[UserId]): Fu[List[Appeal]] =
    coll.find(bdoc("user".in(userIds))).cursor[Appeal]().listAll()

  def exists(user: User) = coll.exists(bid(user.id))

  def post(topic: AppealTopic, data: AppealForm.Data, appeals: UserAppeals)(using me: Me) =
    appeals.get(topic) match
      case None =>
        val appeal = Appeal.make(topic, data.text, data.accounts)
        coll.insert.one(appeal).inject(appeal)
      case Some(prev) =>
        val appeal = prev.post(data.text, me, appeals.muted)
        coll.update.one(bid(appeal.id), appeal).inject(appeal)

  def modReply(text: String, prev: Appeal)(using me: MyId) =
    val appeal = prev.post(text, me, muted = false)
    for _ <- coll.update.one(bid(appeal.id), appeal) yield appeal

  def countUnread = coll.secondary.countSel(bdoc("status" -> Appeal.Status.unread))

  def countUnreadByTopic: Fu[Map[AppealTopic, Int]] =
    coll
      .aggregateList(50, _.sec): framework =>
        import framework.*
        Match(bdoc("status" -> Appeal.Status.unread)) ->
          List(PipelineOperator(bdoc("$sortByCount" -> "$topic")))
      .map: docs =>
        for
          doc <- docs
          topic <- doc.getAsOpt[AppealTopic]("_id")
          count <- doc.int("count")
        yield topic -> count
      .map(_.toMap)

  def logsOf(since: Instant, mod: ModId): Fu[List[(UserId, AppealMsg)]] =
    coll
      .aggregateList(maxDocs = 50, _.sec): framework =>
        import framework.*
        Match(bdoc("msgs.by" -> mod)) -> List(
          Project(bdoc("msgs" -> 1)),
          Unwind("msgs"),
          Match(bdoc("msgs.by" -> mod, "msgs.at".gt(since))),
          Sort(Descending("msgs.at")),
          Limit(50)
        )
      .map: docs =>
        for
          doc <- docs
          userId <- doc.getAsOpt[UserId]("user")
          msg <- doc.getAsOpt[AppealMsg]("msgs")
        yield userId -> msg

  def myQueue(topic: Option[AppealTopic], nb: Int = 50)(using me: Me): Fu[List[Appeal]] =
    val snoozedIds = snoozer.snoozedKeysOf(me.userId).map(_.appealId)
    val selector =
      bdoc("status" -> Appeal.Status.unread) ++
        snoozedIds.nonEmpty.so(bdoc("_id".nin(snoozedIds))) ++
        topic.so(t => bdoc("topic" -> t))
    coll
      .find(selector)
      .sort(sort.asc("firstUnrepliedAt"))
      .cursor[Appeal]()
      .list(nb * 2)
      .map(_.sortBy(a => (!a.participated(me.userId), a.firstUnrepliedAt)))
      .map(_.take(nb))

  def setReadIfUnread(user: UserId, topic: AppealTopic) =
    coll
      .updateField(
        bdoc("user" -> user, "topic" -> topic, "status" -> Appeal.Status.unread),
        "status",
        Appeal.Status.read
      )
      .void

  private def update(appeal: Appeal): Fu[Appeal] =
    coll.update.one(bid(appeal.id), appeal).inject(appeal)

  def toggleClosed(appeal: Appeal, v: Boolean, sleepMonths: Int) =
    for
      a2 <- update(appeal.toggleClosed(v))
      _ <- (v && sleepMonths > 0).so:
        update(a2.sleep(sleepMonths.some)).void
    yield ()

  def toggleRead(appeal: Appeal, v: Boolean) = update(appeal.toggleRead(v)).void

  def toggleClosed(user: UserId, topic: AppealTopic, v: Boolean, sleepMonths: Int = 0): Funit =
    find(user, topic).flatMapz(toggleClosed(_, v, sleepMonths))

  def toggleClosedAllOf(user: UserId, v: Boolean): Funit =
    findAll(user).flatMap(_.sequentiallyVoid(toggleClosed(_, v, 0)))

  // just one muted appeal makes all user appeals muted
  def toggleMute(user: UserId, v: Boolean): Funit =
    if v then
      coll.update
        .one(
          bdoc("user" -> user),
          set("muted" -> true, "status" -> Appeal.Status.read),
          multi = true
        )
        .void
    else coll.update.one(bdoc("user" -> user), unset("muted"), multi = true).void

  def setReadById(userId: UserId) = for
    appeals <- findAll(userId)
    _ <- appeals.sequentiallyVoid: appeal =>
      setReadIfUnread(userId, appeal.topic)
  yield ()

  def setUnreadBy(userId: UserId, topic: AppealTopic): Funit =
    find(userId, topic).flatMapz: a =>
      update(a.unread).void

  def onAccountClose(user: User) = setReadById(user.id)

  def snooze(appealId: AppealId, duration: String)(using mod: Me): Unit =
    snoozer.set(Appeal.SnoozeKey(mod.userId, appealId), duration)

  def countByMods(mods: Set[UserId], from: Instant, to: Option[Instant]): Fu[Map[UserId, Int]] =
    coll
      .aggregateList(mods.size, _.sec): framework =>
        import framework.*
        Project(bdoc("msgs.by" -> 1, "msgs.at" -> 1, "_id" -> 0)) -> List(
          Unwind("msgs"),
          Match(bdoc("msgs.by".in(mods), "msgs.at".inRange(from, to))),
          ReplaceRootField("msgs"),
          PipelineOperator(bdoc("$sortByCount" -> s"$$by"))
        )
      .map: docs =>
        for
          doc <- docs
          modId <- doc.getAsOpt[UserId]("_id")
          count <- doc.int("count")
        yield modId -> count
      .map(_.toMap)

  private[appeal] def reopenPausedAppeals(): Funit = for
    appeals <- coll.list[Appeal]("closedUntil".lt(nowInstant), 20)
    _ <- appeals.sequentiallyVoid: appeal =>
      update(appeal.toggleClosed(false))
  yield ()
