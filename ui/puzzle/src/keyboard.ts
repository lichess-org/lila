import { type GamepadAction, bindGamepad } from 'lib/gamepad';
import { pubsub } from 'lib/pubsub';
import { domDialog } from 'lib/view';

import * as control from './control';
import type PuzzleCtrl from './ctrl';

export default (ctrl: PuzzleCtrl) => {
  if (location.hash === '#keyboard') showHelp();
  bindGamepad(action => onGamepad(ctrl, action));
  return site.mousetrap
    .bind(['left', 'k'], () => {
      control.prev(ctrl);
      ctrl.redraw();
    })
    .bind(['right', 'j'], () => {
      control.next(ctrl);
      ctrl.redraw();
    })
    .bind(['up', '0', 'home'], () => {
      control.first(ctrl);
      ctrl.redraw();
    })
    .bind(['down', '$', 'end'], () => {
      control.last(ctrl);
      ctrl.redraw();
    })
    .bind('l', () => {
      if (ctrl.isCevalAllowed()) ctrl.cevalEnabled(!ctrl.cevalEnabled());
    })
    .bind('x', ctrl.toggleThreatMode)
    .bind('space', () => onSpace(ctrl))
    .bind('z', () => pubsub.emit('zen'))
    .bind('?', showHelp)
    .bind('f', ctrl.flip)
    .bind('n', ctrl.nextPuzzle)
    .bind('h', ctrl.menu.toggle)
    .bind('G', ctrl.googlyEyesStart);
};

const onSpace = (ctrl: PuzzleCtrl) => {
  if (ctrl.isCevalAllowed()) {
    if (ctrl.cevalEnabled()) ctrl.playBestMove();
    else ctrl.cevalEnabled(true);
  }
};

// Game controller: same moves as the keyboard. The d-pad and left stick are the arrow keys,
// south (A/cross) is space, north (Y/triangle) flips the board, west (X/square) toggles the
// computer analysis and start goes to the next puzzle.
const onGamepad = (ctrl: PuzzleCtrl, action: GamepadAction) => {
  switch (action) {
    case 'left':
      control.prev(ctrl);
      break;
    case 'right':
      control.next(ctrl);
      break;
    case 'up':
      control.first(ctrl);
      break;
    case 'down':
      control.last(ctrl);
      break;
    case 'confirm':
      return onSpace(ctrl);
    case 'flip':
      return ctrl.flip();
    case 'toggle':
      if (ctrl.isCevalAllowed()) ctrl.cevalEnabled(!ctrl.cevalEnabled());
      return;
    case 'next':
      return ctrl.nextPuzzle();
    default:
      return;
  }
  ctrl.redraw();
};

const showHelp = () =>
  domDialog({
    closeButton: true,
    class: 'help',
    htmlUrl: '/training/help',
    show: true,
    modal: true,
    easyClose: 'clickOutside',
  });
