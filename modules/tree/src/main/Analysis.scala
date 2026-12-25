package lila.tree

import play.api.libs.json.JsObject
import chess.eval.WhiteScore
import chess.format.pgn.{ Pgn, PgnStr }
import chess.variant.Variant
import chess.{ Color, Ply }

import lila.tree.Analysis.EngineId

case class AnalysisProgress(gameId: GameId, payload: () => JsObject)
case class StudyAnalysisProgress(analysis: Analysis, complete: Boolean)
case class Engine(
    nodesPerMove: Int,
    id: EngineId,
    engineVersion: String
)

object Engine:
  val unknownVersion = "/unknown/"
  val unknown = Engine(0, EngineId.unknown, unknownVersion)
  val default = Engine(1_000_000, EngineId.fishnet, unknownVersion)

trait Analyser:
  def byId(id: Analysis.Id): Fu[Option[Analysis]]

trait Annotator:
  def toPgnString(pgn: Pgn): PgnStr
  def addEvals(p: Pgn, analysis: Analysis): Pgn

trait AnalysisJson:
  def bothPlayers(
      startedAtPly: Ply,
      analysis: Analysis,
      variant: Variant,
      withAccuracy: Boolean = true,
      division: chess.Division = chess.Division.empty
  ): JsObject

case class Analysis(
    id: Analysis.Id,
    initialScore: Option[WhiteScore], // missing in old analyses
    infos: List[Info],
    startPly: Ply,
    date: Instant,
    engine: Engine
):
  lazy val infosWithInitial: List[Info] =
    Info(startPly, initialScore.fold(evals.legacyInitial)(evals.fromScore), Nil) :: infos

  def infoAdvices(variant: Variant): InfoAdvices =
    infosWithInitial
      .sliding(2)
      .collect:
        case List(prev, info) => info -> info.hasVariation.so(Advice(prev, info, variant))
      .toList

  def advices(variant: Variant): List[Advice] = infoAdvices(variant).flatMap(_._2)
  def nodesPerMove: Int = engine.nodesPerMove
  def summary(variant: Variant): List[(Color, List[(Advice.Judgement, Int)])] =
    val all = advices(variant)
    Color.all.map { color =>
      color -> (Advice.Judgement.all.map { judgment =>
        judgment -> (all.count { adv =>
          adv.color == color && adv.judgment == judgment
        })
      })
    }

  def studyId = id.studyId
  def valid = infos.nonEmpty

  def nbEmptyInfos = infos.count(_.isEmpty)
  def emptyRatio: Double = nbEmptyInfos.toDouble / infos.size

object Analysis:

  val MAX_PLIES = 600

  enum Id:
    case Game(id: GameId)
    case Study(study: StudyId, id: StudyChapterId)

  object Id:
    def apply(gameId: GameId): Id = Game(gameId)
    def apply(study: StudyId, chapter: StudyChapterId): Id = Study(study, chapter)
    def apply(study: Option[StudyId], id: String): Id =
      study.fold(Game(GameId(id)))(Study(_, StudyChapterId(id)))

    extension (id: Id)

      def value: String = id match
        case Game(gameId) => gameId.value
        case Study(_, id) => id.value

      def gameId: Option[GameId] = id match
        case Game(gameId) => Some(gameId)
        case _ => None

      def chapterId: Option[StudyChapterId] = id match
        case Study(_, chapterId) => Some(chapterId)
        case _ => None

      def studyId: Option[StudyId] = id match
        case Study(studyId, _) => Some(studyId)
        case _ => None

  def positionHash(
      variant: chess.variant.Variant,
      initialFen: Option[chess.format.Fen.Full],
      moves: String
  ): Array[Byte] = java.security.MessageDigest
    .getInstance("MD5")
    .digest(s"$variant $initialFen $moves".getBytes(java.nio.charset.StandardCharsets.UTF_8))
    .take(12)

  opaque type EngineId = String
  object EngineId extends OpaqueString[EngineId]:
    val fishnet: EngineId = "fishnet"
    val unknown: EngineId = "unknown"
    def fishnet(version: String): EngineId = s"fishnet-${version.replace('.', '_')}"
