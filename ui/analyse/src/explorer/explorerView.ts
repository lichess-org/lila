import { capitalize } from 'lib/game';
import perfIcons from 'lib/game/perfIcons';
import { displayLocale, numberFormat } from 'lib/i18n';
import { licon, type LiconValue } from 'lib/licon';
import { bind, dataIcon, type MaybeVNode, type LooseVNodes, type VNode, hl, onInsert, icon } from 'lib/view';

import type AnalyseCtrl from '../ctrl';
import { view as renderConfig } from './explorerConfig';
import { MAX_ANALYSE_DEPTH, moveArrowAttributes, ucfirst } from './explorerUtil';
import {
  isOpening,
  isTablebase,
  type TablebaseCategory,
  type OpeningData,
  type OpeningMoveStats,
  type OpeningGame,
  type OpeningPlayer,
  type ExplorerDb,
  type ExplorerGameRef,
} from './interfaces';
import { showTablebase } from './tablebaseView';

function resultBar(move: OpeningMoveStats): VNode {
  const sum = move.white + move.draws + move.black;
  const section = (key: 'white' | 'black' | 'draws') => {
    const percent = (move[key] * 100) / sum;
    return hl(
      'span.' + key,
      { attrs: { style: 'width: ' + Math.round((move[key] * 1000) / sum) / 10 + '%' } },
      percent > 12 ? Math.round(percent) + (percent > 20 ? '%' : '') : '',
    );
  };
  return hl('div.bar', ['white', 'draws', 'black'].map(section));
}

function showMoveTable(ctrl: AnalyseCtrl, data: OpeningData): MaybeVNode {
  if (!data.moves.length) return null;
  const sumTotal = data.white + data.black + data.draws;
  const movesWithCurrent =
    data.moves.length > 1
      ? [
          ...data.moves,
          {
            white: data.white,
            black: data.black,
            draws: data.draws,
            uci: '',
            san: 'Σ',
          },
        ]
      : data.moves;

  return hl('table.moves', [
    hl('thead', [
      hl('tr', [
        hl('th', i18n.site.move),
        hl('th', { attrs: { colspan: 2 } }, i18n.site.games),
        hl('th', i18n.site.whiteDrawBlack),
      ]),
    ]),
    hl(
      'tbody',
      moveArrowAttributes(ctrl, { fen: data.fen, onClick: (_, uci) => uci && ctrl.explorerMove(uci) }),
      movesWithCurrent.map(move => {
        const total = move.white + move.draws + move.black;
        return hl(`tr${move.uci ? '' : '.sum'}`, { key: move.uci, attrs: { 'data-uci': move.uci } }, [
          hl(
            'td',
            { attrs: { title: move.opening ? `${move.opening.eco}: ${move.opening.name}` : '' } },
            move.san,
          ),
          hl('td', ((total / sumTotal) * 100).toFixed(0) + '%'),
          hl('td', bigNumberFormatter ? bigNumberFormatter.format(total) : numberFormat(total)),
          hl('td', { attrs: { title: moveStatsTooltip(ctrl, move) } }, resultBar(move)),
        ]);
      }),
    ),
  ]);
}

const bigNumberFormatter =
  window.Intl && Intl.NumberFormat ? new Intl.NumberFormat(displayLocale, { notation: 'compact' }) : null;

const playerText = (player: OpeningPlayer, showRatings: boolean) =>
  (player.title ? player.title + ' ' : '') +
  player.name +
  (showRatings && player.rating ? ` (${player.rating})` : '');

function moveStatsTooltip(ctrl: AnalyseCtrl, move: OpeningMoveStats): string {
  if (!move.uci) return 'Total';
  if (move.game) {
    const g = move.game;
    const result = g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '½-½';
    return `${playerText(g.white, ctrl.explorer.opts.showRatings)} ${result} ${playerText(g.black, ctrl.explorer.opts.showRatings)}`;
  }
  if (ctrl.explorer.opts.showRatings) {
    if (move.averageRating) return i18n.site.averageRatingX(move.averageRating);
    if (move.averageOpponentRating)
      return `Performance rating: ${move.performance}, average opponent: ${move.averageOpponentRating}`;
  }
  return '';
}

const showResult = (winner?: Color): VNode =>
  winner === 'white'
    ? hl('result.white', '1-0')
    : winner === 'black'
      ? hl('result.black', '0-1')
      : hl('result.draws', '½-½');

const gameKey = (game: OpeningGame): string => game.id || game.url;

function studyGameRef(game: OpeningGame): ExplorerGameRef | undefined {
  if (game.id) return { gameId: game.id };
  const [, roundId, chapterId] = game.url.match(/\/broadcast\/[^/]+\/[^/]+\/(\w{8})\/(\w{8})$/) || [];
  return chapterId ? { roundId, chapterId } : undefined;
}

function showGameTable(ctrl: AnalyseCtrl, fen: FEN, title: string, games: OpeningGame[]): MaybeVNode {
  if (!ctrl.explorer.withGames || !games.length) return null;
  const openedKey = ctrl.explorer.gameMenu();
  const isMasters = ctrl.explorer.db() === 'masters';
  return hl('table.games', [
    hl('thead', [hl('tr', [hl('th.title', { attrs: { colspan: isMasters ? 4 : 5 } }, title)])]),
    hl(
      'tbody',
      moveArrowAttributes(ctrl, { fen }),
      games.map(game =>
        openedKey === gameKey(game)
          ? gameActions(ctrl, game)
          : hl(
              'tr',
              {
                key: gameKey(game),
                attrs: {
                  'data-uci': game.uci || '',
                  ...(!game.id && { title: [game.broadcastName, game.round].filter(Boolean).join(', ') }),
                },
                hook: bind('click', () => {
                  if (ctrl.study?.members.canContribute() && studyGameRef(game)) {
                    ctrl.explorer.gameMenu(gameKey(game));
                    ctrl.redraw();
                  } else openGame(ctrl, game);
                }),
              },
              [
                ctrl.explorer.opts.showRatings &&
                  hl(
                    'td.game-rating',
                    [game.white, game.black].map(p => hl('div', p.rating)),
                  ),
                hl(
                  'td.game-players',
                  [game.white, game.black].map(p =>
                    hl('div', [
                      p.title
                        ? hl('span.utitle', { attrs: { 'data-bot': p.title === 'BOT' } }, p.title + '\xa0')
                        : null,
                      p.name,
                    ]),
                  ),
                ),
                hl('td', showResult(game.winner)),
                hl('td.game-date', game.month || game.year),
                !isMasters &&
                  hl(
                    'td.game-type',
                    game.speed && icon(perfIcons[game.speed])({ title: ucfirst(game.speed) }),
                  ),
              ],
            ),
      ),
    ),
  ]);
}

function openGame(ctrl: AnalyseCtrl, game: OpeningGame) {
  if (!game.id) {
    window.open(game.url, '_blank');
    return;
  }
  const orientation = ctrl.chessground.state.orientation;
  const fenParam = ctrl.node.ply > 0 ? '?fen=' + ctrl.node.fen : '';
  const prefix = ctrl.explorer.db() === 'masters' ? '/import/master/' : '/game/';
  const url = prefix + game.id + '/' + orientation + fenParam;
  window.open(url, '_blank');
}

function gameActions(ctrl: AnalyseCtrl, game: OpeningGame): VNode {
  const ref = studyGameRef(game);
  const send = (insert: boolean) => {
    if (ref) ctrl.study!.explorerGame(ref, insert);
    ctrl.explorer.gameMenu(null);
    ctrl.redraw();
  };
  return hl('tr', { key: gameKey(game) + '-m' }, [
    hl('td.game_menu', { attrs: { colspan: ctrl.explorer.db() === 'masters' ? 4 : 5 } }, [
      hl(
        'div.game_title',
        `${playerText(game.white, false)} - ${playerText(game.black, false)}, ${showResult(game.winner).text}, ${game.year}`,
      ),
      hl('div.menu', [
        hl('a.text', { attrs: dataIcon(licon.Eye), hook: bind('click', () => openGame(ctrl, game)) }, 'View'),
        ctrl.study &&
          hl(
            'a.text',
            { attrs: dataIcon(licon.BubbleSpeech), hook: bind('click', () => send(false), ctrl.redraw) },
            'Cite',
          ),
        ctrl.study &&
          hl(
            'a.text',
            { attrs: dataIcon(licon.PlusButton), hook: bind('click', () => send(true), ctrl.redraw) },
            'Insert',
          ),
        hl(
          'a.text',
          { attrs: dataIcon(licon.X), hook: bind('click', () => ctrl.explorer.gameMenu(null), ctrl.redraw) },
          'Close',
        ),
      ]),
    ]),
  ]);
}

const closeButton = (ctrl: AnalyseCtrl): VNode =>
  hl(
    'button.button.button-empty.text',
    { attrs: dataIcon(licon.X), hook: bind('click', ctrl.toggleExplorer, ctrl.redraw) },
    i18n.site.close,
  );

const showEmpty = (ctrl: AnalyseCtrl, data?: OpeningData): VNode => {
  const isTooDeep = ctrl.explorer.root.node.ply >= MAX_ANALYSE_DEPTH;
  return hl('div.data.empty', [
    explorerTitle(ctrl),
    openingTitle(ctrl, data),
    hl('div.message', [
      hl('strong', isTooDeep ? i18n.site.maxDepthReached : i18n.site.noGameFound),
      data?.queuePosition
        ? hl('p.explanation', `Indexing ${data.queuePosition} other players first ...`)
        : !(ctrl.explorer.config.fullHouse() || isTooDeep) &&
          hl('p.explanation', i18n.site.maybeIncludeMoreGamesFromThePreferencesMenu),
    ]),
  ]);
};

const showGameEnd = (ctrl: AnalyseCtrl, title: string): VNode =>
  hl('div.data.empty', [
    hl('div.title', i18n.site.gameOver),
    hl('div.message', [icon(licon.InfoCircle)(), hl('h3', title), closeButton(ctrl)]),
  ]);

const openingTitle = (ctrl: AnalyseCtrl, data?: OpeningData) => {
  const opening = data?.opening;
  if (opening) {
    const title = `${opening.eco} ${opening.name}`;
    return hl(
      'div.title',
      { attrs: { title } },
      hl('a', { attrs: { href: `/opening/${opening.name}`, target: '_blank' } }, title),
    );
  }
  return hl('div.title', showTitle(ctrl.data.game.variant));
};

let lastShow: MaybeVNode;
export const clearLastShow = () => {
  lastShow = undefined;
};

function show(ctrl: AnalyseCtrl): MaybeVNode {
  const data = ctrl.explorer.current();
  if (data && isOpening(data)) {
    const moveTable = showMoveTable(ctrl, data);
    const recentTable = showGameTable(ctrl, data.fen, i18n.site.recentGames, data.recentGames || []);
    const topTable = showGameTable(ctrl, data.fen, i18n.site.topGames, data.topGames || []);
    if (moveTable || recentTable || topTable)
      lastShow = hl('div.data', [
        explorerTitle(ctrl),
        data?.opening && openingTitle(ctrl, data),
        moveTable,
        topTable,
        recentTable,
      ]);
    else lastShow = showEmpty(ctrl, data);
  } else if (data && isTablebase(data)) {
    const row = (category: TablebaseCategory, title: string, tooltip?: string) =>
      showTablebase(
        ctrl,
        data.fen,
        title,
        tooltip,
        data.moves.filter(m => m.category === category),
      );
    if (data.moves.length)
      lastShow = hl('div.data', [
        row('loss', i18n.site.winning),
        row('unknown', i18n.site.unknown),
        row('syzygy-loss', i18n.site.winOr50MovesByPriorMistake, i18n.site.unknownDueToRounding),
        row('maybe-loss', 'Win or 50 moves'),
        row('blessed-loss', i18n.site.winPreventedBy50MoveRule),
        row('draw', i18n.site.drawn),
        row('cursed-win', i18n.site.lossSavedBy50MoveRule),
        row('maybe-win', 'Loss or 50 moves'),
        row('syzygy-win', i18n.site.lossOr50MovesByPriorMistake, i18n.site.unknownDueToRounding),
        row('win', i18n.site.losing),
      ]);
    else if (data.checkmate) lastShow = showGameEnd(ctrl, i18n.site.checkmate);
    else if (data.stalemate) lastShow = showGameEnd(ctrl, i18n.site.stalemate);
    else if (data.variant_win || data.variant_loss) lastShow = showGameEnd(ctrl, 'variantEnding');
    else lastShow = showEmpty(ctrl);
  }
  return lastShow;
}

const explorerTitle = (ctrl: AnalyseCtrl) => {
  const explorer = ctrl.explorer;
  const config = explorer.config;
  const configOpened = config.data.open();
  const playerName = config.data.playerName.value();
  const masterDbExplanation = i18n.site.masterDbExplanation(2200, '1952', '2026-01');
  const broadcastsDbExplanation = 'OTB games from Lichess broadcasts (experimental)';
  const db = explorer.db();
  const data = explorer.current();
  const queuePosition = data && isOpening(data) && data.queuePosition;

  const otherLink = (name: string, title: string) =>
    hl(
      'button.button-link',
      {
        key: name,
        attrs: { title },
        hook: bind(
          'click',
          () => {
            config.data.db(name.toLowerCase() as ExplorerDb);
            document.querySelector('.explorer-box')?.scrollTo({
              top: 0,
            });
          },
          explorer.reload,
        ),
      },
      name,
    );
  const active = (nodes: LooseVNodes, title: string, icon: LiconValue) =>
    hl(
      'span.active.text.' + db,
      {
        attrs: { title, ...dataIcon(icon) },
        hook: db === 'player' ? bind('click', config.toggleColor, explorer.reload) : undefined,
      },
      nodes,
    );

  return hl('div.explorer-title', [
    db === 'masters'
      ? active([hl('strong', 'Masters'), ' database'], masterDbExplanation, licon.Book)
      : explorer.config.allDbs.includes('masters') && otherLink('Masters', masterDbExplanation),
    db === 'lichess'
      ? active([hl('strong', 'Lichess'), ' database'], i18n.site.lichessDbExplanation, licon.Logo)
      : otherLink('Lichess', i18n.site.lichessDbExplanation),
    db === 'player'
      ? playerName
        ? active(
            [
              hl(`strong${playerName.length > 14 ? '.long' : ''}`, playerName),
              ` ${i18n.site[`as${capitalize(config.data.color())}`]}`,
              explorer.isIndexing() &&
                !configOpened &&
                hl('icon.ddloader', {
                  attrs: {
                    title: queuePosition
                      ? `Indexing ${queuePosition} other players first ...`
                      : 'Indexing ...',
                  },
                }),
            ],
            i18n.site.switchSides,
            licon.User,
          )
        : active([hl('strong', 'Player'), ' database'], '', licon.User)
      : hl(
          'button.button-link.player',
          {
            key: 'player',
            hook: bind(
              'click',
              () => {
                config.selectPlayer(playerName || 'me');
                if (explorer.db() !== 'player') {
                  config.data.db('player');
                  config.data.open(!explorer.requiresAuth());
                }
              },
              explorer.reload,
            ),
          },
          i18n.site.player,
        ),
    explorer.config.allDbs.includes('broadcasts') &&
      (db === 'broadcasts'
        ? active([hl('strong', 'Broadcasts'), ' database'], broadcastsDbExplanation, licon.RadioTower)
        : otherLink('Broadcasts', broadcastsDbExplanation)),
    hl('button.fbt.toconf', {
      attrs: {
        'aria-label': configOpened ? 'Close configuration' : 'Open configuration',
        ...dataIcon(configOpened ? licon.X : licon.Gear),
      },
      hook: bind('click', () => config.toggleOpen(), ctrl.redraw),
    }),
  ]);
};

const showTitle = (variant: Variant) =>
  ['standard', 'fromPosition'].includes(variant.key)
    ? i18n.site.openingExplorer
    : i18n.site.xOpeningExplorer(variant.name);

const showConfig = (ctrl: AnalyseCtrl): VNode =>
  hl('div.config', [explorerTitle(ctrl), renderConfig(ctrl.explorer.config)]);

const showFailing = (ctrl: AnalyseCtrl) =>
  hl('div.data.empty', [
    explorerTitle(ctrl),
    hl('div.message', [
      hl('h3', 'Oops, sorry!'),
      hl('p.explanation', ctrl.explorer.failing()?.toString()),
      closeButton(ctrl),
    ]),
  ]);

const showAnon = (ctrl: AnalyseCtrl) =>
  hl('div.data.empty', [
    explorerTitle(ctrl),
    hl('div.message', [
      hl('p.explanation', i18n.site.youNeedAnAccountToDoThat),
      hl(
        'a.button.button-empty.text',
        { attrs: { ...dataIcon(licon.Checkmark), href: '/signup' } },
        i18n.site.signUp,
      ),
      closeButton(ctrl),
    ]),
  ]);

let lastFen: FEN = '';

export default function (ctrl: AnalyseCtrl): MaybeVNode {
  const { explorer } = ctrl;

  if (!explorer.enabled() || ctrl.study?.practice) return undefined;

  const data = explorer.current();
  const configOpened = explorer.config.data.open();
  const loading = !configOpened && (explorer.loading() || (!data && !explorer.failing()));
  const content = explorer.requiresAuth()
    ? showAnon(ctrl)
    : configOpened
      ? showConfig(ctrl)
      : explorer.failing()
        ? showFailing(ctrl)
        : show(ctrl);

  return hl(
    `section.explorer-box.sub-box${configOpened ? '.explorer__config' : ''}`,
    {
      class: { loading, reduced: !configOpened && (!!explorer.failing() || explorer.movesAway() > 2) },
      hook: {
        ...onInsert(elem => {
          elem.scrollTop = 0;
        }),
        postpatch(_, vnode) {
          if (!data || lastFen === data.fen) return;
          (vnode.elm as HTMLElement).scrollTop = 0;
          lastFen = data.fen;
        },
      },
    },
    [hl('div.overlay'), content],
  );
}
