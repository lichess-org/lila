import { parseFen } from 'chessops/fen';
import { setupPosition } from 'chessops/variant';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { positionMarkers } from '../src/positionMarkers';

function markers(fen: string, rules: 'chess' | 'antichess' = 'chess'): string[] {
  const pos = setupPosition(rules, parseFen(fen).unwrap()).unwrap();
  return positionMarkers(pos).map(shape => shape.orig);
}

test('castling rights are shown even when pieces block castling', () => {
  assert.deepEqual(markers('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), [
    'c1',
    'g1',
    'c8',
    'g8',
  ]);
  assert.deepEqual(markers('r3k2r/8/8/8/8/8/8/R3K2R w Kq - 0 1'), ['g1', 'c8']);
  assert.deepEqual(markers('r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1'), []);
});

test('Chess960 castling rights map to the king destinations', () => {
  assert.deepEqual(markers('r1k2r2/8/8/8/8/8/8/R1K2R2 w FAfa - 0 1'), ['c1', 'g1', 'c8', 'g8']);
});

test('en passant is marked only when the capture is legal', () => {
  assert.deepEqual(markers('4k3/8/8/8/3pP3/8/8/4K3 b - e3 0 1'), ['e3']);
  assert.deepEqual(markers('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2'), ['d6']);
  assert.deepEqual(markers('4k3/8/8/8/4P3/8/8/4K3 b - e3 0 1'), []);
  assert.deepEqual(markers('3k4/8/8/8/3pP3/8/8/K2R4 b - e3 0 1'), []);
});

test('variants without castling rights do not show castling markers', () => {
  assert.deepEqual(markers('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'antichess'), []);
});
