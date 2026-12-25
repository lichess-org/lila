// Game controller support, using the standard Gamepad API (https://w3c.github.io/gamepad/).
// Only controllers with the "standard" mapping (Xbox, PlayStation, Switch Pro, Steam Deck...) are used.
//
// Usage: `const stop = bindGamepad(action => ...)`; call `stop()` to unbind.

import { isTextEntry } from './gamepadFocus';

export type GamepadAction =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'confirm'
  | 'back'
  | 'next'
  | 'flip'
  | 'toggle'
  | 'prevBranch'
  | 'nextBranch';

// indices of the standard mapping: https://w3c.github.io/gamepad/#remapping
// "south" is A on Xbox, cross on PlayStation, and so on.
const buttonActions: Readonly<Record<number, GamepadAction>> = {
  0: 'confirm', // south
  1: 'back', // east
  2: 'toggle', // west
  3: 'flip', // north
  4: 'prevBranch', // left shoulder
  5: 'nextBranch', // right shoulder
  9: 'next', // start / menu
  12: 'up',
  13: 'down',
  14: 'left',
  15: 'right',
};

// like a held keyboard key: wait, then repeat
const repeatable: ReadonlySet<GamepadAction> = new Set([
  'left',
  'right',
  'up',
  'down',
  'prevBranch',
  'nextBranch',
]);
const repeatDelay = 400;
const repeatInterval = 100;
const stickThreshold = 0.6; // of the full axis range, so drift and light touches are ignored

type PadState = Pick<Gamepad, 'buttons' | 'axes' | 'mapping' | 'connected'>;

/** The actions a controller is currently asking for. The left stick acts as the d-pad. */
export function pressedActions(pad: PadState): Set<GamepadAction> {
  const actions = new Set<GamepadAction>();
  if (!pad.connected || pad.mapping !== 'standard') return actions;
  for (const [index, action] of Object.entries(buttonActions))
    if (pad.buttons[Number(index)]?.pressed) actions.add(action);
  const [x = 0, y = 0] = pad.axes;
  if (x <= -stickThreshold) actions.add('left');
  else if (x >= stickThreshold) actions.add('right');
  if (y <= -stickThreshold) actions.add('up');
  else if (y >= stickThreshold) actions.add('down');
  return actions;
}

/**
 * Turns successive controller snapshots into actions: one on press, then repeats while held.
 * Time is passed in, so this is easy to test.
 */
export class GamepadRepeater {
  private readonly since = new Map<GamepadAction, number>(); // action -> time of the last fire
  private readonly repeating = new Set<GamepadAction>();

  constructor(private readonly onAction: (action: GamepadAction) => void) {}

  update(pressed: ReadonlySet<GamepadAction>, now: number): void {
    for (const action of this.since.keys())
      if (!pressed.has(action)) {
        this.since.delete(action);
        this.repeating.delete(action);
      }
    // opposite directions cancel out rather than racing each other
    const active = (a: GamepadAction, b: GamepadAction) => pressed.has(a) && !pressed.has(b);
    for (const action of pressed) {
      if (
        (action === 'left' && !active('left', 'right')) ||
        (action === 'right' && !active('right', 'left')) ||
        (action === 'up' && !active('up', 'down')) ||
        (action === 'down' && !active('down', 'up'))
      )
        continue;
      const last = this.since.get(action);
      if (last === undefined) {
        this.since.set(action, now);
        this.onAction(action);
      } else if (repeatable.has(action)) {
        const wait = this.repeating.has(action) ? repeatInterval : repeatDelay;
        if (now - last >= wait) {
          this.since.set(action, now);
          this.repeating.add(action);
          this.onAction(action);
        }
      }
    }
  }

  reset(): void {
    this.since.clear();
    this.repeating.clear();
  }
}

/**
 * Starts listening for controllers. Polling only runs while a controller is connected,
 * the page is visible, and the user is not typing (B leaves a text field). Returns a function that stops it.
 */
export function bindGamepad(onAction: (action: GamepadAction) => void): () => void {
  if (!('getGamepads' in navigator)) return () => {};
  const repeater = new GamepadRepeater(onAction);
  let raf = 0;

  const pressedOnAnyPad = (): Set<GamepadAction> => {
    const all = new Set<GamepadAction>();
    for (const pad of navigator.getGamepads?.() ?? [])
      if (pad) for (const action of pressedActions(pad)) all.add(action);
    return all;
  };

  let backWasDown = false;
  const frame = (now: number) => {
    raf = 0;
    if (document.hidden) repeater.reset();
    else if (isTextEntry(document.activeElement)) {
      // typing: stay out of the way, except that east (B / circle) leaves the field
      repeater.reset();
      const backDown = pressedOnAnyPad().has('back');
      if (backDown && !backWasDown) (document.activeElement as HTMLElement).blur();
      backWasDown = backDown;
    } else repeater.update(pressedOnAnyPad(), now);
    if (navigator.getGamepads?.().some(Boolean)) raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const onDisconnect = () => {
    if (!navigator.getGamepads?.().some(Boolean)) {
      cancelAnimationFrame(raf);
      raf = 0;
      repeater.reset();
    }
  };

  window.addEventListener('gamepadconnected', start);
  window.addEventListener('gamepaddisconnected', onDisconnect);
  if (navigator.getGamepads?.().some(Boolean)) start(); // already connected before the page loaded
  return () => {
    window.removeEventListener('gamepadconnected', start);
    window.removeEventListener('gamepaddisconnected', onDisconnect);
    cancelAnimationFrame(raf);
    raf = 0;
    repeater.reset();
  };
}
