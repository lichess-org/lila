import type { MoveMetadata } from '@lichess-org/chessground/types';

import type { AutoQueen, Coords } from '../prefs';
import type { Clock } from './clock';
import type { Combo } from './combo';
import type CurrentPuzzle from './current';
import type { PuzFilters } from './filters';

export interface PuzCtrl {
  run: Run;
  filters: PuzFilters;
  pref: PuzPrefs;
}

export interface PuzPrefs {
  coords: Coords;
  is3d: boolean;
  destination: boolean;
  rookCastle: boolean;
  autoQueen: AutoQueen;
  moveEvent: number;
  highlight: boolean;
  animation: number;
  ratings: boolean;
}

export type UserMove = (orig: Key, dest: Key, meta: MoveMetadata) => void;

export interface Puzzle {
  id: string;
  fen: string;
  line: string;
  rating: number;
}

export interface Run {
  pov: Color;
  moves: number;
  errors: number;
  current: CurrentPuzzle;
  clock: Clock;
  history: Round[];
  combo: Combo;
  modifier: Modifier;
  endAt?: number;
  skipId?: string;
  unfinishedId?: string;
}

export interface Round {
  puzzle: Puzzle;
  win: boolean;
  millis: number;
}

export interface Modifier {
  moveAt: number;
  malus?: TimeMod;
  bonus?: TimeMod;
}

export interface TimeMod {
  seconds: number;
  at: number;
}

export interface Config {
  clock: {
    initial: number;
    malus: number;
  };
  combo: {
    levels: [number, number][];
  };
}
