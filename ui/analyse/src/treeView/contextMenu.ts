import { isTouchDevice } from 'lib/device';
import { licon, type LiconValue } from 'lib/licon';
import type { TreePath } from 'lib/tree/types';
import { type VNode, onInsert, hl, dataIcon, svgUse } from 'lib/view';

import type AnalyseCtrl from '@/ctrl';
import { renderNodesPgn } from '@/pgnExport';
import * as studyView from '@/study/studyView';
import { patch, nodeFullName } from '@/view/util';

export function renderContextMenu(e: MouseEvent, ctrl: AnalyseCtrl, path: TreePath): void {
  let pos = getPosition(e);
  if (pos === null) {
    if (ctrl.contextMenuPath) return;
    pos = { x: 0, y: 0 };
  }

  const el = ($('#' + elementId)[0] ||
    $('<div id="' + elementId + '">').appendTo($('body'))[0]) as HTMLElement;
  ctrl.contextMenuPath = path;
  function close(e: MouseEvent) {
    if (e.button === 2) return; // right click
    ctrl.contextMenuPath = undefined;
    document.removeEventListener('click', close, false);
    $('#' + elementId).removeClass('visible');
    ctrl.redraw();
  }
  document.addEventListener('click', close, false);
  el.replaceChildren();
  patch(el, view(ctrl, path, pos));
}

interface Coords {
  x: number;
  y: number;
}

interface PageOrClientPos {
  pageX?: number;
  pageY?: number;
  clientX?: number;
  clientY?: number;
}

const elementId = 'analyse-cm';

function getPosition(e: MouseEvent | TouchEvent): Coords | null {
  let pos = e as PageOrClientPos;
  if ('touches' in e && e.touches.length > 0) pos = e.touches[0];
  if (pos.pageX || pos.pageY) return { x: pos.pageX!, y: pos.pageY! };
  else if (pos.clientX || pos.clientY)
    return {
      x: pos.clientX! + document.body.scrollLeft + document.documentElement.scrollLeft,
      y: pos.clientY! + document.body.scrollTop + document.documentElement.scrollTop,
    };
  else return null;
}

function positionMenu(menu: HTMLElement, coords: Coords): void {
  const menuWidth = menu.offsetWidth + 4;
  const menuHeight = menu.offsetHeight + 4;
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;

  menu.style.left =
    windowWidth - coords.x < menuWidth ? windowWidth - menuWidth + 'px' : (menu.style.left = coords.x + 'px');

  menu.style.top =
    windowHeight - coords.y < menuHeight
      ? windowHeight - menuHeight + 'px'
      : (menu.style.top = coords.y + 'px');
}

function action(
  icon: LiconValue | VNode,
  text: string,
  onClick: () => void,
  onHover?: () => void,
  onLeave?: () => void,
): VNode {
  const isLicon = typeof icon === 'string';
  return hl(
    'a',
    {
      attrs: isLicon ? dataIcon(icon) : {},
      hook: onInsert(elm => {
        elm.addEventListener('click', onClick);
        if (onHover && !isTouchDevice())
          elm.addEventListener('mouseover', () => {
            onHover();
            // If there is a special action for hover, make the menu transparent so that effects
            // on the move list can be fully seen:
            $('#' + elementId).addClass('transparent');
          });
        if (onLeave)
          elm.addEventListener('mouseout', () => {
            onLeave();
            $('#' + elementId).removeClass('transparent');
          });
      }),
    },
    isLicon ? text : [hl('span.icon', icon), text],
  );
}

function view(ctrl: AnalyseCtrl, path: TreePath, coords: Coords): VNode {
  const { tree, idbTree } = ctrl;
  const canPrune = ctrl.ongoing && path.startsWith(ctrl.initialPath); // correspondence
  const node = tree.nodeAtPath(path);
  const onMainline = tree.pathIsMainline(path) && !tree.pathIsForcedVariation(path);
  let canPromote = !onMainline;
  for (let iter = tree.lastMainlineNode(path).children[1]; canPromote && iter; iter = iter.children[0]) {
    if (iter === node) canPromote = false;
  }

  return hl(
    'div#' + elementId + '.visible',
    {
      hook: {
        ...onInsert(elm => {
          elm.addEventListener('contextmenu', e => (e.preventDefault(), false));
          positionMenu(elm, coords);
        }),
        postpatch: (_, vnode) => positionMenu(vnode.elm as HTMLElement, coords),
      },
    },
    [
      hl('p.title', nodeFullName(node)),

      idbTree.someCollapsedOf(false) && // with variation hiding enabled, collapse/expand all are most common
        action(licon.MinusButton, 'Collapse all', () => idbTree.setCollapsedFrom('', true)),

      idbTree.someCollapsedOf(true) &&
        action(licon.PlusButton, 'Expand all', () => idbTree.setCollapsedFrom('', false)),

      canPrune &&
        action(svgUse(site.asset.url('images/icons/prune.svg')), 'Prune to main line', () =>
          ctrl.pruneToMainline(path),
        ), // correspondence

      canPromote && action(licon.UpTriangle, i18n.site.promoteVariation, () => ctrl.promote(path, false)),
      !onMainline && action(licon.Checkmark, i18n.site.makeMainLine, () => ctrl.promote(path, true)),
      path && ctrl.study && studyView.contextMenu(ctrl.study, path, node),

      path &&
        onMainline &&
        action(licon.InternalArrow, i18n.site.forceVariation, () => ctrl.forceVariation(path, true)),

      action(
        licon.Clipboard,
        onMainline ? i18n.site.copyMainLinePgn : i18n.site.copyVariationPgn,
        () =>
          navigator.clipboard.writeText(
            renderNodesPgn(ctrl.data.game, ctrl.tree.getNodeList(path), !onMainline),
          ),
        () => ctrl.pendingCopy({ eventPath: path, withVariations: !onMainline }),
        () => ctrl.pendingCopy(null),
      ),

      path &&
        action(
          licon.Trash,
          i18n.site.deleteFromHere,
          () => ctrl.deleteNode(path),
          () => ctrl.pendingDeletionPath(path),
          () => ctrl.pendingDeletionPath(null),
        ),
    ],
  );
}
