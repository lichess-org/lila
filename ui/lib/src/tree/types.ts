import type { Result } from '@badrap/result';
import type { Outcome, Position } from 'chessops';

export type TreeNodeId = string;
export type TreePath = string;

// win/draw/loss expectation in permille, from white's point of view
export type Wdl = [win: number, draw: number, loss: number];

interface ClientEvalBase extends EvalScore {
  wdl?: Wdl;
  bestmove?: Uci | '(none)';
  ponder?: Uci;
  fen: FEN;
  depth: number;
  nodes: number;
  pvs: PvData[];
}
export interface CloudEval extends ClientEvalBase {
  cloud: true;
  millis?: undefined;
  engineId?: string;
}
export interface LocalEval extends ClientEvalBase {
  cloud?: false;
  millis: number;
  engineId: string;
}
export type ClientEval = CloudEval | LocalEval;

export interface ServerEval extends EvalScore {
  best?: Uci | '(none)';
  fen: FEN;
  knodes: number;
  depth: number;
  pvs: PvDataServer[];
}

export interface PvDataServer extends EvalScore {
  moves: string;
}

export interface PvData extends EvalScore {
  moves: string[];
  wdl?: Wdl;
}

export interface TablebaseHit {
  winner?: Color;
  best?: Uci;
}

export interface TreeNodeBase {
  // file://./../../tree/src/tree.ts
  id?: TreeNodeId;
  children?: TreeNodeBase[];
  ply: Ply;
  uci?: Uci;
  fen: FEN;
  comments?: TreeComment[];
  startingComments?: TreeComment[];
  gamebook?: Gamebook;
  threat?: LocalEval;
  ceval?: ClientEval;
  eval?: ServerEval;
  tbhit?: TablebaseHit | null;
  glyphs?: Glyph[];
  clock?: Clock;
  parentClock?: Clock;
  forceVariation?: boolean;
  shapes?: Shape[];
  comp?: boolean;
  san?: string;
  threefold?: boolean;
  fail?: boolean;
  puzzle?: 'win' | 'fail' | 'good' | 'retry';
  crazy?: NodeCrazy;
  collapsed?: boolean;
  pos?: () => PositionResult; // precomputed
  dests?: () => Dests;
  drops?: () => Key[] | undefined;
  check?: () => boolean;
  outcome?: () => Outcome | undefined;
}

type TreeNodeFunctionProps<T> = {
  [K in keyof T]-?: NonNullable<T[K]> extends (...args: any) => any ? K : never;
}[keyof T];

export interface TreeNodeLite extends Omit<TreeNodeBase, TreeNodeFunctionProps<TreeNodeBase>> {
  id: TreeNodeId;
  children: TreeNodeLite[];
}

export type PositionResult = Result<Position>;

export interface TreeNode extends TreeNodeLite {
  children: TreeNode[];
  pos: () => PositionResult;
  dests: () => Dests;
  drops: () => Key[] | undefined;
  check: () => boolean;
  outcome: () => Outcome | undefined;
}

export interface NodeCrazy {
  pockets: [CrazyPocket, CrazyPocket];
}

export type CrazyPocket = Record<Exclude<Role, 'king'>, number>;

export interface TreeComment {
  id: string;
  by:
    | string
    | {
        id: string;
        name: string;
      };
  text: string;
  comp?: boolean;
}

export interface Gamebook {
  deviation?: string;
  hint?: string;
  shapes?: Shape[];
}

export type GlyphId = number;

export interface Glyph {
  id: GlyphId;
  comp?: boolean;
  name: string;
  symbol: string;
}

export type Clock = number;

export interface Shape {
  orig: Key;
  dest?: Key;
}
