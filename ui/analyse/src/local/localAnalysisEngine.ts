import * as co from 'chessops';
import { lichessRules } from 'chessops/compat';
import { setupPosition } from 'chessops/variant';

import { randomId } from 'lib/algo';
import type { CustomCeval } from 'lib/ceval/types';
import { mainlineNodeList, structuredCloneLite } from 'lib/tree/ops';
import * as treePath from 'lib/tree/path';
import type { ClientEval, Glyph, TreeNodeLite, TreePath } from 'lib/tree/types';

import AnalyseCtrl from '../ctrl';
import type { AnalysisUpdate, AnalysisMeta, Division } from '../interfaces';

// modules/tree/.../Analysis.scala
export interface ServerAnalysisDocument {
  id: string;
  studyId?: string;
  initialEval?: ServerEvalScore;
  infos: { ply: Ply; eval: ServerEvalScore & { best?: Uci }; variation: San[] }[];
  startPly: Ply;
  date: Date;
}

type ServerEvalScore = EvalScore & { mateGiven?: boolean };

export interface LocalAnalysisResult {
  localUpdate: AnalysisUpdate;
  serverDocument: ServerAnalysisDocument;
}

export class LocalAnalysisEngine {
  readonly nodes: TreeNodeLite[];
  busy = false;

  private readonly path: TreePath;
  private nodeIndex: number;
  private nodesSearched = 0;
  private finishNode: (error?: 'cancelled') => void = () => {};

  constructor(private readonly ctrl: AnalyseCtrl) {
    const mainline = mainlineNodeList(structuredCloneLite(this.ctrl.tree.root));
    // moves added after the end of the game are not part of it
    const gamePath = this.ctrl.gamePath;
    this.nodes = gamePath === undefined ? mainline : mainline.slice(0, treePath.size(gamePath) + 1);
    this.nodeIndex = this.nodes.length - 1;
    for (const [i, node] of this.nodes.entries()) {
      node.eval = node.ceval = undefined;
      node.comments = undefined;
      node.glyphs = undefined;
      node.children = [this.nodes[i + 1]].filter(Boolean);
    }
    this.path = this.nodes.map(n => n.id).join('');
  }

  async getDivision(): Promise<Division> {
    const url = this.ctrl.study?.chapterConfigUrl() ?? `/game/export/${this.ctrl.data.game.id}`;
    const rsp = await fetch(`${url}?divisionOnly=1`);
    if (!rsp.ok) throw new Error(`${rsp.status} ${rsp.statusText} ${(await rsp.text()).slice(0, 255)}`);
    return rsp.json();
  }

  async analyse(
    custom: CustomCeval,
    division: Division,
    status: (nodeIndex: number, totalNodes: number, nodesPerMove: number) => void,
  ): Promise<LocalAnalysisResult> {
    try {
      this.busy = true;
      this.ctrl.ceval.reset();
      this.ctrl.initCeval({ emit: this.onEval, custom });
      const update = () => {
        const done = this.nodes.length - this.nodeIndex - 1;
        status(Math.max(0, this.nodeIndex), this.nodes.length, this.nodesSearched / done);
      };
      while (this.isRunning()) {
        update();
        await this.evaluateNode();
      }
      update();
      return this.review(division);
    } finally {
      this.busy = false;
      this.ctrl.initCeval();
      this.ctrl.startCevalIfEnabled();
    }
  }

  readonly stop = () => {
    this.ctrl.ceval.reset();
    this.finishNode(this.isRunning() ? 'cancelled' : undefined);
  };

  private readonly onEval = (ev: ClientEval | undefined): void => {
    if (!ev) return this.stop();
    if (!this.isRunning()) return this.finishNode();
    if (ev.bestmove) {
      this.nodesSearched += ev.nodes;
      this.nodes[this.nodeIndex].eval = {
        cp: ev.cp,
        mate: ev.mate,
        fen: ev.fen,
        knodes: Math.round(ev.nodes / 1000),
        depth: ev.depth,
        pvs: ev.pvs.map(pv => ({ ...pv, moves: pv.moves.join(' ') })),
      };
      this.nodeIndex--;
      this.finishNode();
    }
  };

  private evaluateNode() {
    if (!this.isRunning()) return this.finishNode();

    this.nodes[this.nodeIndex].eval = undefined;
    this.ctrl.ceval.start(
      this.path.slice(0, this.nodeIndex * 2),
      this.nodes.slice(0, this.nodeIndex + 1),
      false,
      this.ctrl.idbTree.id,
    );

    return new Promise<void>((resolve, reject) => {
      this.finishNode = (error?: 'cancelled') => {
        if (error) reject(error);
        else resolve();
      };
    });
  }

  private async review(division: Division): Promise<LocalAnalysisResult> {
    const lines = this.nodes.slice(0, -1).map((parent, i) => {
      const chess = setupPosition(
        lichessRules(this.ctrl.variantKey),
        co.fen.parseFen(parent.fen).unwrap(),
      ).unwrap();
      const ucis = parent.eval!.pvs[0].moves.split(' ').slice(0, 12);
      if (ucis[0] === this.nodes[i + 1].uci) return { ucis: [], sans: [] };
      return {
        ucis,
        sans: ucis.map(uci => co.san.makeSanAndPlay(chess, co.parseUci(uci)!)),
      };
    });
    const nodesPerMove =
      'nodes' in this.ctrl.ceval.search.by
        ? this.ctrl.ceval.search.by.nodes
        : Math.round(
            this.nodes.reduce((sum, node) => sum + (node.eval?.knodes ?? 1000), 0) / this.nodes.length,
          ) * 1000;
    const engine = {
      nodesPerMove,
      version: this.ctrl.ceval.engineVersion!,
    };
    const serverDocument: ServerAnalysisDocument = {
      id: this.ctrl.idbTree.id,
      studyId: this.ctrl.study?.data.id,
      initialEval: serverEvalScore(this.ctrl.variantKey, this.nodes[0]),
      infos: this.nodes.slice(1).map((node, i) => ({
        ply: node.ply,
        eval: { ...serverEvalScore(this.ctrl.variantKey, node), best: lines[i].ucis[0] },
        variation: lines[i].sans,
      })),
      startPly: this.nodes[0].ply,
      date: new Date(),
    };
    const withServerEngine = {
      ...serverDocument,
      engine: {
        ...engine,
        engineVersion: engine.version,
        id: String(this.ctrl.ceval.engines.active()!.id),
      },
    };
    const rsp = await fetch('/analysis/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ analysis: withServerEngine, division, variant: this.ctrl.variantKey }),
    });
    if (!rsp.ok) throw new Error(`${rsp.status} ${rsp.statusText}`);

    const review: Review = await rsp.json();
    review.moves.forEach((move, i) => {
      if (!move.judgment?.comment && !move.judgment?.glyph) {
        serverDocument.infos[i].eval.best = undefined;
        serverDocument.infos[i].variation = [];
        return;
      }
      const [parent, bad] = this.nodes.slice(i, i + 2);
      if (bad.eval) bad.eval.best = lines[i].ucis[0];
      bad.comments = [{ id: randomId().slice(0, 4), by: 'lichess', comp: true, text: move.judgment.comment }];
      bad.glyphs = [{ ...move.judgment.glyph, comp: true }];
      parent.children.push(
        ucisToNodes(
          lines[i].ucis,
          setupPosition(lichessRules(this.ctrl.variantKey), co.fen.parseFen(parent.fen).unwrap()).unwrap(),
          bad.ply,
          { comp: true, clock: bad.clock, eval: undefined },
        )[0],
      );
    });

    return {
      localUpdate: {
        division,
        ch: this.ctrl.study?.data.chapter.id ?? '',
        tree: this.nodes[0],
        analysis: {
          id: this.ctrl.idbTree.id,
          white: review.summary.white,
          black: review.summary.black,
          partial: false,
          engine,
        },
      },
      serverDocument: withServerEngine,
    };
  }

  private isRunning() {
    return this.nodeIndex >= 0;
  }
}

function serverEvalScore(variant: VariantKey, node: TreeNodeLite): ServerEvalScore {
  if (node.eval?.cp !== undefined || node.eval?.mate) return { cp: node.eval.cp, mate: node.eval.mate };
  const pos = setupPosition(lichessRules(variant), co.fen.parseFen(node.fen).unwrap()).unwrap();
  const outcome = pos.outcome();
  if (!outcome) return {};
  return outcome.winner ? { mate: 0, mateGiven: outcome.winner === pos.turn } : { cp: 0 };
}

function ucisToNodes(ucis: Uci[], initial: co.Position, ply: number, props: any): TreeNodeLite[] {
  const nodes: TreeNodeLite[] = [];
  const position = initial.clone();
  for (const [i, uci] of ucis.entries()) {
    const move = co.parseUci(uci)!;
    const san = co.san.makeSanAndPlay(position, move);
    nodes.push({
      id: co.compat.scalachessCharPair(move),
      ply: ply + i,
      fen: co.fen.makeFen(position.toSetup()),
      san,
      uci,
      ...props,
      children: [],
    });
    if (i > 0) nodes[i - 1].children?.push(nodes[i]);
  }
  return nodes;
}

type Review = {
  summary: AnalysisMeta;
  moves: { eval?: number; mate?: number; judgment?: { comment: string; glyph: Glyph } }[];
};
