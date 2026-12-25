package lila.appeal

import java.time.ZoneOffset

opaque type NodeId = String
object NodeId extends OpaqueString[NodeId]
opaque type AnswerId = String
object AnswerId extends OpaqueString[AnswerId]

enum Answerer:
  case User, Mod

enum AppealEffect:
  case Sleep(months: Int)
  case Close
  case Unmark

sealed trait AppealNode:
  def id: NodeId

sealed trait QuestionNode extends AppealNode:
  def answerer: Answerer
  def question: String

case class ChoiceNode(
    id: NodeId,
    answerer: Answerer,
    question: String,
    branches: NonEmptyList[AnswerBranch]
) extends QuestionNode:
  def hasAnswer(answerId: AnswerId) = branches.exists(_.id == answerId)
  def getAnswerBranch(answerId: AnswerId) = branches.find(_.id == answerId)

case class FreeResponseNode(
    id: NodeId,
    answerer: Answerer,
    question: String,
    nextNodeId: NodeId,
    optional: Boolean = false
) extends QuestionNode

case class ActionNode(
    id: NodeId,
    text: String,
    effects: List[AppealEffect] = Nil
) extends AppealNode:
  def withDate: String =
    """in (\d+) months""".r.replaceAllIn(
      text,
      m =>
        val date = nowInstant.atZone(ZoneOffset.UTC).toLocalDate.plusDays(m.group(1).toInt * 30)
        s"${m.matched} ($date)"
    )

case class AnswerBranch(id: AnswerId, answer: String, nextNodeId: NodeId)

case class AppealFlow(rootId: NodeId, nodes: Map[NodeId, AppealNode]):
  def root: AppealNode = nodes(rootId)

object AppealFlow:

  def rootNodeAnswerer(topic: AppealTopic) =
    appealFlows.get(topic).map(_.root).collect { case q: QuestionNode => q.answerer }

  def findNodeById(topic: AppealTopic, id: NodeId): Option[AppealNode] = appealFlows
    .get(topic)
    .flatMap(_.nodes.get(id))

  def nextNode(appeal: Appeal): Option[AppealNode] =
    appealFlows
      .get(appeal.topic)
      .flatMap: flow =>
        if appeal.msgs.isEmpty then flow.root.some
        else appeal.msgs.lastOption.flatMap(nextNodeId(flow, _)).flatMap(flow.nodes.get)

  // The other side (user vs mod) may move past an optional node
  def nextNodeFor(appeal: Appeal, answerer: Answerer): Option[AppealNode] =
    nextNode(appeal).flatMap:
      case rn: FreeResponseNode if rn.optional && rn.answerer != answerer =>
        findNodeById(appeal.topic, rn.nextNodeId)
      case node => node.some

  private def nextNodeId(flow: AppealFlow, msg: AppealMsg): Option[NodeId] = msg match
    case event: ChoiceEvent =>
      flow.nodes.get(event.nodeId) match
        case Some(cn: ChoiceNode) => cn.getAnswerBranch(event.answerId).map(_.nextNodeId)
        case _ => none
    case event: FreeResponseEvent =>
      flow.nodes.get(event.nodeId) match
        case Some(rn: FreeResponseNode) => rn.nextNodeId.some
        case _ => none
    case _: ActionEvent => none
    case _: MessageEvent => none
    case _: LegacyMessage => none

  private def make(appealNodes: NonEmptyList[AppealNode]) =
    AppealFlow(appealNodes.head.id, appealNodes.toList.mapBy(_.id))

  private val appealFlows: Map[AppealTopic, AppealFlow] = Map(
    AppealTopic.cheat -> AppealFlow.make(
      NonEmptyList.of(
        ChoiceNode(
          NodeId("accept-cheat-mark"),
          Answerer.User,
          """Your account is banned for engine/computer assistance.

Did you ever get help from a chess engine during a game?""",
          NonEmptyList.of(
            AnswerBranch(
              AnswerId("yes"),
              "Yes, I used external assistance in my games.",
              NodeId("yes-additional-context")
            ),
            AnswerBranch(
              AnswerId("no"),
              "No, I deny having used external assistance in my games.",
              NodeId("additional-context")
            )
          )
        ),
        ChoiceNode(
          NodeId("many-infractions"),
          Answerer.Mod,
          "Does user have many infractions?",
          NonEmptyList.of(
            AnswerBranch(AnswerId("yes-3"), "Yes (3 months)", NodeId("wait-3-months")),
            AnswerBranch(AnswerId("yes-6"), "Yes (6 months)", NodeId("wait-6-months")),
            AnswerBranch(AnswerId("yes-12"), "Yes (12 months)", NodeId("wait-12-months")),
            AnswerBranch(AnswerId("no"), "No", NodeId("second-chance"))
          )
        ),
        FreeResponseNode(
          NodeId("yes-additional-context"),
          Answerer.User,
          "Optionally, you may provide additional context.",
          NodeId("many-infractions"),
          optional = true
        ),
        FreeResponseNode(
          NodeId("additional-context"),
          Answerer.User,
          "Optionally, you may provide additional context.",
          NodeId("is-mark-valid"),
          optional = true
        ),
        ChoiceNode(
          NodeId("is-mark-valid"),
          Answerer.Mod,
          "Is mark valid?",
          NonEmptyList.of(
            AnswerBranch(AnswerId("yes"), "Yes", NodeId("mark-is-valid")),
            AnswerBranch(AnswerId("no"), "No", NodeId("false-positive"))
          )
        ),
        ChoiceNode(
          NodeId("mark-is-valid"),
          Answerer.User,
          "We have determined the mark is valid.",
          NonEmptyList.of(
            AnswerBranch(AnswerId("regret-mistake"), "I regret my mistake.", NodeId("many-infractions")),
            AnswerBranch(
              AnswerId("disagree-with-outcome"),
              "I disagree with the outcome.",
              NodeId("decision-final")
            )
          )
        ),
        ActionNode(
          NodeId("wait-3-months"),
          """At least two accounts controlled by you or related to this account have broken our fair play rules (https://lichess.org/terms-of-service).

Please appeal again in 3 months, as we will not give another chance before then. Do not create any new accounts until you appeal again.

We do not remove restrictions from accounts marked correctly for external assistance. Hence, following a review after the waiting period, we may allow you a separate account to resume playing without restrictions."""
        ),
        ActionNode(
          NodeId("wait-6-months"),
          """At least two accounts controlled by you or related to this account have broken our fair play rules (https://lichess.org/terms-of-service).

Please appeal again in 6 months, as we will not give another chance before then. Do not create any new accounts until you appeal again.

We do not remove restrictions from accounts marked correctly for external assistance. Hence, following a review after the waiting period, we may allow you a separate account to resume playing without restrictions."""
        ),
        ActionNode(
          NodeId("wait-12-months"),
          """At least two accounts controlled by you or related to this account have broken our fair play rules (https://lichess.org/terms-of-service).

Please appeal again in 12 months, as we will not give another chance before then. Do not create any new accounts until you appeal again.

We do not remove restrictions from accounts marked correctly for external assistance. Hence, following a review after the waiting period, we may allow you a separate account to resume playing without restrictions."""
        ),
        ActionNode(
          NodeId("second-chance"),
          """As per our policy, we cannot remove the ban from this account, but we will let you make another (final) account where you can play rated games. You will need to register the new account with a different email address.

We trust that you understand why this account was banned, and that in the future you will comply with our fair play rules (lichess.org/terms-of-service).

Please tell us the name of your new account after you have created it by replying to this message. Otherwise, your new account is likely to be closed by the moderation team.

Example: "My new account is @YOUR_ACCOUNT_NAME"
"""
        ),
        ActionNode(
          NodeId("decision-final"),
          """Your appeal has been denied, and the mark on the account will remain.

After carefully reviewing your case, we regret to inform you that the moderation team will not change the decision and will keep the original engine/external assistance flag on your account.

Our fair play policy is supported by robust detection methods and data. All appeals are handled by a team of experienced moderators who take the time to identify, consider, and discuss all relevant evidence before reaching a decision. Each appeal is decided on its own merits and no decision is made lightly.

To protect our methods and processes, we cannot engage in any further discussion about the decision, which is final. Our rights regarding moderation decisions are set out in our Terms of Service: lichess.org/terms-of-service.""",
          List(AppealEffect.Close)
        ),
        ActionNode(
          NodeId("false-positive"),
          """After investigating your case, we have determined that our cheat detection algorithms flagged your account mistakenly.

We are continuously improving our cheat detection so that we can efficiently prevent cheating while minimizing false positives. We apologize for the inconvenience, and have now removed the mark on your account.""",
          List(AppealEffect.Unmark, AppealEffect.Close)
        )
      )
    ),
    AppealTopic.boost -> AppealFlow.make(
      NonEmptyList.of(
        FreeResponseNode(
          NodeId("context"),
          Answerer.User,
          "Please provide any context you would like us to consider.",
          NodeId("select-outcome")
        ),
        ChoiceNode(
          NodeId("select-outcome"),
          Answerer.Mod,
          "Select the outcome:",
          NonEmptyList.of(
            AnswerBranch(
              AnswerId("second-chance-this-account"),
              "Second chance",
              NodeId("second-chance-this-account")
            ),
            AnswerBranch(
              AnswerId("second-chance-new-account"),
              "Second chance (new account)",
              NodeId("second-chance-new-account")
            ),
            AnswerBranch(AnswerId("many-infractions"), "Many infractions", NodeId("waiting-period"))
          )
        ),
        ActionNode(
          NodeId("second-chance-this-account"),
          """We are giving you a second chance on this account.

The rating manipulation mark has been removed, and you can play rated games on this account again. Please follow our fair play rules (https://lichess.org/terms-of-service). Another violation may result in a permanent restriction.""",
          List(AppealEffect.Unmark, AppealEffect.Close)
        ),
        ActionNode(
          NodeId("second-chance-new-account"),
          """As per our policy, we cannot remove the ban from this account, but we will let you make another (final) account where you can play rated games. You will need to register the new account with a different email address.

We trust that you understand why this account was banned, and that in the future you will comply with our fair play rules (lichess.org/terms-of-service).

Please tell us the name of your new account after you have created it by replying to this message. Otherwise, your new account is likely to be closed by the moderation team.

Example: "My new account is @YOUR_ACCOUNT_NAME"
"""
        ),
        ActionNode(
          NodeId("waiting-period"),
          """At least two accounts controlled by you or related to this account have broken our fair play rules (https://lichess.org/terms-of-service).

Please appeal again in 6 months, as we will not give another chance before then. Do not create any new accounts until you appeal again."""
        )
      )
    )
  )
