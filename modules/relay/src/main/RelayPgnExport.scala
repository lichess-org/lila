package lila.relay

import chess.format.pgn.{ PgnStr, Tag }

import lila.study.{ Study, Chapter, ChapterRepo, PgnDump }

final class RelayPgnExport(
    roundRepo: RelayRoundRepo,
    studyChapterRepo: ChapterRepo,
    studyPgnDump: PgnDump,
    routeUrl: lila.core.config.RouteUrl
)(using Executor):

  def ofChapter(sc: Study.WithChapter, flags: PgnDump.WithFlags = defaultFlags): Fu[Option[PgnStr]] =
    roundRepo
      .byIdWithTour(sc.study.id.into(RelayRoundId))
      .flatMapz: rt =>
        ofGame(rt.withStudy(sc.study), sc.chapter, flags).map(_.some)

  def ofFirstChapter(s: Study): Fu[Option[PgnStr]] =
    studyChapterRepo
      .firstByStudy(s.id)
      .flatMapz: chapter =>
        ofChapter(Study.WithChapter(s, chapter))

  def ofGame(rt: RelayRound.WithTourAndStudy, chapter: Chapter, flags: PgnDump.WithFlags): Fu[PgnStr] =
    studyPgnDump.ofChapter(rt.study, flagsFor(rt.withTour, chapter, flags))(chapter)

  private[relay] val defaultFlags = PgnDump.WithFlags(
    comments = true, // analysis
    variations = false,
    clocks = true,
    orientation = false
  )

  private[relay] def requestPgnFlags(using Req): PgnDump.WithFlags =
    studyPgnDump.requestPgnFlags(defaultFlags)

  private[relay] def flagsFor(rt: RelayRound.WithTour, chapter: Chapter, flags: PgnDump.WithFlags) =
    flags.copy(
      updateTags = tags =>
        val gameUrl = routeUrl(rt.call(chapter.id))
        val site: String = tags(_.Site).fold(gameUrl.value): original =>
          lila.common.url.parse(original).toOption match
            case None => original
            case Some(url) if url.path.sizeIs > 6 => url.toString
            case _ => gameUrl.value
        tags +
          Tag("BroadcastName", rt.tour.name.value) +
          Tag("BroadcastURL", routeUrl(rt.call)) +
          Tag("GameURL", gameUrl) +
          Tag(_.Site, site)
    )
