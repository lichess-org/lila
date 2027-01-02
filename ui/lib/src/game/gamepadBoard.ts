import type { GamepadAction } from '../gamepad';

const files = 'abcdefgh';

/** One square in a screen direction. Stays put at the edge of the board. */
export function stepCursor(key: Key, dir: 'left' | 'right' | 'up' | 'down', orientation: Color): Key {
  const sign = orientation === 'white' ? 1 : -1;
  let file = files.indexOf(key[0]);
  let rank = Number(key[1]) - 1;
  if (dir === 'left') file -= sign;
  else if (dir === 'right') file += sign;
  else if (dir === 'up') rank += sign;
  else rank -= sign;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return key;
  return `${files[file]}${rank + 1}` as Key;
}

/** What the board mode needs from a game. Kept small so any board (game, puzzle) can provide it. */
export interface GamepadBoardHost {
  chessground: Pick<CgApi, 'selectSquare' | 'cancelMove' | 'setShapes'> & {
    state: { selected?: Key; orientation: Color };
  };
  promotion: {
    isPromoting(): boolean;
    focusRole(delta: number, antichess?: boolean): void;
    finishFocused(antichess?: boolean): void;
    cancel(): void;
  };
  canPlay(): boolean; // the player is in a running game
  boardFocused(): boolean; // the board is where the Tab-style focus is
  focusBoard(): void;
  antichess(): boolean;
  redraw(): void;
}

/**
 * Playing with a game controller. South (A / cross) on the focused board enters the board mode, where the d-pad and
 * left stick move a highlighted square and south picks a piece up and puts it down. East (B / circle)
 * puts a piece back, or leaves the mode when nothing is picked up. While choosing a promotion piece
 * the d-pad cycles the choices, south confirms and east cancels.
 */
export class GamepadBoard {
  private active = false;
  private cursor?: Key;

  constructor(private readonly host: GamepadBoardHost) {}

  isActive = (): boolean => this.active;

  /** Returns true when the action was used here, false to let the page handle it. */
  handle = (action: GamepadAction): boolean => {
    const { chessground: cg, promotion } = this.host;
    if (this.active && !this.host.canPlay()) this.leave();
    if (!this.active) {
      if (action !== 'confirm' || !this.host.boardFocused() || !this.host.canPlay()) return false;
      this.active = true;
      this.cursor ??= cg.state.orientation === 'white' ? 'e2' : 'e7';
      this.draw();
      return true;
    }
    if (promotion.isPromoting()) {
      const antichess = this.host.antichess();
      if (action === 'left' || action === 'up') promotion.focusRole(-1, antichess);
      else if (action === 'right' || action === 'down') promotion.focusRole(1, antichess);
      else if (action === 'confirm') promotion.finishFocused(antichess);
      else if (action === 'back') promotion.cancel();
      else return false;
      this.draw();
      return true;
    }
    if (action === 'left' || action === 'right' || action === 'up' || action === 'down') {
      this.cursor = stepCursor(this.cursor!, action, cg.state.orientation);
    } else if (action === 'confirm') {
      if (cg.state.selected === this.cursor) cg.cancelMove();
      else cg.selectSquare(this.cursor!, true);
    } else if (action === 'back') {
      if (cg.state.selected) cg.cancelMove();
      else this.leave();
    } else return false;
    this.draw();
    this.host.redraw();
    return true;
  };

  private readonly leave = (): void => {
    this.active = false;
    this.host.chessground.cancelMove();
    this.host.chessground.setShapes([]);
    this.host.focusBoard();
  };

  private readonly draw = (): void => {
    if (this.active && this.cursor) this.host.chessground.setShapes([{ orig: this.cursor, brush: 'yellow' }]);
  };
}
