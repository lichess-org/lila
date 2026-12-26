import assert from 'node:assert/strict';
import { test } from 'node:test';

import { kingCastleUci } from '../src/game/kingCastleUci';

const castles = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';

test('castling as a king move', () => {
  assert.equal(kingCastleUci(castles, 'e1h1'), 'e1g1');
  assert.equal(kingCastleUci(castles, 'e1a1'), 'e1c1');
  assert.equal(kingCastleUci(castles, 'e8h8'), 'e8g8');
  assert.equal(kingCastleUci(castles, 'e8a8'), 'e8c8');
});

test('other moves are left alone', () => {
  assert.equal(kingCastleUci(castles, 'e1f1'), 'e1f1');
  assert.equal(kingCastleUci(castles, 'a1d1'), 'a1d1');
  // a rook going from e1 to h1
  assert.equal(kingCastleUci('4k3/8/8/8/8/8/8/K3R3 w - - 0 1', 'e1h1'), 'e1h1');
  // a king taking an enemy rook
  assert.equal(kingCastleUci('4k3/8/8/8/8/8/8/3rK3 w - - 0 1', 'e1d1'), 'e1d1');
  assert.equal(kingCastleUci(castles, 'Q@e4'), 'Q@e4');
});

test('chess960 castling with the king off the e file is left alone', () => {
  assert.equal(kingCastleUci('1r3k1r/8/8/8/8/8/8/1R3K1R w KQkq - 0 1', 'f1h1'), 'f1h1');
});
