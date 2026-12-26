import type { MouchEvent } from '@lichess-org/chessground/types';

import { placePocketPiece, pressPocketPiece } from 'lib/crazyhousePocket';
import { MoveEvent } from 'lib/prefs';

import type AnalyseCtrl from '@/ctrl';

export function pocketPress(ctrl: AnalyseCtrl, color: Color, e: MouchEvent): void {
  const ground = ctrl.chessground;
  if (ground.state.movable.color !== color || ctrl.turnColor() !== color) return;
  if (ctrl.data.pref.moveEvent === MoveEvent.Drag) {
    pressPocketPiece(ground, color, e);
    return;
  }
  pressPocketPiece(ground, color, e, role => {
    const node = ctrl.node;
    const selected = ctrl.selectedPocketPiece;
    ctrl.selectedPocketPiece = undefined;
    ctrl.redraw();
    return () => {
      if (ctrl.node !== node || ground.state.movable.color !== color) return;
      ground.cancelPremove();
      if (selected !== role) ctrl.selectedPocketPiece = role;
      ctrl.redraw();
    };
  });
}

export function pocketDrop(ctrl: AnalyseCtrl, e: MouchEvent): void {
  const role = ctrl.selectedPocketPiece;
  if (!role || ctrl.data.pref.moveEvent === MoveEvent.Drag) return;
  const ground = ctrl.chessground;
  const color = ctrl.turnColor();
  const clear = () => {
    ctrl.selectedPocketPiece = undefined;
    ctrl.redraw();
  };
  if (ground.state.movable.color === color && ctrl.node.crazy?.pockets[color === 'white' ? 0 : 1][role])
    placePocketPiece(ground, { color, role }, e, clear);
  else clear();
}

export function valid(chessground: CgApi, possibleDrops: Key[] | undefined, piece: Piece, pos: Key): boolean {
  if (piece.color !== chessground.state.movable.color) return false;
  if (piece.role === 'pawn' && (pos[1] === '1' || pos[1] === '8')) return false;
  return !possibleDrops || possibleDrops.includes(pos);
}
