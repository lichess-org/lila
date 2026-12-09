package lila.puzzle
import scalalib.ThreadLocalRandom.odds

import java.time.Instant
import java.time.temporal.ChronoUnit

import lila.core.misc.puzzle.DailyChange
import lila.db.dsl.{ *, given }
import lila.memo.CacheApi.*

import Puzzle.BSONFields as F

final private[puzzle] class DailyPuzzle(
    colls: PuzzleColls,
    pathApi: PuzzlePathApi,
    cacheApi: lila.memo.CacheApi
)(using Executor, Scheduler):

  import BsonHandlers.given

  private val cache =
    cacheApi[Instant, Option[DailyPuzzle.WithHtml]](4, "puzzle.daily"):
      _.expireAfterWrite(2.days).buildAsyncTimeoutZero()(find)

  def get: Fu[Option[DailyPuzzle.WithHtml]] = cache.get(DailyPuzzle.startOfDay(nowInstant))

  private def find(startOfDay: Instant): Fu[Option[DailyPuzzle.WithHtml]] =
    DailyPuzzle
      .resolve(
        current = findCurrent(startOfDay),
        pickNew = findNewBiased(startOfDay),
        latest = findLatest
      )
      .recoverWith:
        case e: Exception =>
          logger.error(s"daily puzzle: selection failed for $startOfDay", e)
          findLatest
      .addEffect:
        case None => logger.error(s"daily puzzle: no candidate for $startOfDay")
        case _ => ()
      .map2: puzzle =>
        import lila.ui.ChessHelper.*
        import scalatags.Text.all.span
        val ui = chessgroundMini(puzzle.fenAfterInitialMove.board, puzzle.color, puzzle.line.head.some)(span)
        DailyPuzzle.WithHtml(puzzle, Html(ui))

  private def findCurrent(startOfDay: Instant) = colls.puzzle:
    _.find(F.day.gte(startOfDay).lt(startOfDay.plus(1, ChronoUnit.DAYS)))
      .sort(sort.desc(F.day))
      .one[Puzzle]

  private def findLatest = colls.puzzle:
    _.find(F.day.exists(true))
      .sort(sort.desc(F.day))
      .one[Puzzle]

  private val maxTries = 10
  private val minPlaysBase = 9000
  private def findNewBiased(startOfDay: Instant, tries: Int = 0): Fu[Option[Puzzle]] =
    def tryAgainMaybe = (tries < maxTries).so(findNewBiased(startOfDay, tries + 1))
    import PuzzleTheme.*
    val minPlays = minPlaysBase * (maxTries - tries) / maxTries
    findNew(startOfDay, minPlays).flatMap:
      case None => tryAgainMaybe
      case Some(p) if p.hasTheme(anastasiaMate, arabianMate) && !odds(3) =>
        tryAgainMaybe.dmap(_.orElse(p.some))
      case p => fuccess(p)

  private def findNew(startOfDay: Instant, minPlays: Int): Fu[Option[Puzzle]] =
    colls
      .path:
        _.aggregateOne(): framework =>
          import framework.*
          val forbiddenThemes = List(PuzzleTheme.oneMove) :::
            odds(2).so(List(PuzzleTheme.checkFirst))
          Match(pathApi.select(PuzzleAngle.mix, PuzzleTier.top, 2150 to 2300)) -> List(
            Sample(3),
            Project(bdoc("ids" -> true, "_id" -> false)),
            UnwindField("ids"),
            PipelineOperator:
              lookup.simple(
                from = colls.puzzle.name,
                as = "puzzle",
                local = "ids",
                foreign = "_id",
                pipe = List(
                  bdoc(
                    "$match" -> bdoc(
                      Puzzle.BSONFields.plays.gt(minPlays),
                      Puzzle.BSONFields.day.exists(false),
                      Puzzle.BSONFields.issue.exists(false),
                      Puzzle.BSONFields.themes.nin(forbiddenThemes.map(_.key))
                    )
                  )
                )
              )
            ,
            UnwindField("puzzle"),
            ReplaceRootField("puzzle"),
            AddFields(bdoc("dayScore" -> bdoc("$multiply" -> barr("$plays", "$vote")))),
            Sort(Descending("dayScore")),
            Limit(1)
          )
      .flatMap:
        _.flatMap(puzzleReader.readOpt).so { puzzle =>
          colls
            .puzzle(_.updateField(bid(puzzle.id), F.day, startOfDay))
            .inject(puzzle.some)
            .addEffect: _ =>
              logger.info(s"Daily puzzle ${puzzle.id} for $startOfDay")
              lila.common.Bus.pub(DailyChange(puzzle.id))
        }

object DailyPuzzle:
  type Try = () => Fu[Option[DailyPuzzle.WithHtml]]

  case class WithHtml(puzzle: Puzzle, html: Html)

  def startOfDay(at: Instant): Instant = at.truncatedTo(ChronoUnit.DAYS)

  def isSameDay(day: Instant, at: Instant): Boolean =
    val start = startOfDay(at)
    !day.isBefore(start) && day.isBefore(start.plus(1, ChronoUnit.DAYS))

  private[puzzle] def resolve[A](
      current: Fu[Option[A]],
      pickNew: => Fu[Option[A]],
      latest: => Fu[Option[A]]
  )(using Executor): Fu[Option[A]] =
    current
      .flatMap:
        case some @ Some(_) => fuccess(some)
        case None => pickNew
      .flatMap:
        case some @ Some(_) => fuccess(some)
        case None => latest
