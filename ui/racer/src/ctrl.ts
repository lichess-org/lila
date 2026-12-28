import { ctrl as makeKeyboardMove, type KeyboardMove } from 'keyboard-move';

import { type Prop, defined, prop } from 'lib';
import { throttle } from 'lib/async';
import { type WithGround } from 'lib/game/ground';
import { PromotionCtrl } from 'lib/game/promotion';
import { pubsub } from 'lib/pubsub';
import { Clock } from 'lib/puz/clock';
import { Combo } from 'lib/puz/combo';
import CurrentPuzzle from 'lib/puz/current';
import { PuzFilters } from 'lib/puz/filters';
import type { PuzCtrl, Run } from 'lib/puz/interfaces';
import { playAndTestUciMutatingPosition } from 'lib/puz/moveTest';
import { makeCgOpts } from 'lib/puz/run';
import { getNow, puzzlePov, sound } from 'lib/puz/util';
import { wsConnect, wsSend } from 'lib/socket';
import { storedBooleanProp } from 'lib/storage';
import { toggleZenMode } from 'lib/view/zen';

import { Boost } from './boost';
import config from './config';
import { Countdown } from './countdown';
import type {
  RacerOpts,
  RacerData,
  RacerVm,
  RacerPrefs,
  Race,
  UpdatableData,
  RaceStatus,
  Vehicle,
} from './interfaces';

export default class RacerCtrl implements PuzCtrl {
  private readonly data: RacerData;
  private readonly sign = Math.random().toString(36);
  private localScore = 0;
  race: Race;
  pref: RacerPrefs;
  run: Run;
  vm: RacerVm;
  filters: PuzFilters;
  promotion: PromotionCtrl;
  keyboardMove?: KeyboardMove;
  countdown: Countdown;
  boost: Boost = new Boost();
  skipAvailable = true;
  knowsSkip: Prop<boolean> = storedBooleanProp('racer.skip', false);
  ground: Prop<CgApi | false> = prop<CgApi | false>(false);
  flipped = false;
  redrawInterval: Timeout;
  vehicle: Vehicle[];

  constructor(
    opts: RacerOpts,
    readonly redraw: () => void,
  ) {
    this.data = opts.data;
    this.race = this.data.race;
    this.vehicle = this.makeVehicles(this.race.id);
    this.pref = opts.pref;
    this.filters = new PuzFilters(redraw, true);
    this.run = {
      pov: puzzlePov(this.data.puzzles[0]),
      moves: 0,
      errors: 0,
      current: new CurrentPuzzle(0, this.data.puzzles[0]),
      clock: new Clock(config, defined(opts.data.startsIn) ? Math.max(0, -opts.data.startsIn) : undefined),
      history: [],
      combo: new Combo(config),
      modifier: {
        moveAt: 0,
      },
    };
    this.vm = {
      alreadyStarted: defined(opts.data.startsIn) && opts.data.startsIn <= 0,
    };
    if (this.vm.alreadyStarted && this.race.practice) site.redirect('/racer');
    this.countdown = new Countdown(
      this.run.clock,
      () => {
        this.setGround();
        this.run.current.moveIndex = 0;
        this.setGround();
      },
      () => setTimeout(this.redraw),
    );
    this.promotion = new PromotionCtrl(this.withGround, this.setGround, this.redraw);
    if (this.pref.keyboardMove)
      this.keyboardMove = makeKeyboardMove({
        data: {
          game: { variant: { key: 'standard' } },
          player: { color: this.run.pov },
        },
        pluginMove: this.playUserMove,
        // removing the focused input at the end of the race fires blur during the patch
        redraw: () => requestAnimationFrame(this.redraw),
        flipNow: this.flip,
      });
    this.serverUpdate(opts.data);
    wsConnect(`/racer/${this.race.id}`, false, {
      events: {
        racerState: (data: UpdatableData) => {
          this.serverUpdate(data);
          this.redraw();
          this.redrawSlow();
        },
      },
    }).sign(this.sign);
    pubsub.on('zen', () => toggleZenMode({ unconditional: true }));
    $('#zentog').on('click', this.toggleZen);
    this.redrawInterval = setInterval(this.redraw, 1000);
    setTimeout(this.hotkeys, 1000);
  }

  serverUpdate = (data: UpdatableData) => {
    this.data.players = data.players;
    this.boost.setPlayers(data.players);
    if (data.startsIn !== undefined && this.status() === 'pre') {
      this.vm.startsAt = new Date(Date.now() + data.startsIn);
      this.run.current.startAt = getNow() + data.startsIn;
      if (data.startsIn > 0) this.countdown.start(this.vm.startsAt, this.isPlayer());
      else this.run.clock.start();
    }
  };

  player = () => this.data.player;

  players = () => this.data.players;

  isPlayer = () =>
    this.race.practice ||
    (!this.vm.alreadyStarted && this.data.players.some(p => p.name === this.data.player.name));

  raceFull = () => this.data.players.length >= 10;

  status = (): RaceStatus => (this.run.clock.started() ? (this.run.clock.flag() ? 'post' : 'racing') : 'pre');

  isRacing = () => this.status() === 'racing';

  isOwner = () => this.data.owner;

  myScore = (): number | undefined => {
    const p = this.data.players.find(p => p.name === this.data.player.name);
    return p?.score;
  };

  join = throttle(1000, () => {
    if (!this.isPlayer()) this.socketSend('racerJoin', undefined);
  });

  start = throttle(1000, () => {
    if (this.isOwner()) this.socketSend('racerStart', undefined);
  });

  countdownSeconds = (): number | undefined =>
    this.status() === 'pre' && this.vm.startsAt && this.vm.startsAt > new Date()
      ? Math.min(10, Math.ceil((this.vm.startsAt.getTime() - Date.now()) / 1000))
      : undefined;

  end = (): void => {
    this.run.unfinishedId = this.run.current.puzzle.id;
    this.pushToHistory(false); // add last unsolved puzzle
    this.setGround();
    this.redraw();
    sound.end();
    pubsub.emit('ply', 0); // restore resize handle
    $('body').toggleClass('playing'); // end zen
    this.redrawSlow();
    clearInterval(this.redrawInterval);
  };

  canSkip = () => this.skipAvailable;

  skip = () => {
    if (this.skipAvailable && this.run.clock.started()) {
      this.skipAvailable = false;
      sound.good();
      this.run.skipId = this.run.current.puzzle.id;
      this.playUci(this.run.current.expectedMove());
      this.knowsSkip(true);
    }
  };

  userMove = (orig: Key, dest: Key): void => {
    if (!this.promotion.start(orig, dest, { submit: this.playUserMove })) this.playUserMove(orig, dest);
    else this.updateKeyboardMove();
  };

  playUserMove = (orig: Key, dest: Key, promotion?: Role): void =>
    this.playUci(`${orig}${dest}${promotion ? (promotion === 'knight' ? 'n' : promotion[0]) : ''}`);

  playUci = (uci: Uci): void => {
    const now = getNow();
    const puzzle = this.run.current;
    if (puzzle.startAt + config.minFirstMoveTime > now) console.log('reverted!');
    else {
      this.run.moves++;
      this.promotion.cancel();
      const correct = playAndTestUciMutatingPosition(puzzle.position(), puzzle.expectedMove(), uci);
      if (correct) {
        puzzle.moveIndex++;
        this.localScore++;
        this.run.combo.inc();
        this.run.modifier.moveAt = now;
        const bonus = this.run.combo.bonus();
        if (bonus) {
          this.run.modifier.bonus = bonus;
          this.localScore += bonus.seconds; // yeah, ah well
        }
        this.socketSend('racerScore', this.localScore);
        if (puzzle.isOver()) {
          if (!this.incPuzzle(true)) this.end();
        } else {
          puzzle.moveIndex++;
        }
        this.run.current.playSound(puzzle);
      } else {
        sound.wrong();
        this.run.errors++;
        this.run.combo.reset();
        if (this.run.clock.flag()) this.end();
        else if (!this.incPuzzle(false)) this.end();
      }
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

  private readonly makeVehicles = (raceId: string): Vehicle[] => {
    const vehicle = [];
    for (let c = 0; c < 10; c++) {
      let h = 0;
      const str = `${raceId}${c}`;
      for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
      vehicle.push(Math.abs(h) % 4); // If the car number is changed, change the number.
    }
    return vehicle;
  };

  private readonly redrawQuick = () => setTimeout(this.redraw, 100);
  private readonly redrawSlow = () => setTimeout(this.redraw, 1000);

  private readonly cgOpts = () =>
    this.isPlayer()
      ? makeCgOpts(this.run, this.isRacing(), this.flipped)
      : {
          orientation: this.run.pov,
        };

  setChessground = (cg: CgApi): void => {
    this.ground(cg);
    this.updateKeyboardMove();
  };

  private readonly setGround = () => {
    this.withGround(g => g.set(this.cgOpts()));
    this.updateKeyboardMove();
  };

  private readonly updateKeyboardMove = () =>
    this.withGround(cg =>
      this.keyboardMove?.update({
        fen: this.run.current.makeFen(),
        canMove: cg.state.turnColor === this.run.pov,
        cg,
      }),
    );

  private readonly incPuzzle = (win: boolean): boolean => {
    this.pushToHistory(win);
    const index = this.run.current.index;
    if (index < this.data.puzzles.length - 1) {
      this.run.current = new CurrentPuzzle(index + 1, this.data.puzzles[index + 1]);
      return true;
    }
    return false;
  };

  private readonly pushToHistory = (win: boolean) =>
    this.run.history.push({
      puzzle: this.data.puzzles[this.run.current.index],
      win,
      millis: getNow() - this.run.current.startAt,
    });

  withGround: WithGround = f => {
    const g = this.ground();
    return g ? f(g) : undefined;
  };

  flip = () => {
    this.flipped = !this.flipped;
    this.withGround(g => g.toggleOrientation());
    this.redraw();
  };

  private readonly socketSend = <K extends 'racerScore' | 'racerStart' | 'racerJoin'>(
    tpe: K,
    data: K extends 'racerScore' ? number : undefined,
  ) => wsSend(tpe, data, { sign: this.sign, ackable: false });

  private readonly toggleZen = () => pubsub.emit('zen');

  private readonly hotkeys = () => site.mousetrap.bind('f', this.flip).bind('z', this.toggleZen);
}
