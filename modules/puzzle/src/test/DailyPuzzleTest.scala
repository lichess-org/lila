package lila.puzzle

import java.time.Instant

import scala.concurrent.{ Await, Future }
import scala.concurrent.duration.*

class DailyPuzzleTest extends munit.FunSuite:

  given Executor = scala.concurrent.ExecutionContextOpportunistic

  private val midnight = Instant.parse("2026-12-10T00:00:00Z")

  private def at(hours: Int, minutes: Int): Instant =
    midnight.plusSeconds(hours * 3600L + minutes * 60L)

  private def nextDay(hours: Int, minutes: Int): Instant =
    at(hours, minutes).plusSeconds(24 * 3600L)

  private def await[A](f: Future[A]): A = Await.result(f, 1.second)

  test("startOfDay truncates to UTC midnight"):
    assertEquals(DailyPuzzle.startOfDay(at(17, 39)), midnight)

  test("23:59 UTC still shows the puzzle of the current day"):
    assert(DailyPuzzle.isSameDay(midnight, at(23, 59)))

  test("00:00 UTC starts a new day"):
    assert(!DailyPuzzle.isSameDay(midnight, nextDay(0, 0)))
    assert(DailyPuzzle.isSameDay(nextDay(0, 0), nextDay(0, 0)))

  test("00:01 UTC belongs to the new day"):
    assert(DailyPuzzle.isSameDay(nextDay(0, 0), nextDay(0, 1)))

  test("repeated calls within one day keep the same day key"):
    assertEquals(DailyPuzzle.startOfDay(at(0, 1)), DailyPuzzle.startOfDay(at(23, 59)))

  test("the current puzzle is not replaced"):
    val result = await(
      DailyPuzzle.resolve(
        current = Future.successful(Some("today")),
        pickNew = Future.successful(Some("new")),
        latest = Future.successful(Some("latest"))
      )
    )
    assertEquals(result, Some("today"))

  test("a new puzzle is selected when the day has none"):
    val result = await(
      DailyPuzzle.resolve(
        current = Future.successful(None),
        pickNew = Future.successful(Some("new")),
        latest = Future.successful(Some("previous"))
      )
    )
    assertEquals(result, Some("new"))

  test("fallback keeps the previous puzzle when no candidate is found"):
    val result = await(
      DailyPuzzle.resolve(
        current = Future.successful(None),
        pickNew = Future.successful(None),
        latest = Future.successful(Some("previous"))
      )
    )
    assertEquals(result, Some("previous"))
