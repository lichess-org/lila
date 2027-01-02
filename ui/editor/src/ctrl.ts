import { type Result } from '@badrap/result';
import type { Api as CgApi } from '@lichess-org/chessground/api';
import { opposite } from '@lichess-org/chessground/util';
import { parseSquare } from 'chessops';
import { Board } from 'chessops/board';
import { lichessRules } from 'chessops/compat';
import { makeFen, parseFen, parseCastlingFen, INITIAL_FEN, EMPTY_FEN } from 'chessops/fen';
import { type Setup, Material, RemainingChecks, defaultSetup } from 'chessops/setup';
import type { Rules, Square } from 'chessops/types';
import { Castles, defaultPosition, Position, setupPosition } from 'chessops/variant';

import { defined, prop, propWithEffect, type Prop } from 'lib';
import { CevalCtrl, type CevalHandler, type CevalOpts } from 'lib/ceval';
import { completeNode } from 'lib/tree/node';
import type { TreeNode } from 'lib/tree/types';
import { prompt } from 'lib/view';

import {
  castlingRooksFromBoard,
  chess960CastlingSquares,
  chess960IdToFEN,
  fenToChess960Id,
  boardFenToChess960Id,
  randomPositionId,
} from './chess960';
import {
  type VisionPlacement,
  type EditorState,
  type Selected,
  type Redraw,
  type Options,
  type Config,
  type CastlingToggle,
  type CastlingToggles,
  CASTLING_TOGGLES,
} from './interfaces';

interface EditorPosition {
  fen: FEN;
  variant: VariantKey;
  chess960PositionId?: number;
  guessCastlingToggles: boolean;
  castlingToggles: CastlingToggles<boolean>;
}

export default class EditorCtrl implements CevalHandler {
  options: Options;
  chessground?: CgApi;
  selected: Prop<Selected>;
  initialFen: FEN;
  pockets?: Material;
  turn: Color;
  castlingToggles: CastlingToggles<boolean>;
  enabledCastlingToggles: CastlingToggles<boolean>;
  epSquare?: Square;
  remainingChecks?: RemainingChecks;
  variant: VariantKey = 'standard';
  halfmoves: number;
  fullmoves: number;
  guessCastlingToggles: boolean;
  chess960PositionId?: number;
  ceval: CevalCtrl;
  cevalNode: TreeNode;
  ongoing = false;
  setup?: { hash: string; user?: string }; // the lobby game setup that opened the editor
  showEvalGauge: Prop<boolean> = prop(false);
  threatMode: Prop<boolean> = prop(false);
  private readonly cevalEnabledProp = prop(false);
  private cevalPosition?: string;
  private readonly history: EditorPosition[] = [];
  private historyIndex = -1;

  constructor(
    readonly cfg: Config,
    readonly redraw: Redraw,
  ) {
    this.options = cfg.options || {};

    this.selected = propWithEffect('pointer', selected => {
      // right click paints the opposite color while a piece is selected, so shapes
      // can only be drawn with the pointer
      if (this.chessground)
        this.chessground.set({
          drawable: { enabled: selected === 'pointer' },
        });
    });

    [...(cfg.positions || []), ...(cfg.endgamePositions || [])].forEach(
      p => (p.epd = p.fen.split(' ').slice(0, 4).join(' ')),
    );

    if (this.options.bindHotkeys !== false)
      site.mousetrap
        .bind('f', () => {
          if (this.chessground) {
            this.setOrientation(opposite(this.bottomColor()));
          }
          this.onChange();
        })
        .bind('a', () => {
          const state = this.getState();
          if (state.legalFen)
            window.location.assign(this.makeAnalysisUrl(state.legalFen, this.bottomColor()));
        })
        .bind('l', () => this.cevalEnabled(!this.cevalEnabled()))
        .bind('x', () => this.toggleThreatMode())
        .bind('c', () => this.clearBoard())
        .bind('p', () => this.startPosition())
        .bind('mod+z', () => this.stepHistory(-1))
        .bind('mod+shift+z', () => this.stepHistory(1));

    this.castlingToggles = { K: false, Q: false, k: false, q: false };
    const params = new URLSearchParams(location.search);
    this.variant = this.cfg.embed ? 'standard' : ((params.get('variant') || 'standard') as VariantKey);
    const fenPassedIn: FEN | null = cfg.fen || params.get('fen');
    this.initialFen = (fenPassedIn || INITIAL_FEN).replace(/_/g, ' ');
    this.guessCastlingToggles = false;
    if (this.variant === 'chess960') {
      this.chess960PositionId = fenPassedIn
        ? fenToChess960Id(fenPassedIn)
        : params.get('position') !== null
          ? parseInt(params.get('position')!, 10)
          : randomPositionId();
    }

    if (!this.cfg.embed) {
      this.options.orientation = params.get('color') === 'black' ? 'black' : 'white';
      if (['#ai', '#friend'].includes(location.hash))
        this.setup = { hash: location.hash, user: params.get('user') ?? undefined };
      (window as any).lichess.chessground = () => this.chessground;
    }

    parseFen(this.initialFen).unwrap(this.setSetup, _ => {
      this.initialFen = INITIAL_FEN;
      this.setSetup(defaultSetup());
    });

    this.recordPosition(this.getFen());
    const cevalFen = this.getLegalFen() || this.getFen();
    this.cevalNode = this.makeCevalNode(cevalFen);
    this.ceval = new CevalCtrl(this.makeCevalOpts(cevalFen));
    this.cevalPosition = `${this.variant}:${cevalFen}`;

    new MutationObserver(mutations => {
      for (const m of mutations) {
        if (!m.attributeName || !(m.attributeName === 'data-board' || m.attributeName === 'data-piece-set'))
          continue;
        this.redraw();
      }
    }).observe(window.document.body, { attributes: true });
  }

  private readonly indexOfNthOccurrence = (haystack: string, needle: string, n: number): number => {
    let index = haystack.indexOf(needle);
    for (; n > 1 && index !== -1; n--) index = haystack.indexOf(needle, index + needle.length);
    return index;
  };

  // Ideally to be replaced when something like parseCastlingFen exists in chessops but for epSquare (@getSetup)
  private fenFixedEp(fen: FEN) {
    let enPassant = fen.split(' ')[3];
    if (enPassant !== '-' && !this.getEnPassantOptions(fen).includes(enPassant)) {
      this.epSquare = undefined;
      enPassant = '-';
    }
    const epIndex = this.indexOfNthOccurrence(fen, ' ', 3) + 1;
    const epEndIndex = fen.indexOf(' ', epIndex);
    return `${fen.substring(0, epIndex)}${enPassant}${fen.substring(epEndIndex)}`;
  }

  private makeCevalNode(fen: FEN): TreeNode {
    const ply = Math.max(0, (this.fullmoves - 1) * 2 + (this.turn === 'black' ? 1 : 0));
    return completeNode(this.variant)({ ply, fen });
  }

  private makeCevalOpts(fen: FEN): CevalOpts {
    return {
      variant: {
        key: this.variant,
        name: this.variant,
        short: this.variant,
      },
      initialFen: fen,
      emit: (ev, meta) => {
        if (!ev) {
          this.cevalEnabled(false);
          return;
        }

        const node = this.cevalNode;
        if (meta.threatMode) {
          node.threat = ev;
        } else if (ev.fen === node.fen) {
          node.ceval = ev;
        }
        this.redraw();
      },
      onUciHover: () => {},
      redraw: this.redraw,
      onSelectEngine: () => {
        this.updateCeval(true);
        this.redraw();
      },
    };
  }

  private updateCeval(force?: boolean): void {
    const legalFen = this.getLegalFen();
    const fen = legalFen || this.getFen();
    const position = `${this.variant}:${fen}`;
    if (!force && this.cevalPosition === position) return;

    this.cevalPosition = position;
    this.cevalNode = this.makeCevalNode(fen);
    const wasUnloaded = this.ceval.wasUnloadedByAnotherWindow;
    this.ceval.init(this.makeCevalOpts(fen));
    this.ceval.wasUnloadedByAnotherWindow = wasUnloaded;
    if (legalFen && this.cevalEnabled()) this.startCevalIfEnabled();
  }

  cevalEnabled = (enable?: boolean): boolean => {
    const enabled = this.cevalEnabledProp() && !this.ceval.wasUnloadedByAnotherWindow;
    if (enable === undefined) return enabled;

    this.cevalEnabledProp(enable);
    if (enable && this.ceval.wasUnloadedByAnotherWindow) this.ceval.reset();
    if (enable !== enabled) {
      if (enable) this.startCevalIfEnabled();
      else {
        this.threatMode(false);
        this.ceval.reset();
      }
      this.ceval.showEnginePrefs(false);
      this.redraw();
    }
    return enable;
  };

  startCevalIfEnabled = (): void => {
    if (!this.ceval.download) this.ceval.reset();
    if (!this.cevalEnabled() || !this.ceval.analysable || this.cevalNode.outcome()) return;
    this.ceval.start('', [this.cevalNode], this.threatMode());
  };

  clearCeval = (): void => {
    this.cevalNode.ceval = undefined;
    this.cevalNode.threat = undefined;
    this.startCevalIfEnabled();
  };

  toggleThreatMode(v?: boolean): void {
    const enable = v ?? !this.threatMode();
    if (enable === this.threatMode() || this.cevalNode.check() || !this.cevalEnabled()) return;
    this.threatMode(enable);
    this.startCevalIfEnabled();
    this.redraw();
  }

  nextNodeBest(): string | undefined {
    return undefined;
  }

  playUciList(_uciList: string[]): void {
    // The board editor has no move tree to navigate.
  }

  getOrientation(): Color {
    return this.bottomColor();
  }

  getNode(): TreeNode {
    return this.cevalNode;
  }

  private recordPosition(fen: FEN): void {
    if (this.options.bindHotkeys === false) return;
    const current = this.history[this.historyIndex];
    if (current?.fen === fen && current.variant === this.variant) return;

    this.history.splice(this.historyIndex + 1);
    this.history.push({
      fen,
      variant: this.variant,
      chess960PositionId: this.chess960PositionId,
      guessCastlingToggles: this.guessCastlingToggles,
      castlingToggles: { ...this.castlingToggles },
    });
    if (this.history.length > 100) this.history.shift();
    this.historyIndex = this.history.length - 1;
  }

  private stepHistory(delta: number): void {
    const position = this.history[this.historyIndex + delta];
    if (!position) return;
    this.historyIndex += delta;
    this.chessground?.cancelMove();
    this.variant = position.variant;
    this.chess960PositionId = position.chess960PositionId;
    this.chessground?.set({ fen: position.fen });
    this.setSetup(parseFen(position.fen).unwrap());
    this.guessCastlingToggles = position.guessCastlingToggles;
    this.castlingToggles = { ...position.castlingToggles };
    this.onChange();
  }

  onChange(): void {
    // We can use the first field of the fen now; it's the ep and castle fields that may be inaccurate at the moment.
    this.chess960PositionId = boardFenToChess960Id(this.getFen().split(' ')[0]) ?? this.chess960PositionId;
    // The id will be used for computing castling toggles, which will in turn be used in the later `this.getFen()` call.
    this.enabledCastlingToggles = this.computeCastlingToggles();
    if (this.guessCastlingToggles) {
      this.castlingToggles = { ...this.enabledCastlingToggles };
    }
    const fen = this.fenFixedEp(this.getFen());
    this.recordPosition(fen);
    if (!this.cfg.embed) {
      window.history.replaceState(null, '', this.makeEditorUrl(fen, this.bottomColor()));
    }
    this.options.onChange?.(fen);
    this.updateCeval();
    this.redraw();
  }

  private castlingToggleFen(): string {
    const isCastlingToggleEnabled = (toggle: CastlingToggle) =>
      this.enabledCastlingToggles[toggle] && this.castlingToggles[toggle];
    return CASTLING_TOGGLES.filter(isCastlingToggleEnabled).join('');
  }

  private computeCastlingToggles(): CastlingToggles<boolean> {
    const board = this.getBoard();
    if (this.variant === 'chess960') {
      const white = castlingRooksFromBoard(board, 'white');
      const black = castlingRooksFromBoard(board, 'black');
      return {
        K: defined(white.rookK),
        Q: defined(white.rookQ),
        k: defined(black.rookK),
        q: defined(black.rookQ),
      };
    }

    const chess960Castling = chess960CastlingSquares(this.chess960PositionId);
    const whiteKingOnE1 = board.king.intersect(board.white).has(parseSquare(chess960Castling.white.king)!);
    const blackKingOnE8 = board.king.intersect(board.black).has(parseSquare(chess960Castling.black.king)!);
    const whiteRooks = board.rook.intersect(board.white);
    const blackRooks = board.rook.intersect(board.black);
    return {
      K: whiteKingOnE1 && whiteRooks.has(parseSquare(chess960Castling.white.rookK)!),
      Q: whiteKingOnE1 && whiteRooks.has(parseSquare(chess960Castling.white.rookQ)!),
      k: blackKingOnE8 && blackRooks.has(parseSquare(chess960Castling.black.rookK)!),
      q: blackKingOnE8 && blackRooks.has(parseSquare(chess960Castling.black.rookQ)!),
    };
  }

  private getBoard(): Board {
    const boardFen = this.chessground?.getFen() || this.initialFen;
    return parseFen(boardFen).unwrap(
      setup => setup.board,
      _ => Board.empty(),
    );
  }

  private getSetup(): Setup {
    const board = this.getBoard();
    return {
      board,
      pockets: this.pockets,
      turn: this.turn,
      castlingRights: parseCastlingFen(board, this.castlingToggleFen()).unwrap(),
      epSquare: this.epSquare,
      remainingChecks: this.remainingChecks,
      halfmoves: this.halfmoves,
      fullmoves: this.fullmoves,
    };
  }

  private getRules(): Rules {
    return lichessRules(this.variant);
  }

  getFen(): FEN {
    return makeFen(this.getSetup());
  }

  getPosition(): Result<Position> {
    return setupPosition(this.getRules(), this.getSetup());
  }

  private getLegalFen(): FEN | undefined {
    return this.getPosition().unwrap(
      pos => makeFen(pos.toSetup()),
      _ => undefined,
    );
  }

  private isPlayable(): boolean {
    return this.getPosition().unwrap(
      pos => !pos.isEnd(),
      _ => false,
    );
  }

  // hopefully moved to chessops soon
  // https://github.com/niklasf/chessops/issues/154
  private getEnPassantOptions(fen: FEN): string[] {
    const unpackRank = (packedRank: string) =>
      Array.from(packedRank).reduce((accumulator, current) => {
        const parsedInt = parseInt(current);
        return accumulator + (parsedInt >= 1 ? 'x'.repeat(parsedInt) : current);
      }, '');
    const checkRank = (rank: string, regex: RegExp, offset: number, filesEnPassant: Set<number>) => {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(rank)) !== null) {
        filesEnPassant.add(match.index + offset);
      }
    };
    const filesEnPassant: Set<number> = new Set();
    const [positions, turn] = fen.split(' ');
    const ranks = positions.split('/');
    const unpackedRank = unpackRank(ranks[turn === 'w' ? 3 : 4]);
    checkRank(unpackedRank, /pP/g, turn === 'w' ? 0 : 1, filesEnPassant);
    checkRank(unpackedRank, /Pp/g, turn === 'w' ? 1 : 0, filesEnPassant);
    const [rank1, rank2] =
      filesEnPassant.size >= 1
        ? [unpackRank(ranks[turn === 'w' ? 1 : 6]), unpackRank(ranks[turn === 'w' ? 2 : 5])]
        : [null, null];
    return Array.from(filesEnPassant)
      .filter(e => rank1![e] === 'x' && rank2![e] === 'x')
      .map(e => String.fromCharCode('a'.charCodeAt(0) + e) + (turn === 'w' ? '6' : '3'));
  }

  getState(): EditorState {
    const legalFen = this.getLegalFen();
    return {
      fen: this.getFen(),
      legalFen,
      playable: ['standard', 'chess960', 'fromPosition'].includes(this.variant) && this.isPlayable(),
      enPassantOptions: legalFen ? this.getEnPassantOptions(legalFen) : [],
    };
  }

  makeAnalysisUrl(legalFen: FEN, orientation: Color = 'white'): string {
    const variant = this.variant === 'standard' ? '' : this.variant + '/';
    const chess960PositionId =
      this.chess960PositionId === undefined ? '' : `&position=${this.chess960PositionId}`;
    return `/analysis/${variant}${this.urlFen(legalFen)}?color=${orientation}${chess960PositionId}`;
  }

  makeEditorUrl(fen: FEN, orientation: Color = 'white'): string {
    if (fen === INITIAL_FEN && this.variant === 'standard' && orientation === 'white')
      return this.cfg.baseUrl;
    const variant = this.variant === 'standard' ? '' : '?variant=' + this.variant;
    const chess960PositionId =
      this.chess960PositionId === undefined ? '' : `&position=${this.chess960PositionId}`;
    const orientationParam = variant ? `&color=${orientation}` : `?color=${orientation}`;
    return `${this.cfg.baseUrl}/${this.urlFen(fen)}${variant}${orientationParam}${chess960PositionId}`;
  }

  bottomColor = (): Color =>
    this.chessground ? this.chessground.state.orientation : this.options.orientation || 'white';

  setCastlingToggle(id: CastlingToggle, value: boolean): void {
    this.castlingToggles[id] = value;
    this.guessCastlingToggles = false;
    this.onChange();
  }

  setTurn(turn: Color): void {
    this.turn = turn;
    this.epSquare = undefined;
    this.onChange();
  }

  setEnPassant(epSquare: Square | undefined): void {
    this.epSquare = epSquare;
    this.onChange();
  }

  startPosition = (): boolean =>
    this.setFen(
      this.variant === 'chess960' && this.chess960PositionId !== undefined
        ? chess960IdToFEN(this.chess960PositionId)
        : makeFen(defaultPosition(this.getRules()).toSetup()),
    );

  clearBoard = (): boolean => {
    this.guessCastlingToggles = this.variant !== 'antichess';
    const parts = EMPTY_FEN.split(' ');
    parts[1] = this.turn[0];
    return this.setFen(parts.join(' '));
  };

  loadNewFen(fen: FEN): void {
    if (fen === 'prompt') prompt('Paste FEN position').then(fen => fen && this.setFen(fen.trim()));
    else this.setFen(fen);
  }

  async loadFromImage(file: File | string): Promise<void> {
    try {
      const placement = await site.asset.loadEsm<VisionPlacement>('editor.vision', {
        init: typeof file === 'string' ? { url: file } : { file },
      });
      this.setOrientation(placement.orientation);
      if (!this.setFen(`${placement.boardFen} w - - 0 1`)) {
        throw new Error("Oops! Couldn't figure it out");
      }
    } catch (error) {
      alert(String(error));
    }
  }

  private readonly setSetup = (setup: Setup): void => {
    this.pockets = setup.pockets;
    this.turn = setup.turn;
    this.epSquare = setup.epSquare;
    this.remainingChecks = setup.remainingChecks;
    this.halfmoves = setup.halfmoves;
    this.fullmoves = setup.fullmoves;

    const castles = Castles.fromSetup(setup);
    this.castlingToggles['Q'] = defined(castles.rook.white.a) || setup.castlingRights.has(0);
    this.castlingToggles['K'] = defined(castles.rook.white.h) || setup.castlingRights.has(7);
    this.castlingToggles['q'] = defined(castles.rook.black.a) || setup.castlingRights.has(56);
    this.castlingToggles['k'] = defined(castles.rook.black.h) || setup.castlingRights.has(63);

    this.enabledCastlingToggles = this.computeCastlingToggles();
  };

  setFen = (fen: FEN): boolean =>
    parseFen(fen).unwrap(
      setup => {
        if (this.chessground) this.chessground.set({ fen });
        this.setSetup(setup);
        this.onChange();
        return true;
      },
      _ => false,
    );

  setVariant(variant: VariantKey, random960 = false): void {
    this.variant = variant;
    if (variant === 'crazyhouse') this.pockets ||= Material.empty();
    else this.pockets = undefined;
    if (variant === 'threeCheck') this.remainingChecks ||= RemainingChecks.default();
    else this.remainingChecks = undefined;
    if (random960) this.setRandom960Position();
    else this.onChange();
  }

  setOrientation(o: Color): void {
    this.options.orientation = o;
    if (this.chessground!.state.orientation !== o) this.chessground!.toggleOrientation();
    this.redraw();
  }

  set960Position(positionId: number): void {
    this.chess960PositionId = positionId;
    this.setFen(chess960IdToFEN(positionId));
  }

  setRandom960Position(): void {
    const id = randomPositionId();
    id !== this.chess960PositionId ? this.set960Position(id) : this.setRandom960Position();
  }

  urlFen(fen: FEN): string {
    return encodeURIComponent(fen).replace(/%20/g, '_').replace(/%2F/g, '/');
  }
}
