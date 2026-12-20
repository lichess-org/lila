import { GamepadBoard } from 'lib/game/gamepadBoard';
import { type GamepadAction, bindGamepad } from 'lib/gamepad';
import { activateFocused, focusStep } from 'lib/gamepadFocus';
import { pubsub } from 'lib/pubsub';
import { domDialog } from 'lib/view';

import type RoundController from './ctrl';

export const prev = (ctrl: RoundController): void => ctrl.userJump(ctrl.ply - 1);

export const next = (ctrl: RoundController): void => ctrl.userJump(ctrl.ply + 1);

export const init = (ctrl: RoundController): LichessMousetrap => {
  if (location.hash === '#keyboard') showHelp();
  const boardEl = () => document.querySelector<HTMLElement>('.round__app__board .cg-wrap');
  // the board is only a tab stop for people with a controller, so nobody else gets an extra one
  const makeBoardTabbable = () => boardEl()?.setAttribute('tabindex', '0');
  window.addEventListener('gamepadconnected', makeBoardTabbable);
  if (navigator.getGamepads?.().some(Boolean)) makeBoardTabbable();
  const board = new GamepadBoard({
    get chessground() {
      return ctrl.chessground; // created after this, so read it when needed
    },
    promotion: ctrl.promotion,
    canPlay: () => ctrl.isPlaying() && !ctrl.replaying(),
    boardFocused: () => !!boardEl()?.contains(document.activeElement),
    focusBoard: () => boardEl()?.focus(),
    antichess: () => ctrl.data.game.variant.key === 'antichess',
    redraw: ctrl.redraw,
  });
  bindGamepad(action => board.handle(action) || onGamepad(ctrl, action));
  return site.mousetrap
    .bind(['left', 'k'], () => {
      prev(ctrl);
      ctrl.redraw();
    })
    .bind(['right', 'j'], () => {
      next(ctrl);
      ctrl.redraw();
    })
    .bind(['up', '0', 'home'], () => {
      ctrl.userJump(0);
      ctrl.redraw();
    })
    .bind(['down', '$', 'end'], () => {
      ctrl.userJump(ctrl.data.steps.length - 1);
      ctrl.redraw();
    })
    .bind('f', ctrl.flipNow)
    .bind('z', () => pubsub.emit('zen'))
    .bind('F', ctrl.yeet)
    .bind('G', ctrl.googlyEyesStart)
    .bind('?', showHelp)
    .bind('h', ctrl.menu.toggle);
};

// Game controller, when not playing on the board: the d-pad and left stick move the focus like Tab and
// Shift+Tab, south presses what has the focus, the shoulder buttons go through the game's moves and
// north (Y/triangle) flips the board. South on the focused board starts GamepadBoard.
const onGamepad = (ctrl: RoundController, action: GamepadAction) => {
  if (action === 'left' || action === 'up') focusStep(-1);
  else if (action === 'right' || action === 'down') focusStep(1);
  else if (action === 'confirm') activateFocused();
  else if (action === 'prevBranch') prev(ctrl);
  else if (action === 'nextBranch') next(ctrl);
  else if (action === 'flip') return ctrl.flipNow();
  else return;
  ctrl.redraw();
};

const showHelp = () =>
  domDialog({
    closeButton: true,
    class: 'help',
    htmlUrl: '/round/help',
    modal: true,
    show: true,
    easyClose: 'clickOutside',
  });
