import { h } from 'snabbdom';

import { licon } from 'lib/licon';
import { initMiniBoard } from 'lib/view';
import { url as xhrUrl } from 'lib/xhr';

import type SetupController from '@/setupCtrl';

const editorUrl = (ctrl: SetupController, fen: string) => {
  const path = '/editor' + (fen && `/${fen.replace(/ /g, '_')}`);
  return `${xhrUrl(path, { user: ctrl.friendUser || undefined })}#${ctrl.gameType}`;
};

export const fenInput = (ctrl: SetupController) => {
  if (ctrl.variant() !== 'fromPosition') return null;
  const fen = ctrl.fen();
  const pov = ctrl.color() === 'black' ? 'black' : 'white';
  return h('div.config-group', [
    h('div.fen__form', [
      h('input#fen-input', {
        attrs: { placeholder: i18n.site.pasteTheFenStringHere, value: fen },
        on: {
          input: (e: InputEvent) => {
            ctrl.fen((e.target as HTMLInputElement).value.replace(/_/g, ' ').trim());
            ctrl.validateFen();
          },
        },
        hook: { insert: ctrl.validateFen },
        class: { failure: ctrl.fenError },
      }),
      h('a.button.button-empty', {
        attrs: {
          'data-icon': licon.Pencil,
          title: i18n.site.boardEditor,
          href: editorUrl(ctrl, ctrl.fenError ? '' : fen),
        },
      }),
    ]),
    h(
      'a.fen__board',
      { attrs: { href: editorUrl(ctrl, ctrl.lastValidFen) } },
      !ctrl.lastValidFen || !ctrl.validFen()
        ? null
        : h('div.position.mini-board.cg-wrap.is2d', {
            attrs: { 'data-state': `${ctrl.lastValidFen},${pov}` },
            hook: {
              insert: vnode => initMiniBoard(vnode.elm as HTMLElement),
              update: vnode => initMiniBoard(vnode.elm as HTMLElement),
            },
          }),
    ),
  ]);
};
