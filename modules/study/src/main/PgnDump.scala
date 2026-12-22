package lila.study

import chess.format.pgn as chessPgn
import chess.format.pgn.{ Comment, Glyphs, InitialComments, Pgn, PgnStr, PgnTree, Tag, Tags }
import org.apache.pekko.stream.scaladsl.*
import scalalib.StringOps.slug

import lila.tree.Node.{ Shape, Shapes }
import lila.tree.{ Analysis, Branch, Node, Root }
import lila.core.Context

final class PgnDump(
    chapterRepo: ChapterRepo,
    analyser: lila.tree.Analyser,
    annotator: lila.tree.Annotator,
    lightUserApi: lila.core.user.LightUserApi,
    net: lila.core.config.NetConfig
)(using Executor):

  import PgnDump.*

  def chaptersOf(study: Study, flags: Chapter => WithFlags)(using Context): Source[PgnStr, ?] =
    chapterRepo
      .orderedByStudySource(study.id)
      .mapAsync(1)(chapter => ofChapter(study, flags(chapter))(chapter))
      .throttle(chaptersPerSecond, 1.second)

  def ofFirstChapter(study: Study, flags: WithFlags): Fu[Option[PgnStr]] =
    chapterRepo
      .firstByStudy(study.id)
      .flatMapz: chapter =>
        ofChapter(study, flags)(chapter).map(some)

  def ofChapter(study: Study, flags: WithFlags)(chapter: Chapter): Fu[PgnStr] =
    flags.comments
      .so(chapter.serverEval)
      .filter(_.done)
      .so(eval => analyser.byId(eval.fromGameId.fold(Analysis.Id(study.id, chapter.id))(Analysis.Id(_))))
      .map(ofChapter(study, flags)(chapter, _))

  def requestPgnFlags(default: WithFlags = defaultFlags)(using Req): WithFlags =
    import lila.common.HTTPRequest.{ queryStringBool, queryStringBoolOpt }
    WithFlags(
      comments = queryStringBoolOpt("comments") | default.comments,
      variations = queryStringBoolOpt("variations") | default.variations,
      clocks = queryStringBoolOpt("clocks") | default.clocks,
      orientation = queryStringBool("orientation") | default.orientation
    )

  private val defaultFlags = WithFlags(
    comments = true,
    variations = true,
    clocks = true,
    orientation = true
  )

  private val fileR = """[\s,]""".r
  private val dateFormatter = java.time.format.DateTimeFormatter.ofPattern("yyyy.MM.dd")

  def ownerName(study: Study) = lightUserApi.sync(study.ownerId).fold(study.ownerId)(_.name)

  def filename(study: Study): String =
    val date = dateFormatter.print(study.createdAt)
    fileR.replaceAllIn(
      if study.isRelay
      then s"lichess_broadcast_${slug(study.name.value)}_$date"
      else s"lichess_study_${slug(study.name.value)}_by_${ownerName(study)}_$date",
      ""
    )

  def filename(study: Study, chapter: Chapter): String =
    val date = dateFormatter.print(chapter.createdAt)
    fileR.replaceAllIn(
      if study.isRelay
      then s"lichess_broadcast_${slug(study.name.value)}_${slug(chapter.name.value)}_$date"
      else
        s"lichess_study_${slug(study.name.value)}_${slug(chapter.name.value)}_by_${ownerName(study)}_$date"
      ,
      ""
    )

  private def makeTags(study: Study, chapter: Chapter)(using flags: WithFlags): Tags =
    flags.updateTags:
      Tags:
        val opening =
          chess.variant.Variant.list
            .openingSensibleVariants(chapter.setup.variant)
            .so(chess.opening.OpeningDb.searchInFens(chapter.root.mainline.take(40).map(_.fen.opening)))
        val genTags = List(
          Tag(_.Event, s"${study.name}: ${chapter.name}"),
          Tag(_.Variant, chapter.setup.variant.name.capitalize),
          Tag(_.ECO, opening.fold("?")(_.eco)),
          Tag(_.Opening, opening.fold("?")(_.name)),
          Tag(_.Result, "*") // required for SCID to import
        ) ::: study.isRelay.not.so(
          List(
            Tag("StudyName", study.name),
            Tag("ChapterName", chapter.name),
            Tag("ChapterURL", s"${net.baseUrl}/study/${study.id}/${chapter.id}"),
            Tag(_.Annotator, s"${net.baseUrl}/@/${ownerName(study)}")
          )
        ) ::: chapter.root.fen.isInitial.not.so(
          List(
            Tag(_.FEN, chapter.root.fen.value),
            Tag("SetUp", "1")
          )
        ) ::: (!chapter.tags.exists(_.Date)).so {
          val dateStr = Tag.UTCDate.format.print(chapter.createdAt)
          List(
            Tag(_.Date, dateStr),
            Tag(_.UTCDate, dateStr),
            Tag(_.UTCTime, Tag.UTCTime.format.print(chapter.createdAt))
          )
        } ::: List(
          flags.orientation.option(Tag("Orientation", chapter.setup.orientation.name)),
          chapter.isGamebook.option(Tag("ChapterMode", "gamebook"))
        ).flatten
        genTags
          .foldLeft(chapter.tagsExport.value.reverse): (tags, tag) =>
            if tags.exists(t => tag.name == t.name) && tag.name != Tag.FEN
            then tags
            else tag :: tags
          .reverse

  private def ofChapter(study: Study, flags: WithFlags)(
      chapter: Chapter,
      analysis: Option[Analysis]
  ): PgnStr =
    val tags = makeTags(study, chapter)(using flags)
    val pgn = rootToPgn(chapter.root, tags, study.ownerId.some)(using flags)
    annotator.toPgnString(analysis.fold(pgn)(annotator.addEvals(pgn, _)))

object PgnDump:

  def chaptersPerSecond(using ctx: lila.core.Context) =
    if ctx.userIs(_.isVerified) then 100
    else if ctx.isAuth then 30
    else 10

  case class WithFlags(
      comments: Boolean,
      variations: Boolean,
      clocks: Boolean,
      orientation: Boolean,
      updateTags: Update[Tags] = identity
  )
  val fullFlags = WithFlags(true, true, true, true)
  val withoutOrientation = fullFlags.copy(orientation = false)

  // Omit [%anno] for the study owner even when an imported chapter has a different Annotator.
  // Keep matching the tag for external authors and exports without a study owner.
  case class Exporter(annotator: Option[String], owner: Option[UserId]):
    def owns(id: UserId, name: String): Boolean =
      owner.contains(id) || annotator.exists(StudyPgnImport.annotatorMatches(_, id, name))
    def owns(name: String): Boolean =
      annotator.exists(_.toLowerCase == name.toLowerCase)

  private def exporterOf(tags: Tags, owner: Option[UserId]) = Exporter(tags("annotator"), owner)

  def rootToPgn(root: Root, tags: Tags, comments: InitialComments)(using WithFlags): Pgn =
    given Exporter = exporterOf(tags, none)
    toPgn(root, tags, comments)

  def rootToPgn(root: Root, tags: Tags, owner: Option[UserId] = none)(using flags: WithFlags): Pgn =
    given Exporter = exporterOf(tags, owner)
    val comments =
      if flags.comments then InitialComments(commentsWithShapes(root))
      else InitialComments.empty
    toPgn(root, tags, comments)

  private def toPgn(root: Root, tags: Tags, comments: InitialComments)(using WithFlags, Exporter): Pgn =
    lila.mon.Chronometer.syncMon(lila.mon.study.pgn.time):
      Pgn(
        tags,
        comments,
        root.children.first.map(branchToTree(_, root.children.variationsOnly)),
        root.ply.next
      )

  private def branchToTree(branch: Branch, variations: List[Branch])(using
      flags: WithFlags
  )(using Exporter): PgnTree =
    chess.Node(
      value = branchToMove(branch),
      child = branch.children.first.map(branchToTree(_, branch.children.variationsOnly)),
      variations = flags.variations.so(variations.map(branchToVariation))
    )

  private def branchToVariation(branch: Branch)(using WithFlags, Exporter) =
    chess.Variation(
      value = branchToMove(branch, asVariation = true),
      child = branch.children.first.map(branchToTree(_, branch.children.variationsOnly))
    )

  private def branchToMove(node: Branch, asVariation: Boolean = false)(using
      flags: WithFlags
  )(using Exporter) =
    chessPgn.Move(
      san = node.move.san,
      glyphs = flags.comments.so(node.glyphs.toBase),
      comments = flags.comments.so(commentsWithShapes(node)),
      opening = none,
      result = none,
      timeLeft = flags.clocks.so(node.clock.map(_.centis.roundSeconds)),
      variationComments = asVariation.so:
        flags.comments.so(node.startingComments.value.map(authoredComment))
    )

  private def commentsWithShapes(node: Node)(using Exporter): List[Comment] =
    node.comments.value.map(authoredComment) ::: shapeComment(node.shapes).toList

  private def authoredComment(comment: Node.Comment)(using exporter: Exporter): Comment =
    comment.by match
      case Node.Comment.Author.User(id, name) if !exporter.owns(id, name) =>
        Comment(s"""[%anno "${annoName(name)}", $id] ${comment.text}""")
      case Node.Comment.Author.External(name) if !exporter.owns(name) =>
        Comment(s"""[%anno "${annoName(name)}"] ${comment.text}""")
      case _ => comment.text.into(Comment)

  // the name sits between quotes inside a [%...] block, and neither can be escaped there
  private def annoName(name: String) = name.filterNot(c => c == '"' || c == ']')

  // [%csl Gb4,Yd5,Rf6][%cal Ge2e4,Ye2d4,Re2g4]
  private def shapeComment(shapes: Shapes): Option[Comment] =
    def render(as: String)(shapes: List[String]) =
      shapes match
        case Nil => ""
        case shapes => s"[%$as ${shapes.mkString(",")}]"
    val circles = render("csl"):
      shapes.value.collect { case Shape.Circle(brush, orig) =>
        s"${brush.head.toUpper}${orig.key}"
      }
    val arrows = render("cal"):
      shapes.value.collect { case Shape.Arrow(brush, orig, dest) =>
        s"${brush.head.toUpper}${orig.key}${dest.key}"
      }
    Comment.from(s"$circles$arrows".nonEmptyOption)
