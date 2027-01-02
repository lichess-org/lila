import { type GamepadAction, bindGamepad } from 'lib/gamepad';
import { pubsub } from 'lib/pubsub';
import { domDialog } from 'lib/view';
import * as xhr from 'lib/xhr';

import type AnalyseCtrl from './ctrl';

export const keyToMouseEvent = (key: string, eventName: string, selector: string) =>
  window.site.mousetrap.bind(key, () =>
    $(selector).each(function (this: HTMLElement) {
      this.dispatchEvent(new MouseEvent(eventName));
    }),
  );

export const bind = (ctrl: AnalyseCtrl) => {
  if (location.hash === '#keyboard') showHelp(ctrl);
  addModifierKeyListeners(ctrl);
  const kbd = window.site.mousetrap;
  kbd
    .bind(['left', 'k'], () => {
      ctrl.navigate.prev();
      ctrl.redraw();
    })
    .bind(['right', 'j'], () => {
      ctrl.navigate.next();
      ctrl.redraw();
    })
    .bind(['up', '0', 'home'], e => {
      upOrFirst(ctrl, e.key === 'ArrowUp');
    })
    .bind(['down', '$', 'end'], e => {
      downOrLast(ctrl, e.key === 'ArrowDown');
    })
    .bind('shift+c', () => {
      ctrl.showComments = !ctrl.showComments;
      ctrl.treeView.requestAutoScroll('smooth');
      ctrl.redraw();
    })
    .bind('shift+i', () => ctrl.settings.set('inline', !ctrl.settings.inline));
  kbd.bind('space', () => {
    onSpace(ctrl);
    return undefined;
  });
  bindGamepad(action => onGamepad(ctrl, action));

  if (ctrl.study?.practice) return;

  kbd
    .bind('h', () => {
      ctrl.toggleActionMenu();
      ctrl.redraw();
    })
    .bind('f', ctrl.flip)
    .bind('b', () => window.location.assign(ctrl.boardEditorUrl()))
    .bind('?', () => showHelp(ctrl))
    .bind('l', () => {
      if (ctrl.isCevalAllowed() && ctrl.ceval.analysable) ctrl.cevalEnabled(!ctrl.cevalEnabled());
    })
    .bind('z', () => ctrl.settings.set('showMainlineAnalysis', !ctrl.settings.showMainlineAnalysis))
    .bind('a', () => ctrl.settings.set('showBestMoveArrows', !ctrl.settings.showBestMoveArrows))
    .bind('v', () => ctrl.settings.set('showVariationArrows', !ctrl.settings.showVariationArrows))
    .bind('x', () => ctrl.toggleThreatMode())
    .bind('e', () => {
      ctrl.toggleExplorer();
      ctrl.redraw();
    });
  kbd
    .bind(['shift+left', 'shift+k'], () => {
      ctrl.navigate.previousBranch();
      ctrl.redraw();
    })
    .bind(['shift+right', 'shift+j'], () => {
      ctrl.navigate.nextBranch();
      ctrl.redraw();
    })
    .bind('shift+down', () => {
      ctrl.userJumpIfCan(ctrl.idbTree.stepLine(ctrl.path, 'next'), true);
      ctrl.redraw();
    })
    .bind('shift+up', () => {
      ctrl.userJumpIfCan(ctrl.idbTree.stepLine(ctrl.path, 'prev'), true);
      ctrl.redraw();
    });

  //First explorer move
  kbd.bind('shift+space', () => {
    const move = document
      .querySelector('.explorer-box:not(.loading) tbody tr[data-uci]')
      ?.getAttribute('data-uci');
    if (move) ctrl.explorerMove(move);
  });
};

const upOrFirst = (ctrl: AnalyseCtrl, selectFork: boolean) => {
  if (selectFork && ctrl.fork.select('prev')) ctrl.setAutoShapes();
  else ctrl.navigate.first();
  ctrl.redraw();
};

const downOrLast = (ctrl: AnalyseCtrl, selectFork: boolean) => {
  if (selectFork && ctrl.fork.select('next')) ctrl.setAutoShapes();
  else ctrl.navigate.last();
  ctrl.redraw();
};

const onSpace = (ctrl: AnalyseCtrl) => {
  const gb = ctrl.gamebookPlay();
  if (gb) gb.onSpace();
  else if (ctrl.practice || ctrl.study?.practice || ctrl.retro?.isSolving()) {
    // no hints while practicing
  } else if (ctrl.cevalEnabled()) ctrl.playBestMove();
  else if (ctrl.isCevalAllowed() && ctrl.ceval.analysable) ctrl.cevalEnabled(!ctrl.cevalEnabled());
};

// Game controller: same moves as the keyboard. The d-pad and left stick are the arrow keys,
// the shoulder buttons are shift+arrows, south (A/cross) is space, north (Y/triangle) flips the board,
// west (X/square) toggles the computer analysis.
const onGamepad = (ctrl: AnalyseCtrl, action: GamepadAction) => {
  switch (action) {
    case 'left':
      ctrl.navigate.prev();
      ctrl.redraw();
      return;
    case 'right':
      ctrl.navigate.next();
      ctrl.redraw();
      return;
    case 'up':
      return upOrFirst(ctrl, true);
    case 'down':
      return downOrLast(ctrl, true);
    case 'prevBranch':
      ctrl.navigate.previousBranch();
      ctrl.redraw();
      return;
    case 'nextBranch':
      ctrl.navigate.nextBranch();
      ctrl.redraw();
      return;
    case 'confirm':
      return onSpace(ctrl);
  }
  if (ctrl.study?.practice) return;
  if (action === 'flip') ctrl.flip();
  else if (action === 'toggle' && ctrl.isCevalAllowed() && ctrl.ceval.analysable)
    ctrl.cevalEnabled(!ctrl.cevalEnabled());
};

export const showHelp = (ctrl: AnalyseCtrl) => {
  pubsub.emit('analysis.closeAll');
  return domDialog({
    closeButton: true,
    class: 'help.keyboard-help',
    htmlUrl: xhr.url('/analysis/help', { study: !!ctrl.study }),
    modal: true,
    show: true,
    easyClose: 'clickOutside',
  });
};

function addModifierKeyListeners(ctrl: AnalyseCtrl) {
  let modifierOnly = false;

  window.addEventListener('mousedown', () => (modifierOnly = false), { capture: true });

  document.addEventListener('keydown', e => {
    if (e.key === 'Shift' || e.key === 'Control') modifierOnly = !modifierOnly;
    else modifierOnly = false;
  });

  document.addEventListener('keyup', e => {
    if (!modifierOnly) return;

    modifierOnly = false;
    if (document.querySelector<HTMLElement>('dialog:modal')) return;

    const isShift = e.key === 'Shift' && !document.activeElement?.classList.contains('mchat__say');

    if (isShift && ctrl.fork.select('next')) ctrl.setAutoShapes();
    else if (e.key === 'Control') ctrl.toggleDiscloseOf();
    ctrl.redraw();
  });
}
