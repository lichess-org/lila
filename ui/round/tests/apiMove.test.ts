import { Chessground as makeChessground } from '@lichess-org/chessground';
import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';

const reloads: string[] = [];

mock.module(new URL('../../lib/src/socket.ts', import.meta.url).href, {
  namedExports: {
    eventuallySetupDefaultConnection() {},
    wsConnect: () => ({ send() {} }),
    wsDestroy() {},
    wsSend() {},
    wsSign() {},
    wsVersion: () => false,
    wsPingInterval: () => 0,
    wsAverageLag: 0,
  },
});

mock.module(new URL('../src/socket.ts', import.meta.url).href, {
  namedExports: {
    make: (_send: unknown, ctrl: { data: { game: { id: string } } }) => ({
      send() {},
      handlers: {},
      moreTime() {},
      outoftime() {},
      berserk() {},
      sendLoading() {},
      receive() {
        return true;
      },
      reload() {
        reloads.push(ctrl.data.game.id);
      },
    }),
  },
});
mock.module('voice', {
  namedExports: { makeVoiceMove: () => undefined, renderVoiceBar: () => undefined },
});
mock.module('keyboard-move', {
  namedExports: { ctrl: () => undefined, render: () => undefined },
});

const { default: RoundController } = await import('../src/ctrl');
const { makeConfig } = await import('../src/ground');

const beforeFen = '2rk4/6Pp/p3r1n1/1q6/1b1P4/4B3/BP4PP/R4RK1';
const afterFen = '2rk2Q1/7p/p3r1n1/1q6/1b1P4/4B3/BP4PP/R4RK1';

const globalAny = globalThis as any;
const chainable = () => {
  const el: any = {};
  for (const method of [
    'toggleClass',
    'text',
    'find',
    'each',
    'on',
    'prop',
    'hasClass',
    'addClass',
    'removeClass',
    'attr',
    'css',
    'html',
    'append',
    'appendTo',
    'remove',
  ])
    el[method] = method === 'hasClass' ? () => false : () => el;
  return el;
};
globalAny.$ = chainable;
globalAny.location = window.location;
Object.assign(globalAny.site, {
  sound: { move() {}, play() {}, saySan() {}, isSpeech: () => false },
  mousetrap: {
    bind() {
      return this;
    },
  },
  asset: { loadEsm: async () => ({}), loadPieces: Promise.resolve() },
  quietMode: false,
  blindMode: false,
  unload: { expected: false },
  powertip: {},
});
document.hasFocus = () => true;

function makeData(ply: number, steps: unknown[]) {
  return {
    game: {
      id: 'abcdefgh',
      status: { id: 20, name: 'started' },
      player: 'white',
      turns: ply,
      fen: beforeFen,
      source: 'lobby',
      speed: 'rapid',
      variant: { key: 'standard', name: 'Standard', short: 'Standard' },
      rated: false,
      perf: 'rapid',
    },
    player: { id: 'p1', name: 'Black', color: 'black', onGame: true, isGone: false, version: 10 },
    opponent: { id: 'p2', name: 'White', color: 'white', onGame: true, isGone: false, version: 10 },
    takebackable: false,
    moretimeable: false,
    pref: {
      animationDuration: 0,
      autoQueen: 1,
      blindfold: false,
      clockBar: false,
      clockSound: false,
      clockTenths: 0,
      confirmResign: false,
      coords: 0,
      destination: true,
      enablePremove: true,
      highlight: true,
      is3d: false,
      keyboardMove: false,
      voiceMove: false,
      moveEvent: 2,
      ratings: true,
      replay: 0,
      rookCastle: false,
      showCaptured: false,
      submitMove: false,
      resizeHandle: 0,
    },
    steps,
  };
}

function makeCtrl(ply: number, steps: unknown[]) {
  reloads.length = 0;
  const ctrl = new RoundController(
    { data: makeData(ply, steps), noab: true, socketSend: () => {} } as any,
    () => {},
  );
  const el = document.createElement('div');
  document.body.appendChild(el);
  const cg = makeChessground(el, makeConfig(ctrl));
  ctrl.setChessground(cg);
  return { ctrl, cg };
}

const promotionEvent = {
  dests: { e6: 'e8a6d6', b5: 'e8', d8: 'c7', c8: 'c7' },
  ply: 53,
  fen: afterFen,
  san: 'g8=Q+',
  uci: 'g7g8q',
  check: true,
  promotion: { key: 'g8', pieceClass: 'queen' },
} as any;

describe('round apiMove', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  test('opponent promotion updates turn, check and legal moves', () => {
    const { ctrl, cg } = makeCtrl(52, [{ ply: 52, fen: beforeFen, san: 'Rxe6', uci: 'e8e6', check: false }]);
    ctrl.apiMove(promotionEvent);

    assert.equal(cg.state.turnColor, 'black');
    assert.equal(cg.state.check, 'd8');
    assert.equal(cg.state.movable.color, 'black');
    assert.ok(cg.state.movable.dests?.get('e6')?.includes('e8'));
    assert.equal(reloads.length, 0);
  });

  test('move event with an out-of-sequence ply reloads instead of desyncing', () => {
    // Simulates a lost move event: local history stops at ply 51 while the
    // server sends White's promotion at ply 53.
    const { ctrl, cg } = makeCtrl(51, [{ ply: 51, fen: beforeFen, san: 'fxg7', uci: 'f6g7', check: false }]);
    const fenBefore = cg.getFen();
    ctrl.apiMove(promotionEvent);

    assert.deepEqual(reloads, ['abcdefgh']);
    // The stale event must not have been applied to the local state.
    assert.equal(ctrl.lastPly(), 51);
    assert.equal(ctrl.data.steps.length, 1);
    assert.equal(ctrl.data.game.turns, 51);
    assert.equal(cg.getFen(), fenBefore);
    assert.equal(cg.state.turnColor, 'black');
    assert.ok(!cg.state.check);
  });
});
