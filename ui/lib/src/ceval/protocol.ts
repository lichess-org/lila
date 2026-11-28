import { type Rules } from 'chessops/types';

import type { LocalEval, Wdl } from '@/tree/types';

import { defined } from '../index';
import type { Work, EngineInfo } from './types';

export class Protocol {
  public engineName?: string;

  private work?: Work;
  private currentEval?: LocalEval;
  private gameId?: string;
  private expectedPvs = 1;
  private nextWork?: Work;
  private send: ((cmd: string) => void) | undefined;
  private options: Map<string, string | number> = new Map<string, string>();
  private supportsWdl = false;

  constructor(
    readonly info: EngineInfo,
    readonly variantMap?: (v: Rules) => string,
  ) {}

  connected(send: (cmd: string) => void): void {
    this.send = send;
    this.supportsWdl = false;

    // Get engine name, version and options.
    this.options = new Map([
      ['Threads', '1'],
      ['Hash', '16'],
      ['MultiPV', '1'],
      ['UCI_Variant', 'chess'],
    ]);
    this.send('uci');
  }

  private setOption(name: string, value: string | number): void {
    value = value.toString();
    if (this.send && this.options.get(name) !== value) {
      this.send(`setoption name ${name} value ${value}`);
      this.options.set(name, value);
    }
  }

  disconnected(): void {
    if (this.work && this.currentEval) {
      this.currentEval.bestmove ??= '(none)';
      this.emit();
    }
    this.work = undefined;
    this.send = undefined;
  }

  received(command: string): void {
    const parts = command.trim().split(/\s+/g);
    if (parts[0] === 'uciok') {
      // Analyse without contempt.
      this.setOption('UCI_AnalyseMode', 'true');
      this.setOption('Analysis Contempt', 'Off');

      // Affects notation only. Life would be easier if everyone would always
      // unconditionally use this mode.
      this.setOption('UCI_Chess960', 'true');

      this.send?.('ucinewgame');
      this.send?.('isready');
    } else if (parts[0] === 'readyok') this.swapWork();
    else if (parts[0] === 'id' && parts[1] === 'name') this.engineName = parts.slice(2).join(' ');
    else if (parts[0] === 'option' && parts[1] === 'name' && parts[2] === 'UCI_ShowWDL') {
      this.supportsWdl = true;
    }
    else if (parts[0] === 'bestmove') {
      const work = this.work;
      this.work = undefined;
      if (work) {
        const ceval = this.currentEval ?? {
          millis: 0,
          fen: work.currentFen,
          depth: 0,
          nodes: 0,
          pvs: [],
          engineId: this.info.id,
        };
        ceval.bestmove = parts[1];
        if (parts[2] === 'ponder') ceval.ponder = parts[3];
        if (!work.stopRequested) work.emit(ceval, work);
      }
      this.swapWork();
    } else if (this.work && !this.work.stopRequested && parts[0] === 'info') {
      this.throwOnFatalError(parts);
      console.log(parts);
      let depth = 0;
      let nodes;
      let multiPv = 1;
      let millis;
      let evalType;
      let isMate = false;
      let povEv;
      let povWdl: Wdl | undefined;
      let moves: string[] = [];
      for (let i = 1; i < parts.length; i++) {
        switch (parts[i]) {
          case 'depth':
            depth = parseInt(parts[++i]);
            break;
          case 'nodes':
            nodes = parseInt(parts[++i]);
            break;
          case 'multipv':
            multiPv = parseInt(parts[++i]);
            break;
          case 'time':
            millis = parseInt(parts[++i]);
            break;
          case 'score':
            isMate = parts[++i] === 'mate';
            povEv = parseInt(parts[++i]);
            if (parts[i + 1] === 'lowerbound' || parts[i + 1] === 'upperbound') evalType = parts[++i];
            break;
          case 'wdl':
            povWdl = [parseInt(parts[++i]), parseInt(parts[++i]), parseInt(parts[++i])];
            break;
          case 'pv':
            moves = parts.slice(++i);
            i = parts.length;
            break;
        }
      }

      // Sometimes we get #0. Let's just skip it.
      if (isMate && !povEv) return;

      // Track max pv index to determine when pv prints are done.
      if (this.expectedPvs < multiPv) this.expectedPvs = multiPv;

      if (!defined(nodes) || !defined(millis) || !defined(isMate) || !defined(povEv)) return;

      const pivot = this.work.threatMode ? 0 : 1;
      const ev = this.work.ply % 2 === pivot ? -povEv : povEv;
      const validWdl = povWdl?.every(Number.isFinite) ? povWdl : undefined;
      const wdl: Wdl | undefined = validWdl && this.work.ply % 2 === pivot ? [validWdl[2], validWdl[1], validWdl[0]] : validWdl;

      // For now, ignore most upperbound/lowerbound messages.
      // However non-primary pvs may only have an upperbound.
      if (evalType && multiPv === 1) return;

      const pvData = {
        moves,
        cp: isMate ? undefined : ev,
        mate: isMate ? ev : undefined,
        wdl,
        depth,
      };

      if (multiPv === 1) {
        if (depth === (this.currentEval?.depth ?? 0) + 1) {
          // ignore skipped depth info lines before bestmove.
          this.currentEval = {
            fen: this.work.currentFen,
            depth,
            nodes,
            millis,
            cp: isMate ? undefined : ev,
            mate: isMate ? ev : undefined,
            wdl,
            pvs: [pvData],
            engineId: this.info.id,
          };
        }
      } else if (this.currentEval) {
        if (this.currentEval.pvs.length < multiPv) this.currentEval.pvs.push(pvData);
        else this.currentEval.pvs[multiPv - 1] = pvData;
        this.currentEval.depth = Math.min(this.currentEval.depth, depth);
      }

      if (multiPv === this.expectedPvs) this.emit();
    } else if (
      command &&
      !['Stockfish', 'id', 'option', 'info'].includes(parts[0]) &&
      !['Analysis Contempt', 'UCI_Variant', 'UCI_AnalyseMode'].includes(command.split(': ')[1])
    )
      console.warn(`SF: ${command}`);
  }

  uciVariant(key: Rules): string {
    return this.variantMap?.(key) ?? key;
  }

  private emit(ev = this.currentEval, work = this.work) {
    // don't let callers sort these pvs
    if (ev && work)
      work.emit(structuredClone(ev), { threatMode: work.threatMode, path: work.path, ply: work.ply });
  }

  private stop(): void {
    if (this.work && !this.work.stopRequested) {
      this.work.stopRequested = true;
      this.send?.('stop');
    }
  }

  private swapWork(): void {
    if (!this.send || this.work) return;

    this.work = this.nextWork;
    this.nextWork = undefined;

    if (this.work) {
      this.currentEval = undefined;
      this.expectedPvs = 1;

      this.setOption('UCI_Variant', this.uciVariant(this.work.variant));
      this.setOption('Threads', this.work.threads);
      this.setOption('Hash', this.work.hashSize || 16);
      this.setOption('MultiPV', Math.max(1, this.work.multiPv));
      if (this.supportsWdl) this.setOption('UCI_ShowWDL', String(this.work.showWdl));

      if (this.gameId && this.gameId !== this.work.gameId) this.send('ucinewgame');
      this.gameId = this.work.gameId;

      this.send(['position fen', this.work.initialFen, 'moves', ...this.work.moves].join(' '));
      const [by, value] = Object.entries(this.work.search)[0];
      const cmd = Number.isFinite(value) ? `go ${by} ${value}` : 'go';
      this.send(cmd);
    }
  }

  compute(nextWork: Work | undefined): void {
    this.nextWork = nextWork;
    this.stop();
    this.swapWork();
  }

  isComputing(): boolean {
    return !!this.work && !this.work.stopRequested;
  }

  private throwOnFatalError(info: string[]): void {
    if (info[1] !== 'string' || !info.slice(2, 4).some(e => e.toLowerCase().startsWith('error'))) return;
    if (this.currentEval) this.currentEval.bestmove = '(none)';
    if (this.work)
      this.work.emit(undefined, {
        threatMode: false,
        path: this.work.path,
        ply: this.work.ply,
        error: info.slice(2).join(' '),
      });
    this.disconnected();
    throw new Error(info.slice(2).join(' '));
  }
}
