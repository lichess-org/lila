import { opposite } from '@lichess-org/chessground/util';

import { isEmpty, type Prop, prop } from 'lib';
import { api } from 'lib/api';
import { winningChances } from 'lib/ceval';
import { path as treePath } from 'lib/tree/tree';
import type { TreeNode } from 'lib/tree/types';

import type AnalyseCtrl from '../ctrl';
import type { OpeningData } from '../explorer/interfaces';
import { evalSwings } from '../nodeFinder';

export interface RetroCtrl {
  isSolving(): boolean;
  current: Prop<Retrospection | null>;
  feedback: Prop<Feedback>;
  color: Color;
  isPlySolved(ply: Ply): boolean;
  onJump(): void;
  jumpToNext(): void;
  skip(): void;
  viewSolution(): void;
  hideComputerLine(node: TreeNode): boolean;
  showBadNode(): TreeNode | undefined;
  onCeval(): void;
  onMergeAnalysisData(): void;
  completion(): [number, number];
  reset(): void;
  hasMissed(): boolean;
  retryMissed(): void;
  flip(): void;
  preventGoingToNextMove(): boolean;
  close(): void;
  node(): TreeNode;
  redraw: Redraw;
  forceCeval(): boolean;
}

interface NodeWithPath {
  node: TreeNode;
  path: string;
}

interface Retrospection {
  fault: NodeWithPath;
  prev: NodeWithPath;
  solution: NodeWithPath;
  openingUcis: Uci[];
}

type Feedback = 'find' | 'eval' | 'win' | 'fail' | 'view' | 'offTrack';

export function make(root: AnalyseCtrl, color: Color): RetroCtrl {
  const game = root.data.game;
  let candidateNodes: TreeNode[] = [];
  const explorerCancelPlies: number[] = [];
  let solvedPlies: number[] = [];
  let missedPlies: number[] = []; // solution viewed or skipped
  let solvedBeforeRetry = 0; // left out of the progress count while retrying missed mistakes
  const current = prop<Retrospection | null>(null);
  const feedback = prop<Feedback>('find');

  function safeRedraw() {
    if (!site.blindMode) root.redraw();
  }

  // TODO these functions return false positives for variation plies.
  const isPlySolved = (ply: Ply): boolean => solvedPlies.includes(ply);
  const isPlyLearnCandidate = (ply: Ply): boolean => candidateNodes.some(n => n.ply === ply);

  function findNextNode(): TreeNode | undefined {
    const colorModulo = color === 'white' ? 1 : 0;
    candidateNodes = evalSwings(
      root.mainline,
      n => n.ply % 2 === colorModulo && !explorerCancelPlies.includes(n.ply),
    );
    return candidateNodes.find(n => !isPlySolved(n.ply));
  }

  function jumpToNext(): void {
    feedback('find');
    const node = findNextNode();
    if (!node) {
      current(null);
      return safeRedraw();
    }
    const fault = {
      node,
      path: root.mainlinePlyToPath(node.ply),
    };
    const prevPath = treePath.init(fault.path);
    const prev = {
      node: root.tree.nodeAtPath(prevPath),
      path: prevPath,
    };
    const solutionNode = prev.node.children.find(n => !!n.comp)!;
    current({
      fault,
      prev,
      solution: {
        node: solutionNode,
        path: prevPath + solutionNode.id,
      },
      openingUcis: [],
    });
    // fetch opening explorer moves
    if (
      game.variant.key === 'standard' &&
      game.division &&
      (!game.division.middle || fault.node.ply < game.division.middle)
    ) {
      root.explorer
        .fetchMasterOpening(prev.node.fen)
        .then((res: OpeningData) => {
          const cur = current()!;
          const ucis: Uci[] = [];
          res.moves.forEach(m => {
            if (m.white + m.draws + m.black > 1) ucis.push(m.uci);
          });
          if (ucis.includes(fault.node.uci!)) {
            explorerCancelPlies.push(fault.node.ply);
            setTimeout(jumpToNext, 100);
          } else {
            cur.openingUcis = ucis;
            current(cur);
          }
        })
        .catch(() => {});
    }
    root.userJump(prev.path);
    safeRedraw();
  }

  function onJump(): void {
    const node = root.node;
    const fb = feedback();
    const cur = current();
    if (!cur) return;
    if (
      (fb === 'eval' && cur.fault.node.ply !== node.ply) ||
      (fb === 'offTrack' && cur.prev.path === root.path)
    ) {
      feedback('find');
      root.setAutoShapes();
      return;
    }
    if (isSolving() && cur.fault.node.ply === node.ply) {
      if (cur.openingUcis.includes(node.uci!) || node.san?.endsWith('#') || node.comp) onWin(); // found in opening explorer, checkmate ends the game, or comp solution line
      else if (node.eval) onFail(); // the move that was played in the game
      else {
        feedback('eval');
        checkCeval();
      }
    } else if (isSolving() && cur.prev.path !== root.path) feedback('offTrack');
    root.setAutoShapes();
  }

  const isCevalReady = (node: TreeNode): boolean => {
    if (!node.ceval) return false;
    return (
      api.overrides.learnFromMistakesEvalReady?.(structuredClone(node.ceval)) ??
      Boolean(node.ceval.bestmove || node.ceval.nodes >= 1_000_000 || (node.ceval.millis ?? 0) > 3000)
    );
  };

  function checkCeval(): void {
    const node = root.node;
    const cur = current();
    if (!cur || feedback() !== 'eval' || cur.fault.node.ply !== node.ply) return;
    if (isCevalReady(node)) {
      const diff = winningChances.povDiff(color, node.ceval!, cur.prev.node.eval!);
      if (diff > -0.04) onWin();
      else onFail();
    }
  }

  function onWin(): void {
    solveCurrent();
    if (site.blindMode) jumpToNext();
    feedback('win');
    safeRedraw();
  }

  function onFail(): void {
    feedback('fail');
    const bad = {
      node: root.node,
      path: root.path,
    };
    root.userJump(current()!.prev.path);
    if (!root.tree.pathIsMainline(bad.path) && isEmpty(bad.node.children)) root.tree.deleteNodeAt(bad.path);
    safeRedraw();
  }

  function viewSolution() {
    feedback('view');
    root.userJump(current()!.solution.path);
    missCurrent();
  }

  function skip() {
    missCurrent();
    jumpToNext();
  }

  function solveCurrent() {
    if (current()) solvedPlies.push(current()!.fault.node.ply);
  }

  function missCurrent() {
    if (current()) missedPlies.push(current()!.fault.node.ply);
    solveCurrent();
  }

  const isPlyMissed = (ply: Ply): boolean => missedPlies.includes(ply);

  const hideComputerLine = (node: TreeNode): boolean =>
    isPlyLearnCandidate(node.ply) && !isPlySolved(node.ply);

  function showBadNode(): TreeNode | undefined {
    const cur = current();
    return cur && isSolving() && cur.prev.path === root.path ? cur.fault.node : undefined;
  }

  const isSolving = (): boolean => ['find', 'fail'].includes(feedback());

  jumpToNext();

  function onMergeAnalysisData() {
    if (isSolving() && !current()) jumpToNext();
  }

  return {
    current,
    color,
    isPlySolved,
    onJump,
    jumpToNext,
    skip,
    viewSolution,
    hideComputerLine,
    showBadNode,
    onCeval: checkCeval,
    onMergeAnalysisData,
    feedback,
    isSolving,
    completion: () => [solvedPlies.length - solvedBeforeRetry, candidateNodes.length - solvedBeforeRetry],
    reset() {
      solvedPlies = [];
      missedPlies = [];
      solvedBeforeRetry = 0;
      jumpToNext();
    },
    hasMissed: () => candidateNodes.some(n => isPlyMissed(n.ply)),
    retryMissed() {
      solvedPlies = candidateNodes.map(n => n.ply).filter(ply => !isPlyMissed(ply));
      solvedBeforeRetry = solvedPlies.length;
      missedPlies = [];
      jumpToNext();
    },
    flip() {
      if (root.data.game.variant.key !== 'racingKings') root.flip();
      else {
        root.retro = make(root, opposite(color));
        safeRedraw();
      }
    },
    preventGoingToNextMove: () => {
      const cur = current();
      return isSolving() && !!cur && root.path === cur.prev.path;
    },
    close: root.toggleRetro,
    node: () => root.node,
    redraw: root.redraw,
    forceCeval: () => feedback() === 'eval',
  };
}
