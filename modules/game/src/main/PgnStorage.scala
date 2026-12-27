package lila.game

import chess.*
import chess.format.Uci
import chess.format.pgn.SanStr

import lila.db.ByteArray

private object PgnStorage:

  import lila.mon.Chronometer.syncMon as monitor

  object OldBin:

    def encode(sans: Vector[SanStr]) =
      ByteArray:
        monitor(lila.mon.game.pgn.encode("old")):
          format.pgn.Binary.writeMoves(sans).get

    def decode(bytes: ByteArray, plies: Ply): Vector[SanStr] =
      monitor(lila.mon.game.pgn.decode("old")):
        format.pgn.Binary.readMoves(bytes.value.toList, plies.value).get.toVector

  object Huffman:

    import org.lichess.compression.game.{ Encoder, Board as JavaBoard }

    def encode(sans: Vector[SanStr]) =
      ByteArray:
        monitor(lila.mon.game.pgn.encode("huffman")):
          Encoder.encode(SanStr.raw(sans.toArray)).valueOr(e => sys.error(e.message))

    def decode(bytes: ByteArray, plies: Ply, id: GameId): Decoded =
      monitor(lila.mon.game.pgn.decode("huffman")):
        val decoded = Encoder
          .decode(bytes.value, plies.value)
          .valueOr: e =>
            val message = s"Can't decode game $id PGN: ${e.message}"
            logger.error(message)
            sys.error(message)
        Decoded(
          sans = SanStr.from(decoded.pgnMoves.toVector),
          board = chessBoard(decoded.board),
          positionHashes = PositionHash(decoded.positionHashes),
          unmovedRooks = UnmovedRooks(decoded.board.castlingRights.value),
          lastMove = decoded.lastUci.flatMap(Uci.apply),
          castles = Castles(decoded.board.castlingRights.value),
          halfMoveClock = HalfMoveClock(decoded.halfMoveClock)
        )

    private def chessBoard(b: JavaBoard): Board =
      Board(
        occupied = Bitboard(b.occupied.value),
        white = Bitboard(b.white.value),
        black = Bitboard(b.black.value),
        pawns = Bitboard(b.pawns.value),
        knights = Bitboard(b.knights.value),
        bishops = Bitboard(b.bishops.value),
        rooks = Bitboard(b.rooks.value),
        queens = Bitboard(b.queens.value),
        kings = Bitboard(b.kings.value)
      )

  case class Decoded(
      sans: Vector[SanStr],
      board: Board,
      positionHashes: PositionHash, // irrelevant after game ends
      unmovedRooks: UnmovedRooks, // irrelevant after game ends
      lastMove: Option[Uci],
      castles: Castles, // irrelevant after game ends
      halfMoveClock: HalfMoveClock // irrelevant after game ends
  )
