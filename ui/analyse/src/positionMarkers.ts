import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import { makeSquare, parseSquare } from 'chessops/util';

export function positionMarkers(pos: Position): DrawShape[] {
  const squares: Key[] = [];
  if (pos.castles.rook.white.a !== undefined) squares.push('c1');
  if (pos.castles.rook.white.h !== undefined) squares.push('g1');
  if (pos.castles.rook.black.a !== undefined) squares.push('c8');
  if (pos.castles.rook.black.h !== undefined) squares.push('g8');
  const epSquare = pos.toSetup().epSquare;
  if (epSquare !== undefined) squares.push(makeSquare(epSquare));

  return squares.map(orig => {
    const dark = SquareSet.darkSquares().has(parseSquare(orig)!);
    const fill = dark ? '#f0d9b5' : '#705038';
    const stroke = dark ? '#705038' : '#f0d9b5';
    return {
      orig,
      below: true,
      customSvg: {
        html: `<circle cx="13" cy="13" r="5" fill="${fill}" stroke="${stroke}" stroke-width="1" opacity=".85"/>`,
      },
    };
  });
}
