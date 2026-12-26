import type { DrawModifiers, DrawShape } from '@lichess-org/chessground/draw';
import { opposite } from '@lichess-org/chessground/util';
import { between, ray, knightAttacks } from 'chessops/attacks';
import { parseFen } from 'chessops/fen';
import { isDrop, type Square } from 'chessops/types';
import { parseUci, makeSquare } from 'chessops/util';

import { winningChances } from 'lib/ceval';
import { fenColor } from 'lib/game';
import { isUci } from 'lib/game/chess';
import { endgameShapesForNode } from 'lib/game/endgame';
import { annotationShapes, analysisGlyphs } from 'lib/game/glyphs';
import { kingCastleUci } from 'lib/game/kingCastleUci';
import { last } from 'lib/tree/ops';
import type { ServerEval, TreeNode } from 'lib/tree/types';

import type AnalyseCtrl from './ctrl';
import { tagsResult } from './study/studyTags';

const pieceDrop = (key: Key, role: Role, color: Color): DrawShape => ({
  orig: key,
  piece: {
    color,
    role,
    scale: 0.8,
  },
  brush: 'green',
});

const MAX_MANEUVER_ARROWS = 3;

// point castling arrows at the square the user would move the king to
export const arrowUci = (ctrl: AnalyseCtrl, uci?: Uci, fen: FEN = ctrl.node.fen): Uci | undefined =>
  uci && !ctrl.data.pref.rookCastle ? kingCastleUci(fen, uci) : uci;

function interferingArrow(from: Square, to: Square, occupied: Uint8Array): boolean {
  if (from === to) return true; // Ignore null moves
  occupied[from] = 1;

  // Knight: check only the destination
  if (knightAttacks(from).has(to)) {
    if (occupied[to]) return true;
    occupied[to] = 1;
    return false;
  }

  // Sliding piece: check every square along the path
  const line = ray(from, to);
  if (line.has(to)) {
    for (const sq of between(from, to)) {
      if (occupied[sq]) return true;
      occupied[sq] = 1;
    }
    if (occupied[to]) return true;
    occupied[to] = 1;
    return false;
  }

  return true;
}

function drawManeuver(ctrl: AnalyseCtrl, color: Color, moves: Uci[], brush: string, shapes: DrawShape[]) {
  if (ctrl.settings.showManeuverMoveArrows) {
    const maxPairs = Math.min(moves.length, MAX_MANEUVER_ARROWS * 2);
    const occupied = new Uint8Array(64);

    for (let i = 0; i < maxPairs; i += 2) {
      const uci = moves[i];
      const move = parseUci(uci);
      if (!move) break;

      if (i > 0) {
        const prevMove = parseUci(moves[i - 2])!;
        if (prevMove.to !== (isDrop(move) ? -1 : move.from)) break;
      }

      if (isDrop(move)) {
        if (occupied[move.to]) break;
        occupied[move.to] = 1;
      } else if (interferingArrow(move.from, move.to, occupied)) break;

      // only the first move is played from the current position
      makeShapesFromUci(color, brush, i === 0 ? arrowUci(ctrl, uci) : uci).forEach(s => shapes.push(s));
    }
  } else if (moves[0]) makeShapesFromUci(color, brush, arrowUci(ctrl, moves[0])).forEach(s => shapes.push(s));
}

export function makeShapesFromUci(
  color: Color,
  brush: string,
  uci?: Uci,
  modifiers?: DrawModifiers,
): DrawShape[] {
  if (!uci || uci === 'Current Position') return [];
  const move = parseUci(uci)!;
  const to = makeSquare(move.to);
  if (isDrop(move)) return [{ orig: to, brush, modifiers }, pieceDrop(to, move.role, color)];

  const shapes: DrawShape[] = [{ orig: makeSquare(move.from), dest: to, brush, modifiers }];
  if (move.promotion) shapes.push(pieceDrop(to, move.promotion, color));
  return shapes;
}

export function compute(ctrl: AnalyseCtrl): DrawShape[] {
  const { node } = ctrl;
  const color = fenColor(node.fen);
  const rcolor = opposite(color);
  if (ctrl.practice) {
    const hovering = ctrl.practice.hovering();
    if (hovering) return makeShapesFromUci(color, 'green', arrowUci(ctrl, hovering.uci));
    const hint = ctrl.practice.hinting();
    if (hint) {
      if (hint.mode === 'move') return makeShapesFromUci(color, 'paleBlue', arrowUci(ctrl, hint.uci));
      else
        return [
          {
            orig: (hint.uci[1] === '@' ? hint.uci.slice(2, 4) : hint.uci.slice(0, 2)) as Key,
            brush: 'paleBlue',
          },
        ];
    }
    return [];
  }
  const { eval: nEval = {} as Partial<ServerEval>, fen: nFen, ceval: nCeval, threat: nThreat } = node;
  let hovering = ctrl.explorer.hovering();

  if (!hovering || hovering.fen !== nFen) {
    ctrl.explorer.hovering(null);
    hovering = ctrl.ceval.hovering();
  }

  let shapes: DrawShape[] = [];

  const isLastMainline =
    ctrl.gamePath === undefined ? node === last(ctrl.mainline) : ctrl.path === ctrl.gamePath;
  const isTerminalVariation = node.children.length === 0 && node.dests().size === 0 && !node.drops()?.length;

  if (isLastMainline || isTerminalVariation) {
    const [winner, status] = ctrl.study
      ? tagsResult(ctrl.study.data.chapter.tags)
      : [ctrl.data.game.winner, ctrl.data.game.status.name];
    shapes.push(...endgameShapesForNode(node, winner, status));
  }
  let badNode: TreeNode | undefined;
  if ((badNode = ctrl.retro?.showBadNode()) && badNode.uci) {
    return makeShapesFromUci(color, 'paleRed', arrowUci(ctrl, badNode.uci), { lineWidth: 8 });
  }
  if (hovering?.fen === nFen)
    shapes = shapes.concat(makeShapesFromUci(color, 'paleBlue', arrowUci(ctrl, hovering.uci)));
  if (hovering?.uci) ctrl.fork.hover(hovering.uci);

  if (ctrl.isCevalAllowed() && ctrl.showBestMoveArrows() && ctrl.showEvaluation()) {
    if (nEval.best && isUci(nEval.best)) {
      // the best move was to be played from the previous position
      const best = arrowUci(ctrl, nEval.best, ctrl.nodeList[ctrl.nodeList.length - 2]?.fen);
      shapes = shapes.concat(makeShapesFromUci(rcolor, 'paleGreen', best));
    }
    if (!hovering && ctrl.ceval.search.multiPv) {
      const bestPvMoves = nCeval && ctrl.cevalEnabled() ? nCeval.pvs[0]?.moves : undefined;
      const nextBest = bestPvMoves?.[0] || ctrl.nextNodeBest();

      if (nextBest) {
        drawManeuver(ctrl, color, bestPvMoves || [nextBest], 'paleBlue', shapes);
      }

      if (nCeval?.pvs[1] && !(ctrl.threatMode() && nThreat && nThreat.pvs.length > 2)) {
        nCeval.pvs.forEach(pv => {
          if (pv.moves[0] === nextBest) return;
          const shift = winningChances.povDiff(color, nCeval.pvs[0], pv);
          if (shift >= 0 && shift < 0.2) {
            shapes.push(
              ...makeShapesFromUci(color, 'paleGrey', arrowUci(ctrl, pv.moves[0]), {
                lineWidth: Math.round(12 - shift * 50), // 12 to 2
              }),
            );
          }
        });
      }
    }
  }
  if (ctrl.isCevalAllowed() && ctrl.threatMode() && nThreat) {
    const [pv0, ...pv1s] = nThreat.pvs;
    const brush = pv1s.length > 0 ? 'paleRed' : 'red';

    drawManeuver(ctrl, rcolor, pv0.moves, brush, shapes);

    pv1s.forEach(pv => {
      const shift = winningChances.povDiff(rcolor, pv0, pv);
      if (shift >= 0 && shift < 0.2) {
        shapes = shapes.concat(
          makeShapesFromUci(rcolor, 'paleRed', arrowUci(ctrl, pv.moves[0]), {
            lineWidth: Math.round(11 - shift * 45), // 11 to 2
          }),
        );
      }
    });
  }
  if (ctrl.showMoveAnnotations()) {
    const glyphs = ctrl.visibleGlyphs();
    const liveGlyph = ctrl.liveAnnotate?.get(ctrl.path);
    if (liveGlyph && ctrl.settings.showLiveAnnotations && !glyphs.some(g => g.id <= 6))
      glyphs.push(liveGlyph);
    shapes = shapes.concat(annotationShapes({ ...ctrl.node, glyphs }, shapes));
  }
  if (ctrl.showVariationArrows()) hiliteVariations(ctrl, shapes);

  if (ctrl.isCevalAllowed()) {
    const parsed = parseFen(nFen);
    if ('error' in parsed) return shapes;
    const { board, epSquare, castlingRights } = parsed.value;

    const addAnalysis = (orig: Key, type: keyof typeof analysisGlyphs) => {
      const idx = shapes.filter(s => s.orig === orig && s.customSvg).length;
      shapes.push({
        orig,
        customSvg: { html: analysisGlyphs[type](idx) },
      });
    };

    if (ctrl.motifEnabled()) {
      const motifs = ctrl.motif.detect(ctrl.node.fen, board, epSquare, castlingRights);
      motifs.pins.forEach(p => addAnalysis(makeSquare(p.pinned), 'pin'));
      motifs.undefended.forEach(u => addAnalysis(makeSquare(u.square), 'undefended'));
      motifs.checkable.forEach(s => addAnalysis(makeSquare(s.king), 'checkable'));
      motifs.trapped.forEach(t => addAnalysis(makeSquare(t.square), 'trapped'));
    }
  }

  return shapes;
}

function hiliteVariations(ctrl: AnalyseCtrl, autoShapes: DrawShape[]) {
  const visible = ctrl.visibleChildren();
  if (visible.length < 2) return;

  const chap = ctrl.study?.data.chapter;
  const isGamebookEditor = chap?.gamebook && !ctrl.study?.gamebookPlay;
  for (const [i, node] of visible.entries()) {
    const uci = arrowUci(ctrl, node.uci);
    const existing = autoShapes.find(s => s.orig + s.dest === uci);
    if (existing) existing.modifiers = { hilite: i === ctrl.fork.selectedIndex ? 'white' : undefined };
    else {
      const move = parseUci(node.uci ?? '');
      const hilite = i === ctrl.fork.selectedIndex ? '#3291ff' : move && isDrop(move) ? undefined : '#aaa';
      const shapes = makeShapesFromUci(
        ctrl.turnColor(),
        !isGamebookEditor ? 'variation' : i === 0 ? 'paleGreen' : 'paleRed',
        uci,
        { hilite },
      ).map(s => ({ ...s, below: true }));
      autoShapes.push(...shapes);
    }
  }
}
