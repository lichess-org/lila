import type { Api as CgApi } from '@lichess-org/chessground/api';
import { ctrl as makeKeyboardMove, type KeyboardMove } from 'keyboard-move';

import { prop, type Prop } from 'lib';
import type { WithGround } from 'lib/game/ground';
import { PromotionCtrl } from 'lib/game/promotion';
import { pubsub } from 'lib/pubsub';
import { Clock } from 'lib/puz/clock';
import { Combo } from 'lib/puz/combo';
import CurrentPuzzle from 'lib/puz/current';
import { PuzFilters } from 'lib/puz/filters';
import type { PuzCtrl, Run, UserMove } from 'lib/puz/interfaces';
import { playAndTestMutatingPosition } from 'lib/puz/moveTest';
import { makeCgOpts } from 'lib/puz/run';
import sign from 'lib/puz/sign';
import { getNow, puzzlePov, sound } from 'lib/puz/util';
import { storage } from 'lib/storage';
import { toggleZenMode } from 'lib/view/zen';

import config from './config';
import type { StormOpts, StormVm, StormRecap, StormPrefs, StormData } from './interfaces';
import * as xhr from './xhr';

export default class StormCtrl implements PuzCtrl {
  private readonly data: StormData;
  private readonly redraw: () => void;
  readonly duration = 900;
  pref: StormPrefs;
  run: Run;
  vm: StormVm;
  filters: PuzFilters;
  promotion: PromotionCtrl;
  keyboardMove?: KeyboardMove;
  ground: Prop<CgApi | false> = prop<CgApi | false>(false);
  flipped = false;

  constructor(opts: StormOpts, redraw: (data: StormData) => void) {
    this.data = { puzzles: opts.puzzles, key: opts.key };
    this.pref = opts.pref;
    this.redraw = () => redraw(this.data);
    this.filters = new PuzFilters(this.redraw, false);
    this.run = {
      pov: puzzlePov(this.data.puzzles[0]),
      moves: 0,
      errors: 0,
      current: new CurrentPuzzle(0, this.data.puzzles[0]),
      clock: new Clock(config),
      history: [],
      combo: new Combo(config),
      modifier: {
        moveAt: 0,
      },
    };
    this.vm = {
      signed: prop(undefined),
      lateStart: false,
    };
    this.promotion = new PromotionCtrl(
      this.withGround,
      this.setGround,
      this.redraw,
      undefined,
      this.pref.autoQueen,
    );
    setTimeout(() => {
      this.run.current.moveIndex = 0;
      this.setGround();
    }, 100);
    this.checkDupTab();
    setTimeout(this.hotkeys, 1000);
    if (this.data.key) setTimeout(() => sign(this.data.key!).then(this.vm.signed), 1000 * 40);
    setTimeout(() => {
      if (!this.run.clock.startAt) {
        this.vm.lateStart = true;
        this.redraw();
      }
    }, config.timeToStart + 1000);
    pubsub.on('zen', toggleZenMode);
    $('#zentog').on('click', this.toggleZen);
    this.run.current.playSound();
  }

  end = (): void => {
    if (this.run.endAt) return;
    this.run.history.reverse();
    this.run.endAt = getNow();
    this.ground(false);
    this.redraw();
    sound.end();
    xhr.record(this.runStats()).then(res => {
      this.vm.response = res;
      this.redraw();
    });
    $('body').toggleClass('playing'); // end zen
    this.redrawSlow();
  };

  endNow = (): void => {
    this.run.unfinishedId = this.run.current.puzzle.id;
    this.pushToHistory(false);
    this.end();
  };

  userMove: UserMove = (orig, dest, meta) => {
    if (!this.promotion.start(orig, dest, { submit: this.playUserMove }, meta)) this.playUserMove(orig, dest);
    else if (this.keyboardMove) this.updateKeyboardMove(this.run.current.makeFen(), false);
  };

  playUserMove = (orig: Key, dest: Key, promotion?: Role): void => {
    if (this.run.endAt) return;
    const now = getNow();
    const puzzle = this.run.current;
    if (puzzle.startAt + config.minFirstMoveTime > now) console.log('reverted!');
    else {
      this.run.clock.start();
      this.run.moves++;
      this.promotion.cancel();
      const correct = playAndTestMutatingPosition(
        puzzle.position(),
        puzzle.expectedMove(),
        orig,
        dest,
        promotion,
      );
      if (correct) {
        puzzle.moveIndex++;
        this.run.combo.inc();
        this.run.modifier.moveAt = now;
        const bonus = this.run.combo.bonus();
        if (bonus) {
          this.run.modifier.bonus = bonus;
          this.run.clock.addSeconds(bonus.seconds);
        }
        if (puzzle.isOver()) {
          this.pushToHistory(true);
          if (!this.incPuzzle()) this.end();
        } else {
          puzzle.moveIndex++;
        }
      } else {
        sound.wrong();
        this.pushToHistory(false);
        this.run.errors++;
        this.run.combo.reset();
        this.run.clock.addSeconds(-config.clock.malus);
        this.run.modifier.malus = {
          seconds: config.clock.malus,
          at: getNow(),
        };

        if (this.run.clock.flag()) this.end();
        else if (!this.incPuzzle()) this.end();
      }
      this.run.current.playSound(correct ? puzzle : undefined);
      this.redraw();
      this.redrawQuick();
      this.redrawSlow();
    }
    this.setGround();
    if (this.run.current.moveIndex < 0) {
      this.run.current.moveIndex = 0;
      this.setGround();
    }
    pubsub.emit('ply', this.run.moves);
  };

  private readonly redrawQuick = () => setTimeout(this.redraw, 100);
  private readonly redrawSlow = () => setTimeout(this.redraw, 1000);

  private readonly pushToHistory = (win: boolean) =>
    this.run.history.push({
      puzzle: this.run.current.puzzle,
      win,
      millis: this.run.history.length ? getNow() - this.run.current.startAt : 0, // first one is free
    });

  private readonly incPuzzle = (): boolean => {
    const index = this.run.current.index;
    if (index < this.data.puzzles.length - 1) {
      this.run.current = new CurrentPuzzle(index + 1, this.data.puzzles[index + 1]);
      return true;
    }
    return false;
  };

  withGround: WithGround = f => {
    const g = this.ground();
    return g ? f(g) : undefined;
  };

  makeCgOpts = (): CgConfig =>
    makeCgOpts(this.run, !this.run.endAt && this.run.current.moveIndex >= 0, this.flipped);

  setChessground = (cg: CgApi): void => {
    this.ground(cg);
    if (!this.pref.keyboardMove) return;
    const redraw = () => requestAnimationFrame(this.redraw);
    this.keyboardMove ??= makeKeyboardMove({
      data: {
        game: { variant: { key: 'standard' } },
        player: { color: this.run.pov },
      },
      pluginMove: (orig, dest, role) => {
        const dests = this.withGround(g => g.state.movable.dests);
        if (dests?.get(orig)?.includes(dest)) this.playUserMove(orig, dest, role);
      },
      redraw,
      flipNow: this.flip,
    });
    this.updateKeyboardMove(this.run.current.makeFen(), cg.state.turnColor === this.run.pov, cg);
    redraw();
  };

  private readonly setGround = () =>
    this.withGround(g => {
      const opts = this.makeCgOpts();
      g.set(opts);
      this.updateKeyboardMove(opts.fen, g.state.turnColor === this.run.pov, g);
    });

  private updateKeyboardMove(fen: FEN | undefined, canMove: boolean, cg?: CgApi): void {
    if (fen) this.keyboardMove?.update({ fen, canMove, cg });
  }

  countWins = (): number => this.run.history.reduce((c, r) => c + (r.win ? 1 : 0), 0);

  runStats = (): StormRecap => ({
    puzzles: this.run.history.length,
    score: this.countWins(),
    moves: this.run.moves,
    errors: this.run.errors,
    combo: this.run.combo.best,
    time: (this.run.endAt! - this.run.clock.startAt!) / 1000,
    highest: this.run.history.reduce((h, r) => (r.win && r.puzzle.rating > h ? r.puzzle.rating : h), 0),
    signed: this.vm.signed(),
  });

  flip = (): void => {
    this.flipped = !this.flipped;
    this.withGround(g => g.toggleOrientation());
    this.redraw();
  };

  private readonly checkDupTab = () => {
    const dupTabMsg = storage.make('storm.tab');
    dupTabMsg.fire(this.data.puzzles[0].id);
    dupTabMsg.listen(ev => {
      if (!this.run.clock.startAt && ev.value === this.data.puzzles[0].id) {
        this.vm.dupTab = true;
        this.redraw();
      }
    });
  };

  private readonly toggleZen = () => pubsub.emit('zen');

  private readonly hotkeys = () =>
    site.mousetrap
      .bind('space', () => location.reload())
      .bind('return', this.end)
      .bind('f', this.flip)
      .bind('z', this.toggleZen);
}
