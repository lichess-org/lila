import type { MoveMetadata as CgMoveMetadata } from '@lichess-org/chessground/types';

import type { ChatOpts as BaseChatOpts, ChatCtrl, ChatPlugin } from 'lib/chat/interfaces';
import type { GameData, Status, RoundStep } from 'lib/game';
import type { ClockData } from 'lib/game/clock/clockCtrl';
import * as Prefs from 'lib/prefs';
import type { EnhanceOpts } from 'lib/richText';
import type { NodeCrazy } from 'lib/tree/types';
import type { VNode } from 'lib/view';

import type { CorresClockData } from './corresClock/corresClockCtrl';
import type { RoundSocket } from './socket';

export { type RoundSocket } from './socket';
export { type CorresClockData } from './corresClock/corresClockCtrl';
export type { RoundStep as Step } from 'lib/game';
export type { default as RoundController } from './ctrl';
export type { ClockData } from 'lib/game/clock/clockCtrl';

export interface NvuiPlugin {
  submitMove?: (submitStoredPremove?: boolean) => void;
  playPremove: () => void;
  premoveInput: string;
  render(): VNode;
}

export interface SocketMove {
  u: Uci;
  b?: 1;
}
export interface SocketDrop {
  role: Role;
  pos: Key;
  b?: 1;
}

export interface EventsWithPayload {
  rep: { n: string };
  flag: Color;
  move: SocketMove;
  drop: SocketDrop;
}

export type EventsWithoutPayload =
  | 'moretime'
  | 'berserk'
  | 'rematch-yes'
  | 'rematch-no'
  | 'takeback-yes'
  | 'takeback-no'
  | 'draw-yes'
  | 'draw-no'
  | 'blindfold-yes'
  | 'blindfold-no'
  | 'draw-force'
  | 'bye2'
  | 'resign-force'
  | 'draw-claim'
  | 'resign'
  | 'abort';

export interface RoundSocketSend {
  <K extends keyof EventsWithPayload>(
    type: K,
    data: EventsWithPayload[K],
    opts?: { ackable?: boolean },
    noRetry?: boolean,
  ): void;
  <K extends EventsWithoutPayload>(
    type: K,
    data?: undefined,
    opts?: { ackable?: boolean },
    noRetry?: boolean,
  ): void;
}

export type TakeBackOffers = { white?: true; black?: true };

export interface Reloads {
  rematchOffer: (color?: Color) => void;
  rematchTaken: (nextId: string) => void;
  drawOffer: (by?: Color) => void;
}

export interface ReloadEvent<T extends keyof Reloads> {
  t: T;
  d: Parameters<Reloads[T]>;
}

export interface SocketInEvents {
  berserk: (color: Color) => void;
  move: (move: ApiMove) => boolean;
  drop: (move: ApiMove) => boolean;
  takebackOffers: (offers: TakeBackOffers) => void;
  reload: (d: ReloadEvent<keyof Reloads>) => void;
  redirect: (d: { id: string; url: string }) => void;
  clockInc: (o: { color: Color; time: Centis; total: Centis }) => void;
  cclock: (o: ByColor<number>) => void;
  crowd: (o: ByColor<boolean>) => void;
  endData: (end: ApiEnd) => void;
  checkCount: (d: ByColor<number>) => void;
  simulPlayerMove: (gameId: string) => void;
  simulEnd: (d: { id: string; name: string }) => void;
  simulScore: (d: SimulScore) => void;
  // From lila-ws
  gone: (gone: boolean) => void;
  goneIn: (goneIn: Seconds) => void;
}

export interface SimulScore {
  id: string;
  gameId: string;
  wins: number;
  draws: number;
  losses: number;
  ongoing: number;
}

export type EncodedDests = string | Record<string, string>;

export interface RoundData extends GameData {
  clock?: ClockData;
  pref: Pref;
  steps: RoundStep[];
  possibleMoves?: EncodedDests;
  possibleDrops?: string;
  forecastCount?: number;
  opponentSignal?: number;
  crazyhouse?: NodeCrazy;
  correspondence?: CorresClockData;
  tv?: Tv;
  userTv?: {
    id: UserId;
  };
  expiration?: Expiration;
  local?: RoundProxy;
  noab?: boolean;
}

export interface Expiration {
  idleMillis: number;
  movedAt: number;
  millisToMove: number;
}

export interface Tv {
  channel: string;
  flip: boolean;
}

export interface RoundProxy extends Omit<RoundSocket, 'handlers'> {
  handlers: Record<string, (...args: unknown[]) => void>;
  analyse(): void;
  newOpponent(): void;
}

export interface RoundOpts {
  data: RoundData;
  userId?: string;
  noab?: boolean;
  socketSend?: RoundSocketSend;
  onChange(d: RoundData): void;
  element?: HTMLElement;
  crosstableEl?: HTMLElement;
  chat?: ChatOpts;
}

export interface ChatOpts extends BaseChatOpts {
  preset?: 'start' | 'end';
  enhance?: EnhanceOpts;
  plugin?: ChatPlugin;
  alwaysEnabled: boolean;
  noteId?: string;
  noteAge?: number;
  noteText?: string;
  instance?: ChatCtrl;
}

export interface ApiMove {
  dests: string | Record<string, string>;
  ply: number;
  fen: string;
  san: string;
  uci: string;
  clock?: {
    white: Seconds;
    black: Seconds;
    lag?: Centis;
  };
  status?: Status;
  winner?: Color;
  check?: boolean;
  threefold?: boolean;
  fiftyMoves?: boolean;
  wDraw?: boolean;
  bDraw?: boolean;
  crazyhouse?: NodeCrazy;
  role?: Role;
  drops?: string;
  promotion?: {
    key: Key;
    pieceClass: Role;
  };
  castle?: {
    king: [Key, Key];
    rook: [Key, Key];
    color: Color;
  };
  isMove?: true;
  isDrop?: true;
  volume?: number;
}

export interface ApiEnd {
  winner?: Color;
  status: Status;
  abortedBy?: Color;
  ratingDiff?: ByColor<number>;
  boosted?: true;
  clock?: {
    wc: Centis;
    bc: Centis;
  };
}

export interface Pref {
  animationDuration: number;
  autoQueen: Prefs.AutoQueen;
  blindfold: boolean;
  clockBar: boolean;
  clockSound: boolean;
  clockTenths: Prefs.ShowClockTenths;
  confirmResign: boolean;
  coords: Prefs.Coords;
  destination: boolean;
  enablePremove: boolean;
  highlight: boolean;
  is3d: boolean;
  keyboardMove: boolean;
  voiceMove: boolean;
  moveEvent: Prefs.MoveEvent;
  ratings: boolean;
  replay: Prefs.Replay;
  rookCastle?: boolean;
  showCaptured: boolean;
  submitMove: boolean;
  resizeHandle: Prefs.ShowResizeHandle;
}

export interface MoveMetadata extends CgMoveMetadata {
  preConfirmed?: boolean;
  justDropped?: Role;
  justCaptured?: Piece;
}

export interface RoundTour {
  corresRematchOffline: () => void;
}
