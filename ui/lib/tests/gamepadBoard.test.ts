import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { GamepadBoard, type GamepadBoardHost, stepCursor } from '../src/game/gamepadBoard';

describe('stepCursor', () => {
  test('moves in screen directions for white', () => {
    assert.equal(stepCursor('e2', 'up', 'white'), 'e3');
    assert.equal(stepCursor('e2', 'down', 'white'), 'e1');
    assert.equal(stepCursor('e2', 'left', 'white'), 'd2');
    assert.equal(stepCursor('e2', 'right', 'white'), 'f2');
  });

  test('is mirrored when the board is flipped', () => {
    assert.equal(stepCursor('e7', 'up', 'black'), 'e6');
    assert.equal(stepCursor('e7', 'down', 'black'), 'e8');
    assert.equal(stepCursor('e7', 'left', 'black'), 'f7');
    assert.equal(stepCursor('e7', 'right', 'black'), 'd7');
  });

  test('stops at the edges', () => {
    assert.equal(stepCursor('a1', 'left', 'white'), 'a1');
    assert.equal(stepCursor('a1', 'down', 'white'), 'a1');
    assert.equal(stepCursor('h8', 'right', 'white'), 'h8');
    assert.equal(stepCursor('h8', 'up', 'white'), 'h8');
    assert.equal(stepCursor('h8', 'left', 'black'), 'h8');
  });
});

describe('GamepadBoard', () => {
  const setup = (orientation: Color = 'white') => {
    const calls: string[] = [];
    const state: { selected?: Key; orientation: Color } = { orientation };
    let focused = true;
    let promoting = false;
    let playing = true;
    const host: GamepadBoardHost = {
      chessground: {
        state,
        selectSquare: (key: Key | null) => {
          calls.push(`select ${key}`);
          state.selected = key ?? undefined;
        },
        cancelMove: () => {
          calls.push('cancel');
          state.selected = undefined;
        },
        setShapes: shapes => calls.push(`shapes ${shapes.map(s => s.orig).join(',')}`),
      },
      promotion: {
        isPromoting: () => promoting,
        focusRole: d => calls.push(`focus ${d}`),
        finishFocused: () => {
          calls.push('finish');
          promoting = false;
        },
        cancel: () => {
          calls.push('promotion cancel');
          promoting = false;
        },
      },
      canPlay: () => playing,
      boardFocused: () => focused,
      focusBoard: () => calls.push('focus board'),
      antichess: () => false,
      redraw: () => {},
    };
    return {
      calls,
      state,
      board: new GamepadBoard(host),
      setPromoting: (v: boolean) => (promoting = v),
      setPlaying: (v: boolean) => (playing = v),
      setFocused: (v: boolean) => (focused = v),
    };
  };

  test('ignores everything until south enters the mode', () => {
    const { board, calls } = setup();
    assert.equal(board.handle('left'), false);
    assert.equal(board.handle('back'), false);
    assert.equal(board.isActive(), false);
    assert.deepEqual(calls, []);
    assert.equal(board.handle('confirm'), true);
    assert.equal(board.isActive(), true);
    assert.deepEqual(calls, ['shapes e2']);
  });

  test('only enters when the board has the focus', () => {
    const { board, setFocused } = setup();
    setFocused(false);
    assert.equal(board.handle('confirm'), false, 'south then presses whatever has the focus');
    assert.equal(board.isActive(), false);
    setFocused(true);
    assert.equal(board.handle('confirm'), true);
  });

  test('does not enter outside a running game', () => {
    const { board, setPlaying } = setup();
    setPlaying(false);
    assert.equal(board.handle('confirm'), false);
    assert.equal(board.isActive(), false);
  });

  test('starts on the player side, e7 for black', () => {
    const { board, calls } = setup('black');
    board.handle('confirm');
    assert.deepEqual(calls, ['shapes e7']);
  });

  test('plays a move: pick up, move the cursor, put down', () => {
    const { board, calls } = setup();
    board.handle('confirm');
    calls.length = 0;
    board.handle('confirm'); // pick up e2
    board.handle('up');
    board.handle('up'); // e4
    board.handle('confirm'); // put down
    assert.deepEqual(calls, ['select e2', 'shapes e2', 'shapes e3', 'shapes e4', 'select e4', 'shapes e4']);
  });

  test('confirming on the picked up square puts it back', () => {
    const { board, calls, state } = setup();
    board.handle('confirm');
    board.handle('confirm');
    assert.equal(state.selected, 'e2');
    calls.length = 0;
    board.handle('confirm');
    assert.equal(calls[0], 'cancel');
  });

  test('east puts a piece back first, then leaves the mode', () => {
    const { board, state, calls } = setup();
    board.handle('confirm');
    board.handle('confirm');
    assert.equal(board.handle('back'), true);
    assert.equal(state.selected, undefined);
    assert.equal(board.isActive(), true);
    calls.length = 0;
    assert.equal(board.handle('back'), true);
    assert.equal(board.isActive(), false);
    assert.deepEqual(calls.slice(-2), ['shapes ', 'focus board']);
    assert.equal(board.handle('left'), false, 'navigation is back to the page');
  });

  test('actions it does not use go to the page', () => {
    const { board } = setup();
    board.handle('confirm');
    assert.equal(board.handle('flip'), false);
    assert.equal(board.handle('next'), false);
  });

  test('promotion: d-pad chooses, south confirms, east cancels', () => {
    const { board, calls, setPromoting } = setup();
    board.handle('confirm');
    setPromoting(true);
    calls.length = 0;
    board.handle('down');
    board.handle('left');
    board.handle('confirm');
    assert.deepEqual(
      calls.filter(c => !c.startsWith('shapes')),
      ['focus 1', 'focus -1', 'finish'],
    );
    setPromoting(true);
    calls.length = 0;
    board.handle('back');
    assert.deepEqual(
      calls.filter(c => !c.startsWith('shapes')),
      ['promotion cancel'],
    );
    assert.equal(board.isActive(), true);
  });

  test('leaves the mode when the game is over', () => {
    const { board, setPlaying } = setup();
    board.handle('confirm');
    setPlaying(false);
    assert.equal(board.handle('left'), false);
    assert.equal(board.isActive(), false);
  });
});
