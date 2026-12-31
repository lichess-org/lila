import { parseFen } from 'chessops/fen';
import { parseUci, makeUci, kingCastlesTo } from 'chessops/util';

// e1h1 -> e1g1
// e1a1 -> e1c1
// e8h8 -> e8g8
// e8a8 -> e8c8
export function kingCastleUci(fen: FEN, uci: Uci): Uci {
  if (uci !== 'e1h1' && uci !== 'e1a1' && uci !== 'e8h8' && uci !== 'e8a8') return uci;
  const move = parseUci(uci);
  const setup = parseFen(fen);
  if (!move || !('from' in move) || 'error' in setup) return uci;
  const { board } = setup.value;
  const king = board.get(move.from);
  const rook = board.get(move.to);
  if (king?.role !== 'king' || rook?.role !== 'rook' || rook.color !== king.color) return uci;
  return makeUci({ from: move.from, to: kingCastlesTo(king.color, move.to > move.from ? 'h' : 'a') });
}
