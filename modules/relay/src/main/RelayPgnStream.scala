package lila.relay

import chess.format.pgn.PgnStr
import org.apache.pekko.stream.Materializer
import org.apache.pekko.stream.scaladsl.*
import reactivemongo.pekkostream.cursorProducer

import lila.common.Bus
import lila.db.dsl.*
import lila.relay.BSONHandlers.given
import lila.relay.RelayRoundRepo.selectors.notLongFinished
import lila.study.{ Chapter, ChapterRepo, PgnDump, Study, StudyRepo }
import lila.core.Context

final class RelayPgnStream(
    pgnExport: RelayPgnExport,
    roundRepo: RelayRoundRepo,
    tourRepo: RelayTourRepo,
    studyRepo: StudyRepo,
    studyChapterRepo: ChapterRepo,
    studyPgnDump: PgnDump
)(using Executor, Materializer):

  import pgnExport.*

  def ofGames(rt: RelayRound.WithTourAndStudy, flags: PgnDump.WithFlags)(using Context): Source[PgnStr, ?] =
    studyPgnDump.chaptersOf(rt.study, flagsFor(rt.withTour, _, flags))

  def ofStudy(s: Study)(using Context): Fu[Option[Source[PgnStr, ?]]] =
    roundRepo
      .byIdWithTour(s.id.into(RelayRoundId))
      .map2: rt =>
        ofGames(rt.withStudy(s), requestPgnFlags)

  def exportFullTourAs(tour: RelayTour, authorized: Option[Me])(using Context): Source[PgnStr, ?] =
    Source.futureSource:
      for
        rounds <- roundRepo.byTourOrdered(tour.id)
        studies <- studyRepo.byOrderedIds(rounds.map(_.studyId))
        visible = studies.filter(_.canView(authorized.map(_.userId)))
        withStudy =
          for
            r <- rounds
            s <- visible.find(_.id == r.studyId)
          yield r.withTour(tour).withStudy(s)
      yield Source(withStudy).flatMapConcat(ofGames(_, requestPgnFlags))

  private val fileR = """[\s,]""".r
  private val dateFormatter = java.time.format.DateTimeFormatter.ofPattern("yyyy.MM.dd")

  def filename(tour: RelayTour): String =
    val date = dateFormatter.print(tour.syncedAt | tour.createdAt)
    fileR.replaceAllIn(s"lichess_broadcast_${tour.slug}_${tour.id}_$date", "")

  def parseExportDate(id: RelayRoundId): Option[Instant] =
    val regex = """_(\d{4})_(\d{2})""".r
    id.value match
      case regex(y, m) =>
        for
          year <- y.toIntOption
          month <- m.toIntOption
          date <- scala.util.Try(instantOf(year, month, 1, 0, 0)).toOption
        yield date
      case _ => none

  def exportFullMonth(since: Instant)(using Context): Source[PgnStr, ?] =
    roundRepo.coll
      .aggregateWith[Bdoc](readPreference = ReadPref.sec): framework =>
        import framework.*
        List(
          Match(dateBetween("startedAt", since.some, since.plusMonths(1).some)),
          Sort(Ascending("startedAt")),
          PipelineOperator:
            lookup.pipelineFull(
              from = tourRepo.coll.name,
              as = "tour",
              let = bdoc("tourId" -> "$tourId"),
              pipe = List(
                bdoc:
                  "$match" -> expr:
                    and(
                      bdoc("$eq" -> barr("$_id", "$$tourId")),
                      bdoc("$gte" -> barr("$tier", RelayTour.Tier.normal))
                    )
              )
            )
          ,
          Unwind("tour")
        )
      .documentSource()
      .mapConcat: doc =>
        for
          round <- doc.asOpt[RelayRound]
          tour <- doc.getAsOpt[RelayTour]("tour")
        yield round.withTour(tour)
      .mapAsync(4): rt =>
        studyRepo.publicById(rt.round.studyId).map2(rt.withStudy)
      .mapConcat(_.toList)
      .flatMapConcat(ofGames(_, defaultFlags))
      .throttle(100, 1.second)

  def streamRoundGames(rs: RelayRound.WithStudy)(using Context): Source[PgnStr, ?] =
    val flags = requestPgnFlags
    Source.futureSource:
      tourRepo
        .byId(rs.relay.tourId)
        .orFail(s"Missing tour for round ${rs.relay.id}")
        .map(rs.withTour)
        .map: rt =>
          initialSource(rt, flags).concat(pgnSource(flags, SyncResult.roundBusChannel(rt.relay.id)))

  def streamTourGames(tour: RelayTour)(using Context): Source[PgnStr, ?] =
    val flags = requestPgnFlags
    Source.futureSource:
      for
        rounds <- roundRepo.byTourOrdered(tour.id, notLongFinished)
        withStudies <- withStudies(rounds.map(_.withTour(tour)))
      yield Source(withStudies)
        .flatMapConcat(initialSource(_, flags))
        .concat(pgnSource(flags, SyncResult.tourBusChannel(tour.id)))

  def streamGroupGames(group: RelayGroup)(using Context): Source[PgnStr, ?] =
    val flags = requestPgnFlags
    Source.futureSource:
      for
        allTours <- tourRepo.byIds(group.tours.toList)
        tours = allTours.filter(_.canView)
        rounds <- roundRepo.byToursOrdered(tours.map(_.id), notLongFinished)
        tourMap = tours.mapBy(_.id)
        withTours =
          for
            round <- rounds
            tour <- tourMap.get(round.tourId)
          yield round.withTour(tour)
        withStudies <- withStudies(withTours)
      yield Source(withStudies)
        .flatMapConcat(initialSource(_, flags))
        .concat(pgnSource(flags, SyncResult.groupBusChannel(group.id)))

  private def withStudies(withTours: List[RelayRound.WithTour]) = for
    studies <- studyRepo.publicByIds(withTours.map(_.round.studyId))
    studyMap = studies.mapBy(_.id)
  yield withTours.flatMap(rt => studyMap.get(rt.round.studyId).map(rt.withStudy))

  private def pgnSource(flags: PgnDump.WithFlags, busChannel: String) =
    Source
      .queue[SyncEvent](8, org.apache.pekko.stream.OverflowStrategy.dropHead)
      .mapMaterializedValue: queue =>
        val sub = Bus.subscribeFunDyn(busChannel) { case SyncResult.Ok(chapters, _, in) =>
          val chapterIds = chapters.view.filter(c => c.tagUpdate || c.newMoves > 0).map(_.id).toSet
          queue.offer(SyncEvent(chapterIds, in))
        }
        queue
          .watchCompletion()
          .addEffectAnyway:
            Bus.unsubscribeDyn(sub, List(busChannel))
      .flatMapConcat: event =>
        studyChapterRepo.byIdsSource(event.chapterIds).map(_ -> event.in)
      .throttle(16, 1.second)
      .mapAsync(1): (chapter, in) =>
        ofGame(in, chapter, flags)

  private case class SyncEvent(chapterIds: Set[StudyChapterId], in: RelayRound.WithTourAndStudy)

  private def initialSource(rt: RelayRound.WithTourAndStudy, flags: PgnDump.WithFlags)(using Context) =
    if rt.relay.hasStarted
    then ofGames(rt, flags)
    else Source.empty[PgnStr]
