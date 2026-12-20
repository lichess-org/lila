import { GamepadBoard } from 'lib/game/gamepadBoard';
import { type GamepadAction, bindGamepad } from 'lib/gamepad';
import { pubsub } from 'lib/pubsub';
import { domDialog } from 'lib/view';

import type RoundController from './ctrl';

export const prev = (ctrl: RoundController): void => ctrl.userJump(ctrl.ply - 1);

export const next = (ctrl: RoundController): void => ctrl.userJump(ctrl.ply + 1);

export const init = (ctrl: RoundController): LichessMousetrap => {
  if (location.hash === '#keyboard') showHelp();
  const board = new GamepadBoard({
    get chessground() {
      return ctrl.chessground; // created after this, so read it when needed
    },
    promotion: ctrl.promotion,
    canPlay: () => ctrl.isPlaying() && !ctrl.replaying(),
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

// Game controller: the d-pad and left stick are the arrow keys (move through the game's moves),
// north (Y/triangle) flips the board.
const onGamepad = (ctrl: RoundController, action: GamepadAction) => {
  if (action === 'left') prev(ctrl);
  else if (action === 'right') next(ctrl);
  else if (action === 'up') ctrl.userJump(0);
  else if (action === 'down') ctrl.userJump(ctrl.data.steps.length - 1);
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
