import { cancel as cancelDrag } from '@lichess-org/chessground/drag';
import { cancelDropMode, drop, setDropMode } from '@lichess-org/chessground/drop';
import type { MouchEvent } from '@lichess-org/chessground/types';
import { eventPosition } from '@lichess-org/chessground/util';

export const pocketRoles = ['pawn', 'knight', 'bishop', 'rook', 'queen'] as const;
export type PocketRole = (typeof pocketRoles)[number];

export function pressPocketPiece(
  ground: CgApi,
  color: Color,
  e: MouchEvent,
  onPress?: (role: PocketRole) => () => void,
): void {
  if ((e.button !== undefined && e.button !== 0) || (e.touches && e.touches.length !== 1)) return;
  const el = e.target as HTMLElement;
  const role = el.getAttribute('data-role') as PocketRole;
  const start = eventPosition(e);
  if (!role || el.getAttribute('data-color') !== color || Number(el.getAttribute('data-nb')) < 1 || !start)
    return;

  e.stopPropagation();
  e.preventDefault();
  const state = ground.state;
  ground.dragNewPiece({ color, role }, e);
  if (!onPress) return;

  const tap = onPress(role);
  const touch = e.touches?.[0];
  const gesture = new AbortController();
  const options = { capture: true, signal: gesture.signal };
  let dragged = false;
  const track = (x: number, y: number) => {
    dragged ||= Math.hypot(x - start[0], y - start[1]) >= state.draggable.distance;
  };

  function finish(x: number, y: number) {
    gesture.abort();
    track(x, y);
    if (dragged || state.draggable.current?.originTarget !== el) return;
    cancelDrag(state);
    tap();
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

export function placePocketPiece(ground: CgApi, piece: Piece, e: MouchEvent, clear: () => void): void {
  if (e.shiftKey || (e.button !== undefined && e.button !== 0) || (e.touches && e.touches.length !== 1))
    return;
  const position = eventPosition(e);
  const square = position && ground.getKeyAtDomPos(position);
  if (!square) return;
  clear();
  // Let Chessground handle the original press when switching to a board piece.
  if (ground.state.pieces.get(square)?.color === piece.color) return;

  e.preventDefault();
  e.stopImmediatePropagation();
  setDropMode(ground.state, piece);
  drop(ground.state, e);
  cancelDropMode(ground.state);
}
