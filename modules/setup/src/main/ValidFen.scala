package lila.setup

import chess.format.Fen

case class ValidFen(fen: Fen.Full, board: chess.Position):

  def color = board.color

object ValidFen:
  def apply(strict: Boolean)(fen: Fen.Full): Option[ValidFen] =
    for
      parsed <- chess.format.Fen.readWithMoveNumber(fen)
      if parsed.position.playable(strict)
      validated = chess.format.Fen.write(parsed)
    yield ValidFen(validated, parsed.position)

  def normalizeFromPositionCastlingRights(fen: Fen.Full): Fen.Full =
    val parts = fen.value.split(' ', -1)
    if parts.length < 6 then fen
    else
      val rights = parts(2)
      val normalized =
        if rights == "-" then "-"
        else
          rights.filter:
            case 'K' => hasPiece(parts(0), 'K', 'e', 1) && hasPiece(parts(0), 'R', 'h', 1)
            case 'Q' => hasPiece(parts(0), 'K', 'e', 1) && hasPiece(parts(0), 'R', 'a', 1)
            case 'k' => hasPiece(parts(0), 'k', 'e', 8) && hasPiece(parts(0), 'r', 'h', 8)
            case 'q' => hasPiece(parts(0), 'k', 'e', 8) && hasPiece(parts(0), 'r', 'a', 8)
            case _ => false
      val castling = if normalized.isEmpty then "-" else normalized
      Fen.Full(parts.updated(2, castling).mkString(" "))

  private def hasPiece(board: String, piece: Char, file: Char, rank: Int): Boolean =
    val rankIndex = 8 - rank
    val targetFile = file - 'a'
    val rankFen = board.split('/', -1).lift(rankIndex).getOrElse("")
    var currentFile = 0
    rankFen.exists: char =>
      if char.isDigit then
        currentFile += char.asDigit
        false
      else
        val found = char == piece && currentFile == targetFile
        currentFile += 1
        found
