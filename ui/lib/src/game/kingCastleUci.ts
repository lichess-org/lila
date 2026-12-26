import { parseFen } from 'chessops/fen';
import { parseUci, makeUci, kingCastlesTo } from 'chessops/util';

// castling is encoded as the king taking its own rook.
// returns the same move as the king going two squares, like chessground when rookCastle is off.
export function kingCastleUci(fen: FEN, uci: Uci): Uci {
  if (!uci.startsWith('e')) return uci;
  const move = parseUci(uci);
  const setup = parseFen(fen);
  if (!move || !('from' in move) || 'error' in setup) return uci;
  const { board } = setup.value;
  const king = board.get(move.from);
  const rook = board.get(move.to);
  if (king?.role !== 'king' || rook?.role !== 'rook' || rook.color !== king.color) return uci;
  return makeUci({ from: move.from, to: kingCastlesTo(king.color, move.to > move.from ? 'h' : 'a') });
}
