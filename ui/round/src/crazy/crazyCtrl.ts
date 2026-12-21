import { dragNewPiece } from '@lichess-org/chessground/drag';
import { setDropMode, cancelDropMode } from '@lichess-org/chessground/drop';
import type { MouchEvent } from '@lichess-org/chessground/types';

import { isPlayerTurn } from 'lib/game';
import { pubsub } from 'lib/pubsub';
import { storage } from 'lib/storage';

import type RoundController from '../ctrl';
import type { RoundData } from '../interfaces';

export const pieceRoles: Exclude<Role, 'king'>[] = ['pawn', 'knight', 'bishop', 'rook', 'queen'];

type PocketPiece = { color: Color; role: Role };

let activeCursor: string | undefined;
// the piece armed by a plain click on the pocket, as opposed to a held number key
let clickDropPiece: PocketPiece | undefined;

function setCursor(cursor?: string) {
  if (activeCursor) document.body.classList.remove(activeCursor);
  activeCursor = cursor;
  if (cursor) document.body.classList.add(cursor);
}

function armDrop(ctrl: RoundController, piece?: PocketPiece) {
  setDropMode(ctrl.chessground.state, piece);
  setCursor(piece && `cursor-${piece.color}-${piece.role}`);
}

function disarmDrop(ctrl: RoundController) {
  cancelDropMode(ctrl.chessground.state);
  setCursor(undefined);
}

function eventPos(e: MouchEvent): [number, number] | undefined {
  const touch = e.touches?.[0];
  if (touch) return [touch.clientX, touch.clientY];
  if (typeof e.clientX === 'number' && typeof e.clientY === 'number') return [e.clientX, e.clientY];
  return undefined;
}

// A plain click (no movement) arms drop mode on this piece, so the next click on the
// board drops it there - matching lishogi.org/pychess.org pocket behavior. An actual
// drag (movement past the board's own drag threshold) falls back to the previous
// drag-and-drop behavior.
export function drag(ctrl: RoundController, e: MouchEvent): void {
  if (e.button !== undefined && e.button !== 0) return; // only touch or left click
  if (ctrl.replaying() || !ctrl.isPlaying()) return;
  const el = e.target as HTMLElement;
  const role = el.getAttribute('data-role') as Role;
  const color = el.getAttribute('data-color') as Color;
  const number = el.getAttribute('data-nb');
  if (!role || !color || number === '0') return;
  e.stopPropagation();
  e.preventDefault();

  if (clickDropPiece && clickDropPiece.color === color && clickDropPiece.role === role) {
    clickDropPiece = undefined;
    disarmDrop(ctrl);
    return;
  }

  const start = eventPos(e);
  const threshold = ctrl.chessground.state.draggable.distance || 3;
  let moved = false;

  const unbind = () => {
    document.removeEventListener('mousemove', onMove as EventListener);
    document.removeEventListener('touchmove', onMove as EventListener);
    document.removeEventListener('mouseup', onUp);
    document.removeEventListener('touchend', onUp);
  };
  const onMove = (moveEv: MouchEvent) => {
    const pos = eventPos(moveEv);
    if (!start || !pos) return;
    const dx = pos[0] - start[0];
    const dy = pos[1] - start[1];
    if (dx * dx + dy * dy < threshold * threshold) return;
    moved = true;
    unbind();
    dragNewPiece(ctrl.chessground.state, { color, role }, moveEv);
  };
  const onUp = () => {
    unbind();
    if (!moved) {
      clickDropPiece = { color, role };
      armDrop(ctrl, clickDropPiece);
    }
  };
  document.addEventListener('mousemove', onMove as EventListener);
  document.addEventListener('touchmove', onMove as EventListener);
  document.addEventListener('mouseup', onUp);
  document.addEventListener('touchend', onUp);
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

  const setDrop = () => {
    if (crazyKeys.length > 0) {
      const role = pieceRoles[crazyKeys[crazyKeys.length - 1] - 1];
      const color = ctrl.data.player.color;
      const crazyData = ctrl.data.crazyhouse;
      if (!crazyData) return;

      const nb = crazyData.pockets[color === 'white' ? 0 : 1][role];
      armDrop(ctrl, nb ? { color, role } : undefined);
    } else if (!clickDropPiece) disarmDrop(ctrl);
  };

  // This case is needed if the pocket piece becomes available while
  // the corresponding drop key is active.
  //
  // When the drop key is first pressed, the cursor will change, but
  // chessground.setDropMove(state, undefined) is called, which means
  // clicks on the board will not drop a piece.
  // If the piece becomes available, we call into chessground again.
  //
  // A piece armed by a plain click has no keyup to disarm it, so clear it
  // once a ply has happened (either it was just dropped, or the position
  // moved on and the click-armed piece should not stay valid).
  pubsub.on('ply', () => {
    if (crazyKeys.length > 0) setDrop();
    else if (clickDropPiece) {
      clickDropPiece = undefined;
      disarmDrop(ctrl);
    }
  });

  for (let i = 1; i <= 5; i++) {
    const iStr = i.toString();
    k.bind(iStr, () => {
      if (!crazyKeys.includes(i)) {
        crazyKeys.push(i);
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
