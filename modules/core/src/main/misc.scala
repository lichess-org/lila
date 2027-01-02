package lila.core
package misc

import play.api.i18n.Lang
import scalalib.data.LazyFu

import lila.core.id.{ ClasId, GameId, PuzzleId }
import lila.core.user.Me
import lila.core.userId.*

package streamer:
  case class StreamStart(userId: UserId, streamerName: String)

  case class StreamInfo(name: String, lang: String)
  case class StreamersOnline(streamers: Map[UserId, StreamInfo])

package clas:

  enum ClasBus:
    case CanKidsUseMessages(kid1: UserId, kid2: UserId, promise: Promise[Boolean])
    case IsTeacherOf(teacher: UserId, student: UserId, promise: Promise[Boolean])
    case ClasMatesAndTeachers(kid: UserId, promise: Promise[Set[UserId]])

  case class ClasTeamConfig(name: String, teacherIds: NonEmptyList[UserId], studentIds: LazyFu[List[UserId]])
  case class ClasTeamUpdate(clasId: ClasId, wantsTeam: Option[ClasTeamConfig])(using val teacher: Option[Me])

package puzzle:
  case class StormRun(userId: UserId, score: Int)

  case class RacerRun(userId: UserId, score: Int)

  case class StreakRun(userId: UserId, score: Int)

  case class DailyChange(id: PuzzleId)

package lpv:
  import _root_.chess.format.pgn.PgnStr
  enum LpvEmbed:
    case PublicPgn(pgn: PgnStr)
    case PrivateStudy
  type LinkRender = (String, String) => Option[scalatags.Text.Frag]
  enum Lpv:
    case AllPgnsFromText(text: String, max: Max, promise: Promise[Map[String, LpvEmbed]])
    case LinkRenderFromText(text: String, promise: Promise[LinkRender])

package mailer:
  case class CorrespondenceOpponent(
      opponentId: Option[UserId],
      remainingTime: Option[java.time.Duration],
      gameId: GameId
  )
  case class CorrespondenceOpponents(userId: UserId, opponents: List[CorrespondenceOpponent])

package push:
  case class TourSoon(tourId: String, tourName: String, userIds: Iterable[UserId], swiss: Boolean)

package oauth:
  opaque type AccessTokenId = String
  object AccessTokenId extends OpaqueString[AccessTokenId]

  case class TokenRevoke(id: AccessTokenId)

package analysis:
  final class MyEnginesAsJson(val get: Option[Me] => Fu[play.api.libs.json.JsObject])

package appeal:
  case class AppealReply(userId: UserId)

type BookmarkExists = (game.Game, Option[userId.UserId]) => Fu[Boolean]

package practice:
  import lila.core.id.{ StudyId, StudyChapterId }
  case class OnComplete(userId: UserId, studyId: StudyId, chapterId: StudyChapterId)

case class AuthCustomUi(name: String, imagePath: String, cssClass: String, lang: Lang)

enum AppealTopic:
  case cheat, boost, close, comm, rank, arena, prize, report, play, chat, blog, streamer, warning, legacy
  def key = toString
object AppealTopic:
  def byKey = values.mapBy(_.toString)

type AppealCountType = (Set[UserId], Instant, Option[Instant]) => Fu[Map[UserId, Int]]
opaque type AppealCount = AppealCountType
object AppealCount extends FunctionWrapper[AppealCount, AppealCountType]

type AppealPresetTag = AppealTopic | "any" | "none"
