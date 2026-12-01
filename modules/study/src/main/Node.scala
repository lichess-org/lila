package lila.study

object Node:

  import lila.tree.Node as TreeNode

  val MAX_PLIES = lila.tree.Analysis.MAX_PLIES

  object BsonFields:
    val ply = "p"
    val uci = "u"
    val san = "s"
    val fen = "f"
    val check = "c"
    val shapes = "h"
    val comments = "co"
    val startingComments = "sc"
    val gamebook = "ga"
    val glyphs = "g"
    val score = "e"
    val clock = "l"
    val crazy = "z"
    val forceVariation = "fv"
    val comp = "cp"

  object Comments:
    def hasComp(comments: TreeNode.Comments): Boolean = comments.value.exists(_.comp)
    def hasNonComp(comments: TreeNode.Comments): Boolean = comments.value.exists(!_.comp)
    def withoutComp(comments: TreeNode.Comments): TreeNode.Comments =
      TreeNode.Comments(comments.value.filterNot(_.comp))

  object Glyphs:
    def withoutComp(glyphs: TreeNode.Glyphs): TreeNode.Glyphs =
      TreeNode.Glyphs(glyphs.value.filterNot(_.comp))
    def hasNonComp(glyphs: TreeNode.Glyphs): Boolean = glyphs.value.exists(!_.comp)

  object extensions:

    import lila.tree.Branches
    import chess.format.UciPath

    extension (nodes: Branches)

      def hasNonComp: Boolean =
        nodes.toList.exists: node =>
          !node.comp ||
            Comments.hasNonComp(node.comments) ||
            Comments.hasNonComp(node.startingComments) ||
            Glyphs.hasNonComp(node.glyphs) ||
            node.children.hasNonComp

      def deleteNodeAt(path: UciPath): Option[Branches] =
        path.split.flatMap:
          case (head, p) if p.isEmpty && nodes.hasNode(head) => nodes.map(_.filter(_.id != head)).some
          case (_, p) if p.isEmpty => none
          case (head, tail) => nodes.updateChildren(head, _.deleteNodeAt(tail))

      def deleteNodeAtAndPruneComp(path: UciPath): Option[Branches] =
        path.split.flatMap:
          case (head, p) if p.isEmpty && nodes.hasNode(head) => nodes.map(_.filter(_.id != head)).some
          case (_, p) if p.isEmpty => none
          case (head, tail) =>
            for
              node <- nodes.get(head)
              children <- node.children.deleteNodeAtAndPruneComp(tail)
              updated = node.copy(children = children)
            yield
              if updated.comp && !updated.children.hasNonComp then nodes.map(_.filter(_.id != head))
              else nodes.map(_.map(n => if n.id == head then updated else n))
