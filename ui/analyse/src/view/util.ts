import { attributesModule, classModule, eventListenersModule, init, propsModule } from 'snabbdom';

import { fixCrazySan, plyToTurn } from 'lib/game/chess';
import type { TreeNode } from 'lib/tree/types';
import { img } from 'lib/view';

import type { Federation } from '@/study/interfaces';

export const patch = init([classModule, attributesModule, propsModule, eventListenersModule]);

export const emptyRedButton = 'button.button.button-red.button-empty';

export const baseUrl = () => `${window.location.protocol}//${window.location.host}`;

export const nodeFullName = (node: TreeNode): string =>
  node.san
    ? plyToTurn(node.ply) + (node.ply % 2 === 1 ? '.' : '...') + ' ' + fixCrazySan(node.san)
    : 'Initial position';

export const plural = (noun: string, nb: number): string => nb + ' ' + (nb === 1 ? noun : noun + 's');

export function titleNameToId(titleName: string): string {
  const split = titleName.split(' ');
  return (split.length === 1 ? split[0] : split[1]).toLowerCase();
}

export const playerFedFlag = (fed?: Federation) =>
  fed && img(site.asset.fideFedSrc(fed.id), undefined, `Federation: ${fed.i18nName}`)('.mini-game__flag');
