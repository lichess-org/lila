import { h, type VNode } from 'snabbdom';

import { defined, notNull, pad2 } from 'lib';
import { plyColor } from 'lib/game';
import { formatClockTimeVerbal } from 'lib/game/clock/clockView';
import { licon } from 'lib/licon';
import { init as initPath } from 'lib/tree/path';
import type { TreePath } from 'lib/tree/types';
import { icon, type MaybeVNode, type MaybeVNodes } from 'lib/view';

import type AnalyseCtrl from '../ctrl';
import { parseClockTime } from '../study/clockComment';

interface ClockOpts {
  centis?: number;
  active: boolean;
  cls: string;
  showTenths: boolean;
  pause: boolean;
  editable?: boolean;
  ownerPath?: TreePath;
  ctrl?: AnalyseCtrl;
}

let editing: { key: string; value: string } | undefined;

const clockKey = (ownerPath: TreePath, cls: string) => `${ownerPath}|${cls}`;

export default function renderClocks(ctrl: AnalyseCtrl, path: TreePath): [VNode, VNode] | undefined {
  const node = ctrl.tree.nodeAtPath(path);
  const whitePov = ctrl.bottomIsWhite();
  const parentClock = ctrl.tree.getParentClock(node, path);
  const isWhiteTurn = plyColor(node.ply) === 'white';
  const centis: Array<number | undefined> = (
    isWhiteTurn ? [parentClock, node.clock] : [node.clock, parentClock]
  ).map(c => (defined(c) && c < 0 ? undefined : c));

  const study = ctrl.study;
  const show = centis.some(notNull) || (!!study && chapterHasClock(ctrl));
  if (!show) return undefined;

  const lastMoveAt = study
    ? study.isClockTicking(path)
      ? study.relay?.lastMoveAt(study.vm.chapterId)
      : undefined
    : ctrl.autoplay.lastMoveAt;

  if (lastMoveAt) {
    const spent = (Date.now() - lastMoveAt) / 10;
    const i = isWhiteTurn ? 0 : 1;
    const c = centis[i];
    if (defined(c)) centis[i] = Math.max(0, c - spent);
  }

  const showTenths = !study?.relay;
  const pause = !!study?.isRelayAwayFromLive();
  const canEdit = !!study?.members.canContribute() && !study?.relay;
  const parentPath = path ? initPath(path) : path;
  const whiteOwnerPath = isWhiteTurn ? parentPath : path;
  const blackOwnerPath = isWhiteTurn ? path : parentPath;

  return [
    renderClock({
      centis: centis[0],
      active: isWhiteTurn,
      cls: whitePov ? 'bottom' : 'top',
      showTenths,
      pause,
      editable: canEdit,
      ownerPath: whiteOwnerPath,
      ctrl,
    }),
    renderClock({
      centis: centis[1],
      active: !isWhiteTurn,
      cls: whitePov ? 'top' : 'bottom',
      showTenths,
      pause,
      editable: canEdit,
      ownerPath: blackOwnerPath,
      ctrl,
    }),
  ];
}

function chapterHasClock(ctrl: AnalyseCtrl): boolean {
  const study = ctrl.study;
  if (!study) return false;
  if (study.data.chapter.tags.some(t => t[0].toLowerCase() === 'timecontrol')) return true;
  let found = false;
  ctrl.tree.walkUntilTrue(n => {
    if (defined(n.clock)) {
      found = true;
      return true;
    }
    return false;
  });
  return found;
}

function formatClock(centis: number): string {
  const date = new Date(centis * 10);
  const sep = ':';
  const base = pad2(date.getUTCMinutes()) + sep + pad2(date.getUTCSeconds());
  return Math.floor(centis / 360000) + sep + base;
}

function initialClockFromTags(ctrl: AnalyseCtrl): number | undefined {
  const tc = ctrl.study?.data.chapter.tags.find(t => t[0].toLowerCase() === 'timecontrol')?.[1];
  if (!tc) return undefined;
  const m = tc.match(/^(\d+)(?:\+\d+)?$/);
  return m ? parseInt(m[1], 10) * 100 : undefined;
}

function startEditClock(ctrl: AnalyseCtrl, ownerPath: TreePath, cls: string): void {
  const centis = ctrl.tree.nodeAtPath(ownerPath).clock;
  const current = defined(centis)
    ? formatClock(centis)
    : defined(initialClockFromTags(ctrl))
      ? formatClock(initialClockFromTags(ctrl)!)
      : '';
  editing = { key: clockKey(ownerPath, cls), value: current };
  ctrl.redraw();
}

function saveEditClock(ctrl: AnalyseCtrl, ownerPath: TreePath, value: string): void {
  const trimmed = value.trim();
  editing = undefined;
  if (!trimmed) {
    ctrl.redraw();
    return;
  }
  const normalized = trimmed.split(':').length === 2 ? '0:' + trimmed : trimmed;
  const next = parseClockTime(normalized);
  if (next === undefined) {
    ctrl.redraw();
    return;
  }
  const study = ctrl.study;
  if (!study) return;
  study.makeChange('setClock', { ch: study.vm.chapterId, path: ownerPath, centis: next });
  ctrl.redraw();
}

function cancelEditClock(ctrl: AnalyseCtrl): void {
  editing = undefined;
  ctrl.redraw();
}

const renderClock = (opts: ClockOpts): VNode => {
  const key = clockKey(opts.ownerPath ?? '', opts.cls);
  const isEditing = !!opts.editable && !!opts.ctrl && editing?.key === key;
  return h(
    'div.analyse__clock.' + opts.cls,
    {
      class: { active: opts.active, editable: !!opts.editable, editing: isEditing },
      on:
        opts.editable && opts.ctrl && !isEditing
          ? { click: () => startEditClock(opts.ctrl!, opts.ownerPath ?? '', opts.cls) }
          : undefined,
    },
    isEditing
      ? [renderClockEditor(opts.ctrl!, opts.ownerPath ?? '', key, editing!.value)]
      : site.blindMode
        ? [clockContentNvui(opts)]
        : clockContent(opts),
  );
};

function renderClockEditor(ctrl: AnalyseCtrl, ownerPath: TreePath, key: string, value: string): VNode {
  return h('input.analyse__clock__input', {
    attrs: { value, placeholder: 'h:mm:ss' },
    hook: {
      insert(vnode: VNode) {
        const el = vnode.elm as HTMLInputElement;
        el.value = value;
        el.focus();
        el.select();
        el.addEventListener('keydown', (e: KeyboardEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            saveEditClock(ctrl, ownerPath, el.value);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelEditClock(ctrl);
            return;
          }
          e.stopPropagation();
        });
        el.addEventListener('blur', () => {
          if (editing?.key === key) saveEditClock(ctrl, ownerPath, el.value);
        });
      },
    },
  });
}

function clockContent(opts: ClockOpts): MaybeVNodes {
  if (!opts.centis && opts.centis !== 0) return ['-'];
  const date = new Date(opts.centis * 10);
  const millis = date.getUTCMilliseconds();
  const sep = ':';
  const baseStr = pad2(date.getUTCMinutes()) + sep + pad2(date.getUTCSeconds());
  const timeNodes =
    !opts.showTenths || opts.centis >= 360000
      ? [Math.floor(opts.centis / 360000) + sep + baseStr]
      : opts.centis >= 6000
        ? [baseStr]
        : [baseStr, h('tenths', '.' + Math.floor(millis / 100).toString())];
  if (opts.pause) {
    return [icon(licon.Pause)(), ...timeNodes];
  }
  return timeNodes;
}

const clockContentNvui = (opts: ClockOpts): MaybeVNode =>
  !opts.centis && opts.centis !== 0 ? 'None' : formatClockTimeVerbal(opts.centis * 10);
