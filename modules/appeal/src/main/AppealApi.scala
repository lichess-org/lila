package lila.appeal

import lila.appeal.Appeal.Id as AppealId
import lila.common.Bus
import lila.core.userId.ModId
import lila.db.dsl.{ *, given }
import lila.appeal.AppealEventForm.{ ChoiceData, MessageData, FreeResponseData }
import lila.core.misc.appeal.AppealReply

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
        val appeal = prev.postLegacyMessage(data.text, me, appeals.muted)
        coll.update.one(bid(appeal.id), appeal).inject(appeal)

  def postChoiceEvent(appeal: Appeal, data: ChoiceData)(using me: MyId): Fu[Option[Appeal]] =
    validateChoiceEvent(appeal, data).so: event =>
      postEvent(appeal, event).map(_.some)

  private def validateChoiceEvent(appeal: Appeal, data: ChoiceData)(using me: MyId): Option[ChoiceEvent] =
    val answerer = answererOf(appeal)
    AppealFlow
      .nextNodeFor(appeal, answerer)
      .so:
        case cn: ChoiceNode if cn.id == data.nodeId && cn.answerer == answerer =>
          cn.getAnswerBranch(data.answerId)
            .map: b =>
              ChoiceEvent(me, cn.id, cn.question, data.answerId, b.answer, nowInstant)
        case _ => none

  def postFreeResponseEvent(appeal: Appeal, data: FreeResponseData)(using me: MyId): Fu[Option[Appeal]] =
    validateFreeResponseEvent(appeal, data).so: event =>
      postEvent(appeal, event).map(_.some)

  private def validateFreeResponseEvent(appeal: Appeal, data: FreeResponseData)(using
      me: MyId
  ): Option[FreeResponseEvent] =
    val answerer = answererOf(appeal)
    AppealFlow
      .nextNodeFor(appeal, answerer)
      .so:
        case node: FreeResponseNode if node.id == data.nodeId && node.answerer == answerer =>
          FreeResponseEvent(me, node.id, node.question, data.text, nowInstant).some
        case _ => none

  private def answererOf(appeal: Appeal)(using me: MyId) =
    if appeal.user.is(me) then Answerer.User else Answerer.Mod

  def postMessageEvent(appeal: Appeal, data: MessageData)(using me: MyId): Fu[Appeal] =
    postEvent(appeal, MessageEvent(me, data.text, nowInstant))

  private def postEvent(appeal: Appeal, event: AppealMsg): Fu[Appeal] =
    val (advancedAppeal, effects) = autoAdvance(withQueueStatus(appeal.postEvent(event)))
    for savedAppeal <- update(advancedAppeal)
    yield
      effects.foreach(publishEffect(savedAppeal, _))
      if savedAppeal.msgs.lastOption.exists(_.by != appeal.user) then Bus.pub(AppealReply(appeal.user))
      savedAppeal

  private def withQueueStatus(appeal: Appeal): Appeal =
    appeal.msgs.lastOption match
      case Some(msg) if !appeal.isByMod(msg) && !appeal.muted =>
        if appeal.awaitingUser then appeal.toggleRead(true) else appeal.unread
      case _ => appeal

  private def autoAdvance(appeal: Appeal): (Appeal, List[AppealEffect]) =
    appeal.nextNode match
      case Some(node: ActionNode) =>
        val appealWithEvent =
          appeal.postEvent(ActionEvent(UserId.lichess, node.id, node.withDate, nowInstant))
        val appealWithEffects = node.effects.foldLeft(appealWithEvent)(applyEffect)
        (appealWithEffects, node.effects)
      case _ => (appeal, Nil)

  private def applyEffect(appeal: Appeal, effect: AppealEffect): Appeal =
    effect match
      case AppealEffect.Sleep(months) => appeal.toggleClosed(true).sleep(months.some)
      case AppealEffect.Close => appeal.toggleClosed(true)
      case AppealEffect.Unmark => appeal

  private def publishEffect(appeal: Appeal, effect: AppealEffect): Unit =
    effect match
      case AppealEffect.Unmark => Bus.pub(lila.core.mod.UndoMark(appeal.user, appeal.topic))
      case _ => ()

  def modReply(text: String, prev: Appeal)(using me: MyId) =
    val appeal = prev.postLegacyMessage(text, me, muted = false)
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
