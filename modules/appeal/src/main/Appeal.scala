package lila.appeal

import reactivemongo.api.bson.Macros.Annotations.Key

case class Appeal(
    @Key("_id") id: Appeal.Id,
    user: UserId,
    topic: AppealTopic,
    msgs: Vector[AppealMsg], // chronological order, oldest first
    status: Appeal.Status, // from the moderators POV
    createdAt: Instant,
    updatedAt: Instant,
    // date of first player message without a mod reply
    // https://github.com/lichess-org/lila/issues/7564
    firstUnrepliedAt: Instant,
    muted: Boolean = false, // new appeal posts of the user are ignored
    closedUntil: Option[Instant] = None, // user must wait a certain duration
    accounts: Option[AccountsDisclosure] = None
):
  def isRead = status == Appeal.Status.read
  def isUnread = status == Appeal.Status.unread
  def isClosed = status == Appeal.Status.closed
  def isOpen = !isClosed
  def isRecent = updatedAt.isAfter(nowInstant.minusWeeks(1))
  def isOld = updatedAt.isBefore(nowInstant.minusMonths(6))

  def toggleClosed(v: Boolean) =
    if v then copy(status = Appeal.Status.closed)
    else copy(status = Appeal.Status.read).sleep(none)

  def withdraw =
    copy(
      msgs = msgs :+ AppealMsg(UserId.lichess, "This appeal was withdrawn by the user.", nowInstant),
      updatedAt = nowInstant,
      status = Appeal.Status.closed,
      closedUntil = none
    )

  def toggleRead(v: Boolean) =
    copy(status = if v then Appeal.Status.read else Appeal.Status.unread)

  def sleep(months: Option[Int]) = copy(closedUntil = months.map(nowInstant.plusMonths))

  def postLegacyMessage(text: String, by: UserId, muted: Boolean) =
    val msg = AppealMsg(by, text, nowInstant)
    copy(
      msgs = msgs :+ msg,
      updatedAt = nowInstant,
      status =
        if isByMod(msg) && isUnread then Appeal.Status.read
        else if !isByMod(msg) && isRead && !muted then Appeal.Status.unread
        else status,
      firstUnrepliedAt =
        if isByMod(msg) || msgs.lastOption.exists(isByMod) || isRead then nowInstant
        else firstUnrepliedAt
    )

  def postEvent(event: AppealMsg) =
    copy(
      msgs = msgs :+ event,
      updatedAt = nowInstant,
      status =
        if isByMod(event) && isUnread then Appeal.Status.read
        else if !isByMod(event) && isRead && !muted then Appeal.Status.unread
        else status,
      firstUnrepliedAt =
        if isByMod(event) || msgs.lastOption.exists(isByMod) || isRead then nowInstant
        else firstUnrepliedAt
    )

  def canAddMsg: Boolean =
    val recentWithoutMod = msgs.foldLeft(Vector.empty[AppealMsg]):
      case (_, msg) if isByMod(msg) => Vector.empty
      case (acc, msg) if msg.at.isAfter(nowInstant.minusWeeks(1)) => acc :+ msg
      case (acc, _) => acc

    val recentCount = recentWithoutMod.size
    val recentSize = recentWithoutMod.foldLeft(0)(_ + _.text.size)
    recentSize < Appeal.maxLength && recentCount < 3

  def unread = copy(status = Appeal.Status.unread)

  def isByMod(msg: AppealMsg) = msg.by != user

  def modIds =
    msgs.collect { case msg if isByMod(msg) && msg.by.isnt(UserId.lichess) => msg.by }.distinct.toList

  def participated(modId: UserId) = msgs.exists(_.by.is(modId))

  def isLast(msg: AppealMsg) = msgs.lastOption.contains(msg)

  def nextNode: Option[AppealNode] = AppealFlow.nextNode(this)

  def awaitingUser = nextNode match
    case Some(rn: FreeResponseNode) if rn.optional => false
    case Some(q: QuestionNode) if q.answerer == Answerer.User => true
    case _ => false

  def modShowUrl = s"${routes.Appeal.modShow(user, topic)}#appeal-last-msg"

opaque type UserAppeals = Map[AppealTopic, Appeal]
object UserAppeals extends TotalWrapper[UserAppeals, Map[AppealTopic, Appeal]]:
  extension (appeals: UserAppeals)
    def muted = appeals.values.exists(_.muted)
    def get = appeals.get

object Appeal:

  opaque type Id = String
  object Id extends OpaqueString[Id]

  given UserIdOf[Appeal] = _.user

  enum Status:
    case unread, read, closed
    def key = toString
  object Status:
    def apply(key: String) = values.find(_.key == key)

  val maxLength = 1100

  def make(topic: AppealTopic, text: String, accounts: Option[AccountsDisclosure] = None)(using me: Me) =
    val now = nowInstant
    Appeal(
      id = Id(scalalib.ThreadLocalRandom.nextString(8)),
      user = me.userId,
      topic = topic,
      msgs = if text.isEmpty then Vector.empty else Vector(AppealMsg(me, text, now)),
      status =
        if AppealFlow.rootNodeAnswerer(topic).contains(Answerer.User)
        then Status.read
        else Status.unread,
      createdAt = now,
      updatedAt = now,
      firstUnrepliedAt = now,
      accounts = accounts.ifTrue(AppealTopicApi.requiresAccounts(topic))
    )

  private[appeal] case class SnoozeKey(snoozerId: UserId, appealId: Id)
  private[appeal] given UserIdOf[SnoozeKey] = _.snoozerId

sealed trait AppealMsg:
  def by: UserId
  def text: String
  def at: Instant
  def kind: Option[AppealMsg.Kind] // None = LegacyMessage

case class LegacyMessage(by: UserId, text: String, at: Instant) extends AppealMsg:
  def kind = None
case class ChoiceEvent(
    by: UserId,
    nodeId: NodeId,
    question: String,
    answerId: AnswerId,
    answer: String,
    at: Instant
) extends AppealMsg:
  def kind = AppealMsg.Kind.choice.some
  def text = s"${question}\n${answer}"
case class FreeResponseEvent(
    by: UserId,
    nodeId: NodeId,
    question: String,
    response: String,
    at: Instant
) extends AppealMsg:
  def kind = AppealMsg.Kind.freeResponse.some
  def text = s"${question}\n${response}"
case class MessageEvent(by: UserId, text: String, at: Instant) extends AppealMsg:
  def kind = AppealMsg.Kind.message.some
case class ActionEvent(by: UserId, nodeId: NodeId, text: String, at: Instant) extends AppealMsg:
  def kind = AppealMsg.Kind.action.some

object AppealMsg:

  enum Kind:
    case choice, freeResponse, message, action
    def key = toString
  object Kind:
    def apply(key: String): Option[Kind] = values.find(_.key == key)

  def apply(by: UserId, text: String, at: Instant): AppealMsg =
    LegacyMessage(by, text, at)

case class AccountsDisclosure(
    otherUsernames: Option[String],
    moreForgotten: Boolean,
    household: Option[String]
):
  def onlyThisAccount = otherUsernames.isEmpty
