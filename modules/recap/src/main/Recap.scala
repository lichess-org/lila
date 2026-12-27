package lila.recap

import chess.ByColor
import chess.format.pgn.SanStr
import play.api.libs.json.JsObject
import reactivemongo.api.bson.Macros.Annotations.Key

import lila.common.SimpleOpening
import lila.core.game.Source
import lila.recap.Recap.Counted
import lila.core.perm.Granter
import lila.ui.Context

case class Recap(
    @Key("_id") id: UserId,
    year: Int,
    games: RecapGames,
    puzzles: RecapPuzzles,
    createdAt: Instant
):
  def userIds = games.opponents.map(_.value)

case class RecapGames(
    nbs: NbWin,
    nbWhite: Int,
    moves: Int,
    openings: Recap.Openings,
    firstMoves: List[Counted[SanStr]],
    timePlaying: FiniteDuration,
    sources: Map[Source, Int],
    opponents: List[Counted[UserId]],
    perfs: List[Recap.Perf]
)

case class RecapPuzzles(nbs: NbWin = NbWin(), votes: PuzzleVotes = PuzzleVotes())

object Recap:

  private val availableAt = instantOf(yearToRecap, 12, 7, 0, 0)
  def availableForMe(mode: play.api.Mode)(using Me) =
    mode.notProd || nowInstant.isAfter(availableAt) || Granter(_.LichessTeam)

  private val promotedFrom = instantOf(yearToRecap, 12, 9, 0, 0)
  private val promotedUntil = instantOf(yearToRecap + 1, 1, 1, 0, 0)
  def promotedYear(using ctx: Context): Option[Int] =
    Option.when(
      ctx.user.exists(_.createdSinceDays(30)) &&
        ctx.noBot && nowInstant.isAfter(promotedFrom) && nowInstant.isBefore(promotedUntil)
    )(yearToRecap)

  case class Counted[A](value: A, count: Int)
  case class Perf(key: PerfKey, games: Int)

  type Openings = ByColor[Counted[SimpleOpening]]
  lazy val nopening = Counted(SimpleOpening.openingList.head, 0)

  type QueueEntry = ParallelQueue.Entry[UserId]

  enum Availability:
    case Available(data: JsObject)
    case Queued(data: JsObject)

case class NbWin(total: Int = 0, win: Int = 0)
case class PuzzleVotes(nb: Int = 0, themes: Int = 0)
