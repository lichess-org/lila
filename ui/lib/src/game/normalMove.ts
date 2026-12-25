import { type Chess, normalizeMove } from 'chessops/chess';
import type { NormalMove } from 'chessops/types';
import { parseUci, makeUci } from 'chessops/util';

export function normalMove(chess: Chess, uci: Uci): { uci: Uci; move: NormalMove } | undefined {
  const bareMove = parseUci(uci);
  const move =
    bareMove && 'from' in bareMove ? { ...bareMove, ...normalizeMove(chess, bareMove) } : undefined;
  return move && chess.isLegal(move) ? { uci: makeUci(move), move } : undefined;
}
