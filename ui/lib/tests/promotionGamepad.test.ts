import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// the lib modules promotion.ts imports open a database when loaded; give them one that never answers
(globalThis as any).window.indexedDB = { open: () => ({}) };
const { PromotionCtrl } = await import('../src/game/promotion');

describe('promotion choice with a game controller', () => {
  const setup = () => {
    const pieces = new Map<string, { role: string; color: string }>([
      ['a8', { role: 'pawn', color: 'white' }],
    ]);
    // as in a real move: the pawn is already on the last rank when the choice opens
    const g = { state: { pieces, turnColor: 'black' }, setPieces: () => {} } as unknown as CgApi;
    let redraws = 0;
    const submitted: string[] = [];
    const ctrl = new PromotionCtrl(
      f => f(g),
      () => {},
      () => redraws++,
    );
    const open = () =>
      ctrl.start('a7', 'a8', { submit: (_o, _d, role) => submitted.push(role) }, undefined, false);
    return { ctrl, open, submitted, redraws: () => redraws };
  };

  test('opens on a pawn reaching the last rank, and not before', () => {
    const { ctrl, open } = setup();
    assert.equal(ctrl.isPromoting(), false);
    assert.equal(open(), true);
    assert.equal(ctrl.isPromoting(), true);
  });

  test('first press lands on the queen, then cycles and wraps', () => {
    const { ctrl, open, submitted } = setup();
    open();
    ctrl.focusRole(1); // queen
    ctrl.focusRole(1); // knight
    ctrl.focusRole(1); // rook
    ctrl.focusRole(1); // bishop
    ctrl.focusRole(1); // wraps to queen
    ctrl.focusRole(-1); // back around to bishop
    ctrl.finishFocused();
    assert.deepEqual(submitted, ['bishop']);
    assert.equal(ctrl.isPromoting(), false);
  });

  test('confirming without moving the choice promotes to a queen', () => {
    const { ctrl, open, submitted } = setup();
    open();
    ctrl.finishFocused();
    assert.deepEqual(submitted, ['queen']);
  });

  test('antichess adds the king to the choices', () => {
    const { ctrl, open, submitted } = setup();
    open();
    ctrl.focusRole(1, true);
    ctrl.focusRole(-1, true); // wraps to the last choice
    ctrl.finishFocused(true);
    assert.deepEqual(submitted, ['king']);
  });

  test('a new promotion starts from the queen again', () => {
    const { ctrl, open, submitted } = setup();
    open();
    ctrl.focusRole(1);
    ctrl.focusRole(1);
    ctrl.dismiss();
    open();
    ctrl.finishFocused();
    assert.deepEqual(submitted, ['queen']);
  });

  test('focusing does nothing when no promotion is open', () => {
    const { ctrl, redraws } = setup();
    ctrl.focusRole(1);
    assert.equal(redraws(), 0);
  });
});
