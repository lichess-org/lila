import { h } from 'snabbdom';

import { isPlayerTurn, playable } from 'lib/game';
import type { MaybeVNode } from 'lib/view';

import type RoundController from '../ctrl';

let rang = false;

export default function (ctrl: RoundController): MaybeVNode {
  const d = playable(ctrl.data) && ctrl.data.expiration;
  if (!d) return undefined;
  const timeLeft = Math.max(0, d.movedAt - Date.now() + d.millisToMove);
  const secondsLeft = Math.floor(timeLeft / 1000);
  const myTurn = isPlayerTurn(ctrl.data);
  const emerg = myTurn && timeLeft < 8000;
  if (!rang && emerg) {
    site.sound.play('lowTime');
    rang = true;
  }
  const side = myTurn !== ctrl.flip ? 'bottom' : 'top';
  return h(
    'div.expiration.expiration-' + side,
    { class: { emerg, 'bar-glider': myTurn } },
    h('span', i18n.site.nbSecondsToPlayTheFirstMove.asArray(secondsLeft, h('strong', secondsLeft))),
  );
}
