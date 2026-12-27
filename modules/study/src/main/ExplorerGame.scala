package lila.study

import chess.format.pgn.{ Comment as CommentStr, Parser, Tags }
import chess.format.{ Fen, Uci, UciPath }
import chess.variant.Variant

import lila.common.Bus
import lila.tree.Node.Comment
import lila.tree.{ Branch, Branches, Node, Root }

final private class ExplorerGameApi(
    explorer: lila.core.game.Explorer,
    studyRepo: StudyRepo,
    chapterRepo: ChapterRepo,
    namer: lila.core.game.Namer,
    lightUserApi: lila.core.user.LightUserApi,
    net: lila.core.config.NetConfig
)(using Executor, Scheduler):

  import ExplorerGameApi.*

  def quote(ref: ExplorerGameRef, by: UserId): Fu[Option[Comment]] =
    fetch(ref, by).map2(_.comment)

  def insert(
      study: Study,
      position: Position,
      ref: ExplorerGameRef,
      by: UserId
  ): Fu[Option[(Chapter, UciPath)]] =
    if position.chapter.isOverweight then
      logger.error(s"Overweight chapter ${study.id}/${position.chapter.id}")
      fuccess(none)
    else
      fetch(ref, by).mapz: source =>
        position.node.so: fromNode =>
          source
            .root()
            .pipe: root =>
              root.setCommentAt(
                comment = source.comment,
                path = UciPath.fromIds(root.mainline.map(_.id))
              )
            .so: gameRoot =>
              val variant = position.chapter.setup.variant
              merge(fromNode, position.path, gameRoot, variant, ref).flatMap { (newNode, path) =>
                position.chapter.addNode(newNode, path).map(_ -> path)
              }

  private def fetch(ref: ExplorerGameRef, by: UserId): Fu[Option[Source]] =
    ref match
      case ExplorerGameRef.Game(id) =>
        explorer(id).map2: game =>
          Source(
            makeComment(gameTitle(game), net.routeUrl(routes.Round.watcher(game.id, Color.White))),
            () => GameToRoot(game, none, withClocks = false)
          )
      case ExplorerGameRef.Broadcast(roundId, chapterId) =>
        studyRepo
          .byIdWithChapter(chapterRepo.coll)(roundId.studyId, chapterId)
          .map(_.filter(_.study.canView(by.some)))
          .flatMapz: sc =>
            Bus
              .ask[Option[RelayInfo], GetRelayInfo](GetRelayInfo(roundId, _))
              .map2: relay =>
                Source(
                  makeComment(
                    broadcastTitle(relay.tourName, sc.chapter.tags),
                    Url(s"${net.baseUrl}${relay.roundPath}/${sc.chapter.id}")
                  ),
                  () => bareMainline(sc.chapter.root)
                )

  private def makeComment(title: String, url: Url) =
    Comment(
      id = Comment.Id.make,
      text = CommentStr(s"$title, $url"),
      by = Comment.Author.Lichess
    )

  private def gameTitle(g: Game): String =
    val tags = g.pgnImport.flatMap(pgni => Parser.tags(pgni.pgn).toOption).getOrElse(Tags.empty)
    gameTitle(g, tags)

  private def gameTitle(g: Game, tags: Tags): String =
    val white = tags(_.White) | namer.playerTextBlocking(g.whitePlayer)(using lightUserApi.sync)
    val black = tags(_.Black) | namer.playerTextBlocking(g.blackPlayer)(using lightUserApi.sync)
    showTitle(white, black, chess.Outcome(g.winnerColor).some, tags(_.Event), tags)

  private def broadcastTitle(tourName: String, tags: Tags): String =
    showTitle(
      tags(_.White) | "?",
      tags(_.Black) | "?",
      tags.outcome,
      tourName.some,
      tags
    )

  private def showTitle(
      white: String,
      black: String,
      outcome: Option[chess.Outcome],
      event: Option[String],
      tags: Tags
  ): String =
    val eventAndYear: Option[String] =
      (event, tags.year.map(_.toString)) match
        case (Some(event), Some(year)) if event.contains(year) => event.some
        case (Some(event), Some(year)) => s"$event, $year".some
        case (eventO, yearO) => eventO.orElse(yearO)
    s"$white - $black, ${chess.Outcome.showResult(outcome)}, ${eventAndYear | "-"}"

private object ExplorerGameApi:

  private case class Source(comment: Comment, root: () => Root)

  // only the moves: no variations, comments, glyphs, evals or clocks
  def bareMainline(root: Root): Root =
    val moves = root.mainline.foldRight(Branches.empty): (node, children) =>
      Branches(
        List(
          Branch(
            ply = node.ply,
            move = node.move,
            fen = node.fen,
            crazyData = node.crazyData,
            children = children
          )
        )
      )
    Root(ply = root.ply, fen = root.fen, crazyData = root.crazyData, children = moves)

  def merge(
      fromNode: Node,
      fromPath: UciPath,
      game: Root,
      variant: Variant,
      ref: ExplorerGameRef
  ): Option[(Branch, UciPath)] =
    @annotation.tailrec
    def dropKnown(parent: Node, path: UciPath, nodes: List[Branch]): (Node, UciPath, List[Branch]) =
      nodes match
        case gameNode :: rest =>
          parent.children.get(gameNode.id) match
            case Some(child) => dropKnown(child, path + gameNode.id, rest)
            case None => (parent, path, nodes)
        case Nil => (parent, path, nodes)
    val (parent, path, newNodes) = dropKnown(fromNode, UciPath.root, gameNodes(fromNode, game))
    replay(parent, newNodes, variant, ref).map(_ -> fromPath.+(path))

  private def replay(
      parent: Node,
      nodes: List[Branch],
      variant: Variant,
      ref: ExplorerGameRef
  ): Option[Branch] =
    val setup = chess.Position.AndFullMoveNumber(variant, parent.fen)
    val sources = nodes.toVector
    val (result, error) = setup.position.foldRight(nodes.map(_.move.uci), parent.ply)(
      none[Branch],
      (step, acc) =>
        val source = sources((step.ply - parent.ply - 1).value)
        inline def branch = makeBranch(source, step.move, step.ply)
        acc.fold(branch)(branch.prependChildUnchecked).some
    )
    error.foreach: err =>
      logger.warn(s"ExplorerGame replay $ref ${err.value}")
    result

  private def gameNodes(fromNode: Node, game: Root): List[Branch] =
    val mainline = game.mainline
    mainline.lastIndexWhere(n => compareFens(n.fen, fromNode.fen, false)) match
      case -1 => if compareFens(game.fen, fromNode.fen, false) then mainline else Nil
      case i => mainline.drop(i + 1)

  private def compareFens(a: Fen.Full, b: Fen.Full, strict: Boolean) =
    if strict then a == b else a.simple == b.simple

  private def makeBranch(source: Branch, move: chess.MoveOrDrop, ply: chess.Ply): Branch =
    source.copy(
      ply = ply,
      move = Uci.WithSan(move.toUci, move.toSanStr),
      fen = Fen.write(move.after, ply.fullMoveNumber),
      crazyData = move.after.crazyData,
      children = Branches.empty
    )
