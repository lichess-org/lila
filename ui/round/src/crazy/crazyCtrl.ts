import { cancel as cancelDrag, dragNewPiece } from '@lichess-org/chessground/drag';
import { cancelDropMode, drop, setDropMode } from '@lichess-org/chessground/drop';
import type { MouchEvent } from '@lichess-org/chessground/types';
import { eventPosition } from '@lichess-org/chessground/util';

import { isPlayerTurn } from 'lib/game';
import { MoveEvent } from 'lib/prefs';
import { pubsub } from 'lib/pubsub';
import { storage } from 'lib/storage';

import type RoundController from '../ctrl';
import type { RoundData } from '../interfaces';

export const pieceRoles: Exclude<Role, 'king'>[] = ['pawn', 'knight', 'bishop', 'rook', 'queen'];

export function pocketPress(ctrl: RoundController, e: MouchEvent): void {
  if ((e.button !== undefined && e.button !== 0) || (e.touches && e.touches.length !== 1)) return;
  if (ctrl.replaying() || !ctrl.isPlaying() || ctrl.toSubmit) return;
  const el = e.target as HTMLElement;
  const role = el.getAttribute('data-role') as (typeof pieceRoles)[number];
  const color = ctrl.data.player.color;
  const start = eventPosition(e);
  if (!role || el.getAttribute('data-color') !== color || Number(el.getAttribute('data-nb')) < 1 || !start)
    return;

  e.stopPropagation();
  e.preventDefault();
  const ground = ctrl.chessground;
  const state = ground.state;
  dragNewPiece(state, { color, role }, e);
  if (ctrl.data.pref.moveEvent === MoveEvent.Drag) return;

  const selected = ctrl.selectedPocketPiece;
  const touch = e.touches?.[0];
  const gesture = new AbortController();
  const options = { capture: true, signal: gesture.signal };
  let dragged = false;
  const track = (x: number, y: number) => {
    dragged ||= Math.hypot(x - start[0], y - start[1]) >= state.draggable.distance;
  };

  ctrl.selectedPocketPiece = undefined;
  ctrl.redraw();

  function finish(x: number, y: number) {
    gesture.abort();
    track(x, y);
    if (dragged || state.draggable.current?.originTarget !== el) return;
    cancelDrag(state);
    if (ctrl.replaying() || !ctrl.isPlaying() || ctrl.toSubmit) return;

    const cancelQueuedDrop = state.predroppable.current?.role === role;
    ground.cancelPremove();
    ground.cancelPredrop();
    if (selected !== role && !cancelQueuedDrop) ctrl.selectedPocketPiece = role;
    ctrl.redraw();
  }

  if (touch) {
    document.addEventListener(
      'touchmove',
      event => {
        const current = Array.from(event.touches).find(t => t.identifier === touch.identifier);
        if (current) track(current.clientX, current.clientY);
      },
      options,
    );
    document.addEventListener(
      'touchend',
      event => {
        const ended = Array.from(event.changedTouches).find(t => t.identifier === touch.identifier);
        if (ended) finish(ended.clientX, ended.clientY);
      },
      options,
    );
    document.addEventListener(
      'touchcancel',
      () => {
        gesture.abort();
        cancelDrag(state);
      },
      options,
    );
  } else {
    document.addEventListener('mousemove', event => track(event.clientX, event.clientY), options);
    document.addEventListener(
      'mouseup',
      event => {
        if (event.button === 0) finish(event.clientX, event.clientY);
      },
      options,
    );
  }
  window.addEventListener(
    'blur',
    () => {
      gesture.abort();
      cancelDrag(state);
    },
    options,
  );
}

export function pocketDrop(ctrl: RoundController, e: MouchEvent): void {
  const role = ctrl.selectedPocketPiece;
  if (ctrl.data.pref.moveEvent === MoveEvent.Drag) return;
  if (!role || crazyKeys.length || ctrl.replaying() || !ctrl.isPlaying() || ctrl.toSubmit) return;
  if (e.shiftKey || (e.button !== undefined && e.button !== 0) || (e.touches && e.touches.length !== 1))
    return;

  const ground = ctrl.chessground;
  const state = ground.state;
  const color = ctrl.data.player.color;
  const position = eventPosition(e);
  const square = position && ground.getKeyAtDomPos(position);
  const count = ctrl.stepAt(ctrl.ply).crazy?.pockets[color === 'white' ? 0 : 1][role];
  if (!count || (square && state.pieces.get(square)?.color === color)) {
    ctrl.selectedPocketPiece = undefined;
    ctrl.redraw();
    return;
  }

  e.preventDefault();
  e.stopImmediatePropagation();
  ctrl.selectedPocketPiece = undefined;
  setDropMode(state, { color, role });
  drop(state, e);
  cancelDropMode(state);
  ctrl.redraw();
}

let dropWithKey = false;
let dropWithDrag = false;
let mouseIconsLoaded = false;

export function valid(data: RoundData, role: Role, key: Key): boolean {
  if (crazyKeys.length === 0) dropWithDrag = true;
  else {
    dropWithKey = true;
    if (!mouseIconsLoaded) preloadMouseIcons(data);
  }

  if (!isPlayerTurn(data)) return false;

  if (role === 'pawn' && (key[1] === '1' || key[1] === '8')) return false;

  const dropStr = data.possibleDrops;

  if (typeof dropStr === 'undefined' || dropStr === null) return true;

  const drops = dropStr.match(/.{2}/g);

  return !!drops?.includes(key);
}

export function onEnd(): void {
  const store = storage.make('crazyKeyHist');
  if (dropWithKey) store.set(10);
  else if (dropWithDrag) {
    const cur = parseInt(store.get()!);
    if (cur > 0 && cur <= 10) store.set(cur - 1);
    else if (cur !== 0) store.set(3);
  }
}

export const crazyKeys: Array<number> = [];

export function init(ctrl: RoundController): void {
  const k = site.mousetrap;

  let activeCursor: string | undefined;

  const setDrop = () => {
    if (activeCursor) document.body.classList.remove(activeCursor);
    if (crazyKeys.length > 0) {
      const role = pieceRoles[crazyKeys[crazyKeys.length - 1] - 1];
      const color = ctrl.data.player.color;
      const crazyData = ctrl.data.crazyhouse;
      if (!crazyData) return;

      const nb = crazyData.pockets[color === 'white' ? 0 : 1][role];
      setDropMode(ctrl.chessground.state, nb ? { color, role } : undefined);
      activeCursor = `cursor-${color}-${role}`;
      document.body.classList.add(activeCursor);
    } else {
      cancelDropMode(ctrl.chessground.state);
      activeCursor = undefined;
    }
  };

  // This case is needed if the pocket piece becomes available while
  // the corresponding drop key is active.
  //
  // When the drop key is first pressed, the cursor will change, but
  // chessground.setDropMove(state, undefined) is called, which means
  // clicks on the board will not drop a piece.
  // If the piece becomes available, we call into chessground again.
  pubsub.on('ply', () => {
    if (crazyKeys.length > 0) setDrop();
  });

  for (let i = 1; i <= 5; i++) {
    const iStr = i.toString();
    k.bind(iStr, () => {
      if (!crazyKeys.includes(i)) {
        crazyKeys.push(i);
        if (ctrl.selectedPocketPiece) {
          ctrl.selectedPocketPiece = undefined;
          ctrl.redraw();
        }
        setDrop();
      }
    }).bind(
      iStr,
      () => {
        const idx = crazyKeys.indexOf(i);
        if (idx !== -1) {
          crazyKeys.splice(idx, 1);
          if (idx === crazyKeys.length) {
            setDrop();
          }
        }
      },
      'keyup',
    );
  }

  const resetKeys = () => {
    if (crazyKeys.length > 0) {
      crazyKeys.length = 0;
      setDrop();
    }
  };

  window.addEventListener('blur', resetKeys);

  // Handle focus on input bars – these will hide keyup events
  window.addEventListener(
    'focus',
    e => {
      if ((e.target as HTMLElement).localName === 'input') resetKeys();
    },
    { capture: true },
  );

  if (storage.get('crazyKeyHist') !== '0') preloadMouseIcons(ctrl.data);
}

// zh keys has unacceptable jank when cursors need to dl,
// so preload when the feature might be used.
// Images are used in _zh.scss, which should be kept in sync.
function preloadMouseIcons(data: RoundData) {
  const colorKey = data.player.color[0];
  for (const pKey of 'PNBRQ') fetch(site.asset.url(`piece/cburnett/${colorKey}${pKey}.svg`));
  mouseIconsLoaded = true;
}
