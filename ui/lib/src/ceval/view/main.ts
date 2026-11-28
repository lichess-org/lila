// no side effects allowed due to re-export by index.ts

import type { Position } from 'chessops/chess';
import { lichessRules } from 'chessops/compat';
import { parseFen, makeBoardFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { opposite, parseUci } from 'chessops/util';
import { setupPosition } from 'chessops/variant';
import { h } from 'snabbdom';

import { isTouchDevice } from '@/device';
import { blurIfPrimaryClick, defined, notNull, requestIdleCallbackSafe } from '@/index';
import { licon } from '@/licon';
import type { ClientEval, LocalEval, PvData, Wdl } from '@/tree/types';
import {
  type VNode,
  type LooseVNode,
  type LooseVNodes,
  bind,
  hl,
  onInsert,
  icon,
  div,
  span,
  button,
  makeExoticTag,
} from '@/view';
import { cmnToggle } from '@/view/cmn-toggle';
import stepwiseScroll from '@/view/stepwiseScroll';

import type { CevalCtrl } from '../ctrl';
import { type CevalHandler, type NodeEvals, CevalState } from '../types';
import { renderEval } from '../util';
import { povChances } from '../winningChances';
import { renderPvBoard } from './pvBoard';
import { renderCevalSettings } from './settings';

type EvalInfo = { knps: number; npsText: string; depthText: string };

function localEvalNodes(ctrl: CevalHandler, evs: NodeEvals): Array<VNode | string> {
  const ceval = ctrl.ceval;
  const state = ceval.state;
  const status = ceval.opts.custom?.statusNode?.();
  if (status) return [status];
  if (!evs.client) {
    if (!ceval.analysable) return ['Engine cannot analyze this position'];
    if (state === CevalState.Failed) return [i18n.site.engineFailed];
    const localEvalText = state === CevalState.Loading ? loadingText(ctrl) : i18n.site.calculatingMoves;
    return [evs.server && ctrl.nextNodeBest() ? i18n.site.usingServerAnalysis : localEvalText];
  }
  const t: Array<VNode | string> = [];
  if (!ceval.opts.custom) {
    if (ceval.canGoDeeper) {
      t.push(
        button('.deeper', {
          title: i18n.site.goDeeper,
          'data-icon': licon.PlusButton,
          hook: bind('click', ceval.goDeeper),
        }),
      );
    } else if (ceval.isComputing) {
      t.push(
        button('.stop', {
          title: i18n.site.stop,
          hook: bind('click', ceval.stopWorker),
        }),
      );
    }
  }
  const { depthText, npsText } = localInfo(ctrl, evs.client);

  t.push(depthText);
  if (evs.client.cloud && !ceval.isComputing)
    t.push(span('.cloud', { title: i18n.site.cloudAnalysis }, 'Cloud'));
  if (ceval.isInfinite) t.push(span('.infinite', { title: i18n.site.infiniteAnalysis }, '∞'));
  if (npsText) t.push(' · ' + npsText);
  return t;
}

const renderWdl = (wdl: Wdl): VNode =>
  span(
    '.wdl',
    { title: 'Win / Draw / Loss probability' },
    wdl.map(v => `${v / 10}%`).join(' / '),
  );

function threatInfo(ctrl: CevalHandler, threat?: LocalEval | false): string {
  const info = localInfo(ctrl, threat);
  return info.depthText + (info.knps ? ' · ' + info.npsText : '');
}

function localInfo(ctrl: CevalHandler, ev?: ClientEval | false): EvalInfo {
  const info = {
    npsText: '',
    knps: 0,
    depthText: i18n.site.calculatingMoves,
  };

  if (!ev) return info;

  const ceval = ctrl.ceval;
  info.depthText = ev.depth > 0 ? i18n.site.depthX(ev.depth || 0) : '';

  if (!ceval.isComputing) return info;

  const knps = ev.nodes / (ev?.millis ?? Number.POSITIVE_INFINITY);

  if (knps > 0) {
    info.npsText =
      knps > 1000 ? (knps / 1000).toFixed(knps > 10000 ? 0 : 1) + ' Mn/s' : Math.round(knps) + ' kn/s';
    info.knps = knps;
  }
  return info;
}

const threatButton = (ctrl: CevalHandler): VNode | null =>
  ctrl.ceval.download
    ? null
    : button('.show-threat', {
        class: { active: ctrl.threatMode(), hidden: ctrl.getNode().check() },
        title: i18n.site.showThreat + ' (x)',
        'data-icon': licon.Target,
        hook: bind('click', e => {
          ctrl.toggleThreatMode();
          blurIfPrimaryClick(e);
        }),
      });

function engineName(ctrl: CevalCtrl): VNode[] {
  const engine = ctrl.engines.active();
  if (!engine) return [];
  const [good, title] =
    engine.tech === 'EXTERNAL'
      ? [true, 'Engine running outside of the browser']
      : engine.requires.includes('relaxedSimd')
        ? [true, 'Multi-threaded WebAssembly with relaxed SIMD']
        : engine.requires.includes('simd')
          ? [true, 'Multi-threaded WebAssembly with SIMD']
          : engine.requires.includes('sharedMem')
            ? [true, 'Multi-threaded WebAssembly']
            : engine.requires.includes('wasm')
              ? [false, 'Single-threaded WebAssembly']
              : [false, 'Single-threaded JavaScript'];
  return [
    span({ title: engine.name }, engine.short ?? engine.name),
    span('.technology', { class: { good }, title }, engine.tech),
  ];
}

export const getBestEval = (ctrl: CevalHandler): EvalScore | undefined => {
  return ctrl.getNode().ceval ?? (ctrl.showEvaluation?.() ? ctrl.getNode().eval : undefined);
};

let gaugeLast = 0;
let gaugeLastWdl: Wdl | undefined;
let gaugeTicks: VNode[];

export function renderGauge(ctrl: CevalHandler): VNode | undefined {
  if (ctrl.ongoing || !ctrl.showEvalGauge()) return undefined;
  gaugeTicks ??= Array.from({ length: 7 }, (_, i) =>
    hl('tick', { class: { zero: i === 3 }, attrs: { style: `height: ${(i + 1) * 12.5}%` } }),
  );
  const outcome = ctrl.getNode().outcome();
  const bestEv = outcome ? undefined : getBestEval(ctrl);
  let ev;
  let wdl: Wdl | undefined;
  if (outcome) ev = outcome.winner === 'white' ? 1 : outcome.winner === 'black' ? -1 : 0;
  else if (bestEv) {
    ev = povChances('white', bestEv);
    wdl = ctrl.ceval.storedShowWdl() ? ctrl.getNode().ceval?.wdl : undefined;
    gaugeLast = ev;
    gaugeLastWdl = wdl;
  } else {
    ev = gaugeLast;
    wdl = ctrl.ceval.storedShowWdl() ? gaugeLastWdl : undefined;
  }
  const style = `--eval-percent: ${100 - (ev + 1) * 50}%` + (wdl ? `; ${wdlGaugeStyle(wdl)}` : '');
  return div(
    '.eval-gauge',
    {
      class: {
        empty: !outcome && !defined(bestEv),
        reverse: ctrl.getOrientation() === 'black',
        wdl: !!wdl,
      },
      attrs: wdl ? { style, title: wdlTitle(wdl) } : { style },
    },
    gaugeTicks,
  );
}

// from top to bottom: black wins, draw, white wins
function wdlGaugeStyle([win, draw, loss]: Wdl): string {
  const total = win + draw + loss || 1;
  const blackEnd = (100 * loss) / total;
  const drawEnd = (100 * (loss + draw)) / total;
  return `--wdl-black-end: ${blackEnd}%; --wdl-draw-end: ${drawEnd}%`;
}

const wdlTitle = (wdl: Wdl): string => {
  const [w, d, l] = wdl.map(v => `${Math.round(v / 10)}%`);
  return `White ${w} / Draw ${d} / Black ${l}`;
};

export function renderCeval(ctrl: CevalHandler): VNode[] {
  const ceval = ctrl.ceval;
  const node = ctrl.getNode();
  const enabled = !ceval.wasUnloadedByAnotherWindow && ctrl.cevalEnabled();
  const client = node.ceval;
  const server = node.eval;
  const threatMode = ctrl.threatMode();
  const threat = threatMode ? node.threat : undefined;
  const bestEv = threat ?? getBestEval(ctrl);
  const search = ceval.search;
  const download = ceval.download;
  const makePearl = makeExoticTag(threat ? 'pearl.threat' : 'pearl');
  let pearl: LooseVNode;
  let percent = 0;
  if (client) {
    if ((client.cloud && !threatMode) || ceval.isDeeper() || ceval.isInfinite) percent = 100;
    else if ('movetime' in search.by)
      percent = Math.min(100, (100 * ((threat ?? client)?.millis ?? 0)) / search.by.movetime);
    else if ('depth' in search.by) percent = Math.min(100, (100 * client.depth) / search.by.depth);
    else if ('nodes' in search.by) percent = Math.min(100, (100 * client.nodes) / search.by.nodes);
  }
  if (ceval.opts.custom?.pearlNode) {
    pearl = ceval.opts.custom.pearlNode();
  } else if (!enabled && !server) {
    pearl = makePearl(h('icon'));
  } else if (typeof bestEv?.cp !== 'undefined') {
    pearl = makePearl(renderEval(bestEv.cp));
  } else if (bestEv && defined(bestEv.mate)) {
    pearl = makePearl(['#' + bestEv.mate]);
  } else {
    if (!enabled) pearl = makePearl(h('icon'));
    else if (node.outcome() || node.threefold) pearl = makePearl('-');
    else if (ceval.state === CevalState.Failed) pearl = makePearl(icon(licon.CautionCircle)('.is-red'));
    else pearl = makePearl(h('icon.ddloader'));
    percent = node.outcome() ? 100 : 0;
  }
  if (download) percent = Math.min(100, Math.round((100 * download.bytes) / download.total));
  else if (ceval.search.indeterminate || (percent > 0 && !ceval.isComputing)) percent = 100;

  const progressBar: VNode | undefined =
    (enabled || download) &&
    div(
      '.bar',
      span({
        class: { threat: enabled && threatMode },
        attrs: { style: `width: ${percent}%` },
        key: ctrl.getNodeKey?.() ?? `${node.ply}_${node.id}_${threatMode}`,
      }),
    );

  const wdl = ceval.storedShowWdl() ? client?.wdl : undefined;

  const body: LooseVNodes = enabled
    ? [
        pearl,
        div('.engine', [
          threatMode ? [i18n.site.showThreat] : engineName(ceval),
          span(
            '.info',
            node.outcome()
              ? [i18n.site.gameOver]
              : node.threefold
                ? [i18n.site.threefoldRepetition]
                : threatMode
                  ? [threatInfo(ctrl, threat)]
                  : localEvalNodes(ctrl, { client, server }),
          ),
          wdl && renderWdl(wdl),
        ]),
      ]
    : [
        pearl,
        div('.engine', [
          engineName(ceval),
          hl('br'),
          ceval.analysable ? i18n.site.inLocalBrowser : i18n.site.illegalPosition,
        ]),
      ];

  const settingsGear = button('.settings-gear', {
    role: 'button',
    'data-icon': licon.Gear,
    title: i18n.site.engineSettings,
    class: { active: ceval.showEnginePrefs() },
    hook: bind(
      'click',
      e => {
        e.stopPropagation();
        ceval.showEnginePrefs.toggle();
        if (ceval.showEnginePrefs())
          setTimeout(() => document.querySelector<HTMLElement>('#select-engine')?.focus()); // nvui
        else blurIfPrimaryClick(e);
      },
      () => ceval.opts.redraw(),
      false,
    ),
  });
  return [
    hl('div.ceval', { class: { enabled: !!enabled, computing: ceval.isComputing } }, [
      renderCevalSwitch(ctrl),
      body,
      !ceval.opts.custom && threatButton(ctrl),
      settingsGear,
      progressBar,
    ]),
    renderCevalSettings(ctrl),
  ].filter(v => v != null);
}

export const renderCevalSwitch = (ctrl: CevalHandler): VNode | false =>
  ctrl.cevalEnabled() !== 'force' &&
  cmnToggle({
    id: 'analyse-toggle-ceval',
    title: i18n.site.toggleLocalEvaluation + ' (L)',
    checked: !!ctrl.cevalEnabled(),
    propsChecked: !ctrl.ceval.wasUnloadedByAnotherWindow && !!ctrl.cevalEnabled(),
    change: ctrl.cevalEnabled,
    disabled: !ctrl.ceval.analysable,
  });

function getElFen(el: HTMLElement): string {
  return el.getAttribute('data-fen')!;
}

function getElUci(e: TouchEvent | MouseEvent): string | undefined {
  return (
    $(e.target as HTMLElement)
      .closest('div.pv')
      .attr('data-uci') || undefined
  );
}

function getElPvIndex(e: TouchEvent | MouseEvent): number | null {
  const moveIndex = (e.target as HTMLElement).dataset.moveIndex;
  return moveIndex === undefined ? null : Number(moveIndex);
}

function getElUciList(e: TouchEvent | MouseEvent): string[] {
  return getElPvMoves(e)
    .filter(notNull)
    .map(move => move.split('|')[1]);
}

function getElPvMoves(e: TouchEvent | MouseEvent): (string | null)[] {
  const pvMoves: (string | null)[] = [];

  $(e.target as HTMLElement)
    .closest('div.pv')
    .children()
    .filter('span.pv-san')
    .each(function () {
      pvMoves.push($(this).attr('data-board'));
    });

  return pvMoves;
}

function checkHover(el: HTMLElement, ceval: CevalCtrl): void {
  requestIdleCallbackSafe(
    () => setHovering(ceval, getElFen(el), $(el).find('div.pv:hover').attr('data-uci') || undefined),
    500,
  );
}

function setHovering(ceval: CevalCtrl, fen: FEN | null, uci?: Uci): void {
  ceval.hovering(fen && uci ? { fen, uci } : null);
  ceval.opts.onUciHover(ceval.hovering());
}

export function renderPvs(ctrl: CevalHandler): VNode | undefined {
  if (!ctrl.cevalEnabled()) return undefined;
  const ceval = ctrl.ceval;
  const multiPv = ceval.search.multiPv;
  const node = ctrl.getNode();
  const setup = parseFen(node.fen).unwrap();
  let pvs: PvData[];
  let threat = false;
  let pvMoves: (string | null)[];
  let pvIndex: number | null = null;
  if (ctrl.threatMode() && node.threat) {
    pvs = node.threat.pvs;
    threat = true;
  } else if (node.ceval) pvs = node.ceval.pvs;
  else pvs = [];
  if (threat) {
    setup.turn = opposite(setup.turn);
    if (setup.turn === 'white') setup.fullmoves += 1;
  }
  const pos = setupPosition(lichessRules(ceval.opts.variant.key), setup);

  const resetPvIndexAndBoard = () => {
    ceval.setPvBoard(null);
    pvIndex = null;
  };

  return div(
    '.pv_box',
    {
      'data-fen': node.fen,
      hook: {
        ...onInsert(el => {
          el.addEventListener('pointerdown', (e: PointerEvent) => {
            const uciList = getElUciList(e);
            if ((e.target as HTMLElement).closest('.pv-wrap-toggle')) return;
            if (isTouchDevice()) pvIndex = getElPvIndex(e);
            if (uciList.length > (pvIndex ?? 0) && !ctrl.threatMode()) {
              try {
                el.setPointerCapture(e.pointerId);
              } catch {}
              ctrl.playUciList(uciList.slice(0, (pvIndex ?? 0) + 1));
              resetPvIndexAndBoard();
              e.preventDefault();
            }
          });
          if (isTouchDevice()) return;
          el.addEventListener('mouseover', (e: MouseEvent) => {
            setHovering(ceval, getElFen(el), getElUci(e));
            const pvBoard = (e.target as HTMLElement).dataset.board;
            if (pvBoard) {
              pvIndex = getElPvIndex(e);
              pvMoves = getElPvMoves(e);
              const [fen, uci] = pvBoard.split('|');
              ceval.setPvBoard({ fen, uci });
            }
          });
          el.addEventListener(
            'wheel',
            stepwiseScroll(
              e => {
                if (pvIndex === null) return; // should never be true, just for type inference
                if (e.deltaY < 0 && pvIndex > 0) pvIndex -= 1;
                else if (e.deltaY > 0 && pvIndex < pvMoves.length - 1) pvIndex += 1;
                const pvBoard = pvMoves[pvIndex];
                if (pvBoard) {
                  const [fen, uci] = pvBoard.split('|');
                  ceval.setPvBoard({ fen, uci });
                }
              },
              () => pvIndex === null,
              true,
            ),
          );
          el.addEventListener('mouseout', () => setHovering(ceval, null));
          el.addEventListener('mouseleave', resetPvIndexAndBoard);
          checkHover(el, ceval);
        }),
        postpatch: (_, vnode) => !isTouchDevice() && checkHover(vnode.elm as HTMLElement, ceval),
      },
    },
    [
      Array.from({ length: multiPv }, (_, i) =>
        renderPv(threat, multiPv, ceval.storedShowWdl(), pvs[i], pos.isOk ? pos.value : undefined),
      ),
      renderPvBoard(ctrl),
    ],
  );
}

const MAX_NUM_MOVES = 16;

function renderPv(
  threat: boolean,
  multiPv: number,
  showWdl: boolean,
  pv?: PvData,
  pos?: Position,
): VNode {
  const data: any = {};
  const children: VNode[] = [renderPvWrapToggle()];
  if (pv) {
    if (!threat) data.attrs = { 'data-uci': pv.moves[0] };
    if (multiPv > 1) children.push(hl('strong', defined(pv.mate) ? '#' + pv.mate : renderEval(pv.cp!)));
    if (multiPv > 1 && showWdl && pv.wdl) children.push(renderWdl(pv.wdl));
    if (pos) children.push(...renderPvMoves(pos.clone(), pv.moves.slice(0, MAX_NUM_MOVES)));
  }
  return div('.pv.pv--nowrap', data, children);
}

function renderPvWrapToggle(): VNode {
  const toggle = (el: HTMLElement, e: Event) => {
    e.stopPropagation();
    $(el).closest('.pv').toggleClass('pv--nowrap');
  };
  return button('.pv-wrap-toggle', {
    hook: onInsert(el => {
      el.addEventListener('touchstart', e => {
        e.preventDefault();
        toggle(el, e);
      });
      el.addEventListener('mousedown', e => toggle(el, e));
    }),
  });
}

function renderPvMoves(pos: Position, pv: Uci[]): VNode[] {
  const vnodes: VNode[] = [];
  let key = makeBoardFen(pos.board);
  for (let i = 0; i < pv.length; i++) {
    let text;
    if (pos.turn === 'white') text = `${pos.fullmoves}.`;
    else if (i === 0) text = `${pos.fullmoves}...`;
    if (text) vnodes.push(span({ key: text }, text));
    const uci = pv[i];
    const san = makeSanAndPlay(pos, parseUci(uci)!);
    const fen = makeBoardFen(pos.board); // Chessground uses only board fen
    if (san === '--') break;
    key += '|' + uci;
    vnodes.push(span('.pv-san', { key, 'data-move-index': i, 'data-board': `${fen}|${uci}` }, san));
  }
  return vnodes;
}

function loadingText(ctrl: CevalHandler): string {
  const d = ctrl.ceval.download;
  return d?.total
    ? `Downloaded ${Math.round((d.bytes * 100) / d.total)}% of ${Math.round(d.total / 1000 / 1000)}MB`
    : i18n.site.loadingEngine;
}
