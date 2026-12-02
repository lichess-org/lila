package lila.recap

import reactivemongo.api.bson.*
import reactivemongo.api.bson.Macros.Annotations.Key

import lila.common.{ LilaScheduler, Uptime }
import lila.db.dsl.*

/* Enqueue heavy computations. Generic, could be move out of recap for reuse.
 * - persists the queue, allowing unbounded queue size and resiliency
 * - allows parallel processing of the queue with dynamic worker size
 */
trait ParallelQueue[A]:
  def enqueue(a: A): Fu[ParallelQueue.Entry[A]]
  def status(a: A): Fu[Option[ParallelQueue.Entry[A]]]

object ParallelQueue:

  case class Entry[A](@Key("_id") id: A, createdAt: Instant, startedAt: Option[Instant])
  object F:
    val id = "_id"
    val createdAt = "createdAt"
    val startedAt = "startedAt"

final class ParallelMongoQueue[A: BSONHandler](
    coll: Coll,
    parallelism: () => Int,
    computationTimeout: FiniteDuration,
    name: String
)(computation: A => Funit)(using Executor, Scheduler)(using mode: play.api.Mode)
    extends ParallelQueue[A]:

  import ParallelQueue.*
  private given BSONDocumentHandler[Entry[A]] = Macros.handler[Entry[A]]

  def enqueue(a: A): Fu[Entry[A]] = workQueue:
    status(a).flatMap:
      case Some(entry) => fuccess(entry)
      case None =>
        val entry = Entry(a, nowInstant, none)
        for _ <- coll.insert.one(entry).recover(lila.db.ignoreDuplicateKey)
        yield
          monitoring.enqueued.increment()
          entry

  def status(a: A): Fu[Option[Entry[A]]] = coll.byId[Entry[A]](a)

  private val monitoring = lila.mon.parallelQueue(name)

  // just to prevent race conditions when enqueuing stuff
  private val workQueue = scalalib.actor.AsyncActorSequencer(
    maxSize = Max(256),
    timeout = 5.seconds,
    s"$name.workQueue",
    lila.mon.asyncActorMonitor.full
  )

  /* Read the oldest <parallelism()> entries from the queue
   * start new ones, expire old ones
   */
  private val startAfter = if mode.isProd then 33.seconds else 3.seconds
  LilaScheduler(s"ParallelQueue($name).poll", _.Every(1.second), _.AtMost(5.seconds), _.Delay(startAfter)):

    def fetchEntriesToProcess: Fu[List[Entry[A]]] =
      coll.find(emptyBdoc).sort(sort.asc(F.createdAt)).cursor[Entry[A]]().list(parallelism())

    def start(id: A): Funit = coll.updateField(bid(id), F.startedAt, nowInstant).void

    // we only wait for enqueuing - NOT for the computation
    def computeThenRemoveFromQueue(entry: Entry[A]): Funit =
      monitoring.waitTime.record(java.time.Duration.between(entry.createdAt, nowInstant).toNanos)
      for _ <- start(entry.id)
      yield computation(entry.id).foreach: _ =>
        remove(entry.id)

    def remove(id: A): Funit = coll.delete.one(bid(id)).void

    fetchEntriesToProcess.flatMap: entries =>
      monitoring.parallelism.update(entries.size)
      entries.sequentiallyVoid: next =>
        next.startedAt.fold(computeThenRemoveFromQueue(next)): started =>
          val expired =
            started.isBefore(nowInstant.minusSeconds(computationTimeout.toSeconds.toInt)) ||
              started.isBefore(Uptime.startedAt)
          expired.so:
            for
              _ <- remove(next.id)
              _ = monitoring.computeTimeout.increment()
            yield ()

  LilaScheduler(
    s"ParallelQueue($name).monitor",
    _.Every(10.seconds),
    _.AtMost(5.seconds),
    _.Delay(startAfter)
  ):
    monitoring.parallelismSetting.update(parallelism())
    coll.countAll.map(n => monitoring.size.update(n.toDouble))
