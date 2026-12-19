import { h } from 'snabbdom';

import { pocketRoles } from 'lib/crazyhousePocket';
import { onInsert } from 'lib/view';

import type AnalyseCtrl from '../ctrl';
import { pocketPress } from './crazyCtrl';

const eventNames = ['mousedown', 'touchstart'] as const;

type Position = 'top' | 'bottom';

export default function (ctrl: AnalyseCtrl, color: Color, position: Position) {
  if (!ctrl.node.crazy || ctrl.data.game.variant.key !== 'crazyhouse') return undefined;
  const pocket = ctrl.node.crazy.pockets[color === 'white' ? 0 : 1];
  const dropped = ctrl.justDropped;
  const captured = ctrl.justCaptured;
  if (captured) captured.role = captured.promoted ? 'pawn' : captured.role;
  const activeColor = color === ctrl.turnColor();
  const usable = activeColor && !ctrl.node.san?.endsWith('#');
  return h(
    `div.pocket.is2d.pocket-${position}.pos-${ctrl.bottomColor()}`,
    {
      class: { usable },
      hook: onInsert(el => {
        eventNames.forEach(name => {
          el.addEventListener(name, e => pocketPress(ctrl, color, e), { passive: false });
        });
      }),
    },
    pocketRoles.map(role => {
      let nb = pocket[role] || 0;
      if (activeColor) {
        if (dropped === role) nb--;
        if (captured?.role === role) nb++;
      }
      return h(
        'div.pocket-c1',
        h(
          'div.pocket-c2',
          h(`piece.${role}.${color}`, {
            class: { selected: usable && nb > 0 && ctrl.selectedPocketPiece === role },
            attrs: { 'data-role': role, 'data-color': color, 'data-nb': nb },
          }),
        ),
      );
    }),
  );
}
