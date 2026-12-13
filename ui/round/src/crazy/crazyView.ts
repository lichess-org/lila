import type { MouchEvent } from '@lichess-org/chessground/types';
import { h } from 'snabbdom';

import { pocketRoles } from 'lib/crazyhousePocket';
import type { TopOrBottom } from 'lib/game';
import { onInsert, type LooseVNode } from 'lib/view';

import type RoundController from '../ctrl';
import { plyStep } from '../util';
import { crazyKeys, pocketPress } from './crazyCtrl';

const eventNames = ['mousedown', 'touchstart'];

export default function pocket(ctrl: RoundController, color: Color, position: TopOrBottom): LooseVNode {
  const step = plyStep(ctrl.data, ctrl.ply);
  if (!step.crazy) return undefined;
  const pocket = step.crazy.pockets[color === 'white' ? 0 : 1];
  const usablePos = position === (ctrl.flip ? 'top' : 'bottom');
  const usable = usablePos && !ctrl.replaying() && ctrl.isPlaying();
  const activeColor = color === ctrl.data.player.color;
  const capturedPiece = ctrl.justCaptured;
  const captured = capturedPiece && (capturedPiece.promoted ? 'pawn' : capturedPiece.role);
  return h(
    'div.pocket.is2d.pocket-' + position,
    {
      class: { usable },
      hook: onInsert(el =>
        eventNames.forEach(name =>
          el.addEventListener(
            name,
            (e: MouchEvent) => {
              if (position === (ctrl.flip ? 'top' : 'bottom') && crazyKeys.length === 0) pocketPress(ctrl, e);
            },
            { passive: false },
          ),
        ),
      ),
    },
    pocketRoles.map(role => {
      let nb = pocket[role] || 0;
      if (activeColor) {
        if (ctrl.justDropped === role) nb--;
        if (captured === role) nb++;
      }
      return h(
        'div.pocket-c1',
        h(
          'div.pocket-c2',
          h('piece.' + role + '.' + color, {
            class: {
              premove: activeColor && ctrl.preDrop === role,
              selected: usable && activeColor && nb > 0 && ctrl.selectedPocketPiece === role,
            },
            attrs: { 'data-role': role, 'data-color': color, 'data-nb': nb },
          }),
        ),
      );
    }),
  );
}
