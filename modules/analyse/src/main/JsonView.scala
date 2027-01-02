package lila.analyse

import chess.variant.Variant
import chess.{ ByColor, Division, Ply }
import play.api.libs.json.*

import lila.common.Json.given
import lila.core.game.SideAndStart
import lila.tree.{ Analysis, Engine }

object JsonView extends lila.tree.AnalysisJson:

  def moves(analysis: Analysis, variant: Variant, withGlyph: Boolean = true) =
    JsArray(analysis.infoAdvices(variant).map { (info, adviceOption) =>
      Json
        .obj()
        .add("eval" -> info.cp)
        .add("mate" -> info.exportMate)
        .add("best" -> info.best.map(_.uci))
        .add("variation" -> info.variation.nonEmpty.option(info.variation.mkString(" ")))
        .add("judgment" -> adviceOption.map { a =>
          Json
            .obj(
              "name" -> a.judgment.name,
              "comment" -> a.makeComment(false)
            )
            .add(
              "glyph" -> withGlyph.option(
                Json.obj(
                  "id" -> a.judgment.glyph.id,
                  "name" -> a.judgment.glyph.name,
                  "symbol" -> a.judgment.glyph.symbol
                )
              )
            )
        })
    })

  def player(pov: SideAndStart)(
      analysis: Analysis,
      variant: Variant,
      accuracy: Option[ByColor[AccuracyPercent]],
      phases: ByColor[Map[GamePhase, AccuracyPercent]] = ByColor.fill(Map.empty)
  ) =
    analysis
      .summary(variant)
      .find(_._1 == pov.color)
      ._2F
      .map { s =>
        JsObject(s.map { (nag, nb) =>
          nag.toString.toLowerCase -> JsNumber(nb)
        })
          .add("acpl", lila.analyse.AccuracyCP.mean(pov, analysis))
          .add("accuracy", accuracy.map(_(pov.color).toInt))
          .add("phases", phaseJson(phases(pov.color)))
      }

  private def phaseJson(phases: Map[GamePhase, AccuracyPercent]): Option[JsObject] =
    Option.when(phases.nonEmpty):
      JsObject:
        phaseNames.flatMap: phase =>
          phases.get(phase).map(p => phase -> JsNumber(p.toInt))

  def bothPlayers(
      startedAtPly: Ply,
      analysis: Analysis,
      variant: Variant,
      withAccuracy: Boolean = true,
      division: Division = Division.empty
  ) =
    val accuracy = withAccuracy.so(AccuracyPercent.gameAccuracy(startedAtPly.turn, analysis))
    val phases = AccuracyPercent.phaseAccuracies(division, analysis)
    val both = ByColor[Option[JsObject]]: color =>
      player(SideAndStart(color, startedAtPly))(analysis, variant, accuracy, phases)
    Json.obj("id" -> analysis.id.value, "nodesPerMove" -> analysis.nodesPerMove, "engine" -> analysis.engine)
      ++ Json.toJsObject(both)

  def mobile(game: Game, analysis: Analysis) =
    Json.obj(
      "summary" -> bothPlayers(game.startedAtPly, analysis, game.variant, withAccuracy = false),
      "moves" -> moves(analysis, game.variant)
    )

  def analysisHeader(root: lila.tree.Root, division: Division, analysis: Analysis, variant: Variant) =
    Json.obj(
      "division" -> division,
      "summary" -> bothPlayers(root.ply, analysis, variant, division = division)
    )

  def augmentLocalAnalysis(json: JsValue): JsResult[JsObject] =
    for
      analysis <- (json \ "analysis").validate[lila.analyse.Analysis]
      middle <- (json \ "division" \ "middle").validateOpt[Int]
      end <- (json \ "division" \ "end").validateOpt[Int]
      variantKey <- (json \ "variant").validateOpt[String]
    yield
      val variant = Variant.orDefault(Variant.LilaKey(~variantKey))
      val division = Division(middle.map(Ply(_)), end.map(Ply(_)), Ply(analysis.infos.size + 1))
      val absoluteDivision = division.copy(
        middle = division.middle.map(_ + analysis.startPly),
        end = division.end.map(_ + analysis.startPly),
        plies = division.plies + analysis.startPly
      )
      Json.obj(
        "summary" -> bothPlayers(
          analysis.startPly,
          analysis,
          variant,
          division = absoluteDivision
        ),
        "moves" -> moves(analysis, variant)
      )

  private given Reads[Engine] = Json.reads

  given Reads[Analysis] = Reads: js =>
    for
      _ <-
        if (js \ "infos").asOpt[JsArray].exists(_.value.sizeIs > Analysis.MAX_PLIES) then
          JsError("Too much info")
        else JsSuccess(())
      rawId <- (js \ "id").validate[String]
      rawStudyIdOpt <- (js \ "studyId").validateOpt[String]
      startPly <- (js \ "startPly").validate[Ply]
      initialScore <- Info.readScore(js \ "initialEval", startPly)
      infos <- (js \ "infos").validate[List[Info]]
      date <- (js \ "date").validate[Instant]
      engine <- (js \ "engine").validate[Engine]
    yield Analysis(
      id = rawStudyIdOpt match
        case Some(sid) => Analysis.Id.Study(StudyId(sid), StudyChapterId(rawId))
        case None => Analysis.Id.Game(GameId(rawId)),
      initialScore = initialScore,
      infos = infos,
      startPly = startPly,
      date = date,
      engine = engine
    )

  private given OWrites[Engine] = e =>
    Json.obj("nodesPerMove" -> e.nodesPerMove, "version" -> e.engineVersion)
