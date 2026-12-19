// no side effects allowed due to re-export by index.ts

import { type Chess, type NormalMove, parseUci, makeUci, opposite, kingCastlesTo } from 'chessops';
import { normalizeMove } from 'chessops/chess';
import { parseFen } from 'chessops/fen';

import { shuffle } from '@/algo';

export const fixCrazySan = (san: San): San => (san.startsWith('P') ? san.slice(1) : san);

export const destsToUcis = (destMap: Dests): Uci[] =>
  Array.from(destMap).flatMap(([orig, dests]) => dests.map(dest => orig + dest));

export const fenColor = (fen: string): Color => (fen.includes(' w') ? 'white' : 'black');

// Extended Position Description
export const fenToEpd = (fen: FEN): string => fen.split(' ').slice(0, 4).join(' ');

export const plyToTurn = (ply: number): number => Math.floor((ply - 1) / 2) + 1;

export const plyColor = (ply: number): Color => (ply % 2 === 0 ? 'white' : 'black');

export const capitalize = (color: Color): Capitalize<Color> => (color === 'white' ? 'White' : 'Black');

export const plyOpponentColor = (ply: number): Color => opposite(plyColor(ply));

export const pieceCount = (fen: FEN): number => fen.split(/\s/)[0].split(/[nbrqkp]/i).length - 1;

export function fen960(): string {
  const [dark, light] = [2 * Math.floor(Math.random() * 4), 1 + 2 * Math.floor(Math.random() * 4)];
  const files = shuffle([0, 1, 2, 3, 4, 5, 6, 7].filter(f => f !== dark && f !== light));
  const [leftRook, king, rightRook] = files.slice(0, 3).sort();
  const [queen, knight1, knight2] = files.slice(3);
  const board = Array(8);
  board[dark] = board[light] = 'b';
  board[leftRook] = board[rightRook] = 'r';
  board[king] = 'k';
  board[queen] = 'q';
  board[knight1] = board[knight2] = 'n';
  return `${board.join('')}/pppppppp/8/8/8/8/PPPPPPPP/${board.join('').toUpperCase()}`;
}

export function normalMove(chess: Chess, uci: Uci): { uci: Uci; move: NormalMove } | undefined {
  const bareMove = parseUci(uci);
  const move =
    bareMove && 'from' in bareMove ? { ...bareMove, ...normalizeMove(chess, bareMove) } : undefined;
  return move && chess.isLegal(move) ? { uci: makeUci(move), move } : undefined;
}

export function isUci(maybeUci: string): maybeUci is Uci {
  return !!parseUci(maybeUci);
}

export function validUci(maybeUci: string): Uci | undefined {
  return isUci(maybeUci) ? maybeUci : undefined;
}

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
