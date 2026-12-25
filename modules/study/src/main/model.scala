package lila.study

import chess.format.{ Fen, UciPath }
import chess.variant.Variant

import lila.core.id.RelayRoundId
import lila.tree.Branch

private enum ExplorerGameRef:
  case Game(id: GameId) // lichess or masters
  case Broadcast(roundId: RelayRoundId, chapterId: StudyChapterId)

private case class ExplorerGame(ch: StudyChapterId, path: UciPath, ref: ExplorerGameRef, insert: Boolean):
  def chapterId = ch
  val position = Position.Ref(chapterId, path)

case class Who(u: UserId, sri: lila.core.socket.Sri):
  def myId = u.into(MyId)
case class RelayToggle(studyId: StudyId, v: Boolean, who: Who)
case class Kick(studyId: StudyId, userId: UserId, who: MyId)
case class IsOfficialRelay(studyId: StudyId, promise: Promise[Boolean])
case class RelayInfo(tourName: String, roundPath: String)
case class GetRelayInfo(roundId: RelayRoundId, promise: Promise[Option[RelayInfo]])

case class AddNode(
    studyId: StudyId,
    positionRef: Position.Ref,
    node: (Variant, Fen.Full) => Either[chess.ErrorStr, Branch],
    opts: MoveOpts,
    relay: Option[Chapter.Relay] = None
)(using val who: Who)

enum StudyGroup:
  case all, mine, mineMember, minePublic, minePrivate, mineLikes, byOwner, staffPicks, search
  case topic(name: Option[StudyTopic])
  def isTopic: Boolean = this match
    case StudyGroup.topic(_) => true
    case _ => false
  def isPersonal: Boolean = this match
    case StudyGroup.mine | StudyGroup.mineMember | StudyGroup.minePublic | StudyGroup.minePrivate => true
    case _ => false
