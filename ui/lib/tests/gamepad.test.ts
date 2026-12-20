import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { type GamepadAction, GamepadRepeater, pressedActions } from '../src/gamepad';

const pad = (
  pressed: number[] = [],
  axes: number[] = [0, 0, 0, 0],
  mapping: GamepadMappingType = 'standard',
) => ({
  connected: true,
  mapping,
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 })),
});

describe('pressedActions', () => {
  test('maps the standard buttons', () => {
    assert.deepEqual([...pressedActions(pad([14]))], ['left']);
    assert.deepEqual([...pressedActions(pad([15]))], ['right']);
    assert.deepEqual([...pressedActions(pad([12]))], ['up']);
    assert.deepEqual([...pressedActions(pad([13]))], ['down']);
    assert.deepEqual([...pressedActions(pad([0]))], ['confirm']);
    assert.deepEqual([...pressedActions(pad([3]))], ['flip']);
    assert.deepEqual([...pressedActions(pad([9]))], ['next']);
    assert.equal(pressedActions(pad([1])).size, 0, 'east is left alone');
    assert.deepEqual([...pressedActions(pad([4, 5]))].sort(), ['nextBranch', 'prevBranch']);
  });

  test('left stick acts as the d-pad, beyond the threshold only', () => {
    assert.deepEqual([...pressedActions(pad([], [-0.9, 0]))], ['left']);
    assert.deepEqual([...pressedActions(pad([], [0.9, 0]))], ['right']);
    assert.deepEqual([...pressedActions(pad([], [0, -0.9]))], ['up']);
    assert.deepEqual([...pressedActions(pad([], [0, 0.9]))], ['down']);
    assert.equal(pressedActions(pad([], [0.3, -0.4])).size, 0, 'drift is ignored');
  });

  test('ignores controllers without the standard mapping, and disconnected ones', () => {
    assert.equal(pressedActions(pad([14], [0, 0], '')).size, 0);
    assert.equal(pressedActions({ ...pad([14]), connected: false }).size, 0);
  });
});

describe('GamepadRepeater', () => {
  const setup = () => {
    const fired: GamepadAction[] = [];
    return { fired, repeater: new GamepadRepeater(a => fired.push(a)) };
  };
  const held = (...a: GamepadAction[]) => new Set(a);

  test('fires once on press, waits, then repeats while held', () => {
    const { fired, repeater } = setup();
    repeater.update(held('right'), 0);
    repeater.update(held('right'), 100);
    repeater.update(held('right'), 399);
    assert.equal(fired.length, 1);
    repeater.update(held('right'), 400);
    assert.equal(fired.length, 2);
    repeater.update(held('right'), 450);
    assert.equal(fired.length, 2);
    repeater.update(held('right'), 500);
    repeater.update(held('right'), 600);
    assert.equal(fired.length, 4);
  });

  test('releasing and pressing again fires again', () => {
    const { fired, repeater } = setup();
    repeater.update(held('left'), 0);
    repeater.update(held(), 16);
    repeater.update(held('left'), 32);
    assert.deepEqual(fired, ['left', 'left']);
  });

  test('buttons that are not repeatable fire once per press', () => {
    const { fired, repeater } = setup();
    for (let t = 0; t < 2000; t += 16) repeater.update(held('confirm'), t);
    assert.deepEqual(fired, ['confirm']);
  });

  test('opposite directions cancel out', () => {
    const { fired, repeater } = setup();
    repeater.update(held('left', 'right'), 0);
    repeater.update(held('up', 'down'), 16);
    assert.deepEqual(fired, []);
    repeater.update(held('left'), 32);
    assert.deepEqual(fired, ['left']);
  });

  test('reset forgets what was held', () => {
    const { fired, repeater } = setup();
    repeater.update(held('down'), 0);
    repeater.reset();
    repeater.update(held('down'), 16);
    assert.deepEqual(fired, ['down', 'down']);
  });
});
