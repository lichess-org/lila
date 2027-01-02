package lila.study

import chess.format.Fen

import lila.core.game.WithInitialFen

final private class StudyMaker(
    lightUserApi: lila.core.user.LightUserApi,
    gameRepo: lila.core.game.GameRepo,
    namer: lila.core.game.Namer,
    chapterMaker: ChapterMaker,
    pgnDump: lila.core.game.PgnDump,
    gameOpening: lila.core.game.GameOpening
)(using Executor):

  def apply(data: StudyMaker.ImportGame, withRatings: Boolean)(using me: Me): Fu[Study.WithChapter] =
    data.form.gameId
      .so(gameRepo.gameWithInitialFen)
      .flatMap:
        case Some(WithInitialFen(game, initialFen)) =>
          val pov = Pov(game, data.form.orientation.flatMap(_.resolve) | chess.White)
          createFromPov(data, pov, initialFen, withRatings)
        case None => createFromScratch(data)
      .map { sc =>
        // apply specified From if any
        sc.copy(study = sc.study.copy(from = data.from | sc.study.from))
      }

  def apply(data: StudyForm.FormData)(using me: Me): Study.WithChapter =
    val study = Study.make(
      Study.From.Scratch,
      id = none,
      name = data.studyName,
      settings = data.settings.some,
      visibility = data.visibility
    )
    val chapterData = ChapterMaker.Data(StudyChapterName("Chapter 1"))
    val chapter = chapterMaker.fromFenOrBlank(study, chapterData, order = 1, me.userId)
    Study.WithChapter(study.withChapter(chapter), chapter)

  private def createFromScratch(data: StudyMaker.ImportGame)(using me: Me): Fu[Study.WithChapter] =
    val study = Study.make(Study.From.Scratch, data.id, data.name, data.settings)
    chapterMaker
      .fromFenOrPgnOrBlank(
        study,
        ChapterMaker.Data(
          game = none,
          name = StudyChapterName("Chapter 1"),
          variant = data.form.variant,
          fen = data.form.fen,
          pgn = data.form.pgnStr,
          orientation = data.form.orientation | ChapterMaker.Orientation.Auto,
          mode = data.form.mode | ChapterMaker.Mode.Normal,
          initial = true
        ),
        order = 1,
        userId = me.userId
      )
      .map: chapter =>
        Study.WithChapter(study.withChapter(chapter), chapter)

  private def createFromPov(
      data: StudyMaker.ImportGame,
      pov: Pov,
      initialFen: Option[Fen.Full],
      withRatings: Boolean
  )(using me: Me): Fu[Study.WithChapter] = {
    for
      root <- chapterMaker.makeRoot(pov.game, data.form.pgnStr, initialFen)
      tags <- pgnDump.tags(pov.game, initialFen, none, gameOpening(pov.game, true), withRatings)
      name <- StudyChapterName.from(namer.gameVsText(pov.game, withRatings)(using lightUserApi.async))
      study = Study.make(Study.From.Game(pov.gameId), data.id, StudyName("Game study").some, none)
      chapter = Chapter.make(
        studyId = study.id,
        name = name,
        setup = Chapter.Setup(
          gameId = pov.gameId.some,
          variant = pov.game.variant,
          orientation = pov.color
        ),
        root = root,
        tags = StudyPgnTags(tags),
        order = 1,
        ownerId = me.userId,
        practice = false,
        recall = false,
        gamebook = false,
        conceal = None
      )
    yield Study.WithChapter(study.withChapter(chapter), chapter)
  }.addEffect: swc =>
    chapterMaker.notifyChat(swc.study, pov.game, me.userId)

object StudyMaker:

  case class ImportGame(
      form: StudyForm.importGame.Data = StudyForm.importGame.Data(),
      id: Option[StudyId] = None,
      name: Option[StudyName] = None,
      settings: Option[Settings] = None,
      from: Option[Study.From] = None
  )
