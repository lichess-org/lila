package lila.setup

import chess.format.Fen

class ValidFenTest extends munit.FunSuite:

  test("remove Chess960 castling rights from standard from-position FEN"):
    val fen = Fen.Full("r5k1/1pp1qb1p/1p1r1p2/2n1pPp1/4P3/P2P1NP1/1PR1Q1BP/1R4K1 b q - 0 1")
    assertEquals(
      ValidFen.normalizeFromPositionCastlingRights(fen),
      Fen.Full("r5k1/1pp1qb1p/1p1r1p2/2n1pPp1/4P3/P2P1NP1/1PR1Q1BP/1R4K1 b - - 0 1")
    )

  test("keep standard castling rights on standard king and rook squares"):
    val fen = Fen.Full("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1")
    assertEquals(
      ValidFen.normalizeFromPositionCastlingRights(fen),
      fen
    )
