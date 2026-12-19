import { COLORS } from 'chessops';

import { type Prop, type Toggle, myUserId, notNull, prop, toggle } from 'lib';
import { api } from 'lib/api';
import { fixCrazySan } from 'lib/game/chess';
import { plyPrefix } from 'lib/game/nodePGN';
import { pubsub } from 'lib/pubsub';

import type { BothClocks, ChapterId, ServerClockMsg, TagArray } from '@/study/interfaces';
import type StudyCtrl from '@/study/studyCtrl';

import type { RelayData, LogEvent, RelaySync, RelayRound } from './interfaces';
import { LiveboardPlugin } from './liveboardPlugin';
import RelayPlayers from './relayPlayers';
import RelayStats from './relayStats';
import RelayTeamLeaderboard from './relayTeamLeaderboard';
import RelayTeams from './relayTeams';
import { VideoPlayer } from './videoPlayer';

export const relayTabs = ['overview', 'boards', 'teams', 'players', 'stats', 'team-results'] as const;
export type RelayTab = (typeof relayTabs)[number];
type StreamInfo = [string, { name: string; lang: string }];

export default class RelayCtrl {
  readonly round: RelayRound;
  log: LogEvent[] = [];
  cooldown = false;
  tourShow: Toggle;
  roundSelectShow: Toggle;
  tourSelectShow: Toggle;
  tab: Prop<RelayTab>;
  teams?: RelayTeams;
  players: RelayPlayers;
  teamLeaderboard: RelayTeamLeaderboard;
  stats: RelayStats;
  streams: StreamInfo[] = [];
  showStreamerMenu = toggle(false);
  videoPlayer?: VideoPlayer;
  liveboardPlugin?: LiveboardPlugin;

  constructor(
    private readonly study: StudyCtrl,
    public readonly data: RelayData,
  ) {
    this.round = this.data.rounds.find(r => r.id === this.study.data.id)!;
    this.tourShow = toggle((location.pathname.split('/broadcast/')[1].match(/\//g) || []).length < 3, v =>
      v ? study.ctrl.ceval.reset() : study.ctrl.startCevalIfEnabled(),
    );
    this.tourSelectShow = toggle(false, this.study.ctrl.redraw);
    this.roundSelectShow = toggle(false, this.study.ctrl.redraw);
    const chat = study.ctrl.opts.chat;
    if (chat) {
      const liveboardDisabled = () => site.blindMode || this.tourShow() || !study.multiBoard.showResults();
      this.liveboardPlugin = new LiveboardPlugin(
        study,
        this.round,
        liveboardDisabled,
        study.chapterSelect.get(),
      );
      chat.plugin = this.liveboardPlugin;
      chat.positionRef = {
        title: i18n.broadcast.mentionPositionInChat,
        available: this.chatPositionRefAvailable,
        text: this.chatPositionRefText,
        jump: this.chatPositionRefJump,
      };
    }

    const locationTab = location.hash.replace(/^#([\w-]+).*$/, '$1') as RelayTab;
    const initialTab = relayTabs.includes(locationTab)
      ? locationTab
      : this.study.chapters.list.looksNew()
        ? 'overview'
        : 'boards';
    this.tab = prop<RelayTab>(initialTab);
    this.teams = data.tour.teamTable
      ? new RelayTeams(
          this.data.tour,
          this.round,
          study.multiCloudEval,
          study.chapterSelect,
          this.roundPath,
          this.redraw,
        )
      : undefined;
    this.players = new RelayPlayers(
      data.tour,
      () => this.openTab('players'),
      study.ctrl.isEmbed,
      () => (study.multiBoard.showResults() ? undefined : this.round.id),
      fideId => data.photos[fideId],
      this.redraw,
      data.group,
    );
    this.teamLeaderboard = new RelayTeamLeaderboard(
      this.data.tour.id,
      () => this.openTab('team-results'),
      this.redraw,
      this.players,
    );
    this.stats = new RelayStats(this.round, this.redraw);
    if (data.videoUrls?.[0] || this.isPinnedStreamOngoing())
      this.videoPlayer = new VideoPlayer(
        {
          embed: this.data.videoUrls?.[0] || false,
          redirect: this.data.videoUrls?.[1] || this.data.pinned?.redirect,
          image: this.data.tour.image,
          text: this.data.pinned?.text,
        },
        this.redraw,
      );
    const curatedStreams = this.curatedStreams();
    this.streams.push(...curatedStreams);
    pubsub.on('socket.in.crowd', d => {
      const s: StreamInfo[] = [...curatedStreams, ...(d.streams ?? [])];
      if (this.streams.length === s.length && this.streams.every(([id], i) => id === s[i][0])) return;
      this.streams = s;
      this.redraw();
    });
    if (this.study.members.canContribute()) api.pubsub = pubsub;
    setInterval(study.ctrl.redraw, 1000);
  }

  redraw = () => {
    this.study.ctrl.redraw();
    this.study.updateHistoryAndAddressBar();
  };

  openTab = (t: RelayTab) => {
    this.players.closePlayer();
    this.teamLeaderboard.closeTeam();
    this.tab(t);
    this.tourShow(true);
    this.redraw();
  };

  onChapterChange = (id: ChapterId) => {
    if (this.tourShow()) {
      this.tourShow(false);
    }
    this.liveboardPlugin?.setChapterId(id);
    if (
      this.study.vm.toolTab() === 'serverEval' &&
      !this.study.members.canContribute() &&
      !this.study.data.chapter.serverEval
    )
      this.study.vm.toolTab('multiBoard');
    this.redraw();
  };

  private readonly chatPositionRefAvailable = (): boolean => !this.tourShow();

  // e.g. "board 5 23... Nf6", which the chat turns into a link back to this move
  private readonly chatPositionRefText = (): string | undefined => {
    if (!this.chatPositionRefAvailable()) return undefined;
    const board = this.study.chapters.list.all().findIndex(c => c.id === this.study.data.chapter.id) + 1;
    if (!board) return undefined;
    const node = this.study.ctrl.node;
    const move = node.san && this.study.ctrl.onMainline ? ` ${plyPrefix(node)}${fixCrazySan(node.san)}` : '';
    return `board ${board}${move}`;
  };

  private readonly chatPositionRefJump = async (board: number, ply?: Ply) => {
    const chapter = this.study.chapters.list.get(board);
    const onLoad = () => ply && this.study.ctrl.jumpToMain(ply);
    if (chapter) await this.study.setChapter(chapter.id, false, onLoad);
  };

  lastMoveAt = (id: ChapterId): number | undefined => this.study.chapters.list.get(id)?.lastMoveAt;

  setSync = (v: boolean) => {
    this.study.ctrl.socket.send('relaySync', v);
    this.redraw();
  };

  loading = () => !this.cooldown && this.data.sync?.ongoing;

  setClockToChapterPreview = (msg: ServerClockMsg, clocks: BothClocks) => {
    const cp = this.study.chapters.list.get(msg.p.chapterId);
    if (cp?.players)
      COLORS.forEach((color, i) => {
        const clock = clocks[i];
        if (notNull(clock)) cp.players![color].clock = clock;
      });
  };

  fullRoundName = () => `${this.data.tour.name} - ${this.round.name}`;

  tourPath = () => `/broadcast/${this.data.tour.slug}/${this.data.tour.id}`;
  roundPath = (round?: RelayRound) => {
    const r = round || this.round;
    return `/broadcast/${this.data.tour.slug}/${r.slug}/${r.id}`;
  };
  roundUrlWithHash = (round?: RelayRound) => `${this.roundPath(round)}#${this.tab()}`;
  updateAddressBar = (tourUrl: string, roundUrl: string) => {
    const tab = this.tab();
    const tabHash = () =>
      tab === 'overview'
        ? ''
        : tab === 'players'
          ? this.players.tabHash()
          : tab === 'team-results'
            ? this.teamLeaderboard.tabHash()
            : `#${tab}`;
    const url = this.tourShow() ? `${tourUrl}${tabHash()}` : roundUrl;
    // when jumping from a tour tab to another page, remember which tour tab we were on.
    if (!this.tourShow() && location.href.includes('#')) history.pushState({}, '', url);
    else history.replaceState({}, '', url);
  };

  isOfficial = () => !!this.data.tour.tier;

  isStreamer = () => this.streams.some(([id]) => id === myUserId());

  private readonly isRoundStreamable = () =>
    !this.round.finishedAt && Date.now() >= this.round.startsAt! - 1000 * 3600;

  isPinnedStreamOngoing = () => !!this.data.pinned && this.isRoundStreamable();

  // admin-curated streams, listed before the Lichess streamers
  private readonly curatedStreams = (): StreamInfo[] => {
    if (!this.isRoundStreamable()) return [];
    const streams: StreamInfo[] = (this.data.extraStreams ?? []).map((name, i) => [
      `xs:${i}`,
      { name, lang: '' },
    ]);
    if (this.data.pinned) streams.unshift(['ps', { name: this.data.pinned.name, lang: '' }]);
    return streams;
  };

  userClosedTheVideoEmbed() {
    return document.cookie.includes('relayVideo=no');
  }

  onAddNode = () => {
    if (!this.round.ongoing) {
      // we have a move, set the current round as started
      this.round.ongoing = true;
      this.round.startsAt = this.round.startsAt || Date.now();
      this.data.delayedUntil = undefined;
    }
  };

  onNewTags = (chap: ChapterId, tags: TagArray[]) =>
    this.teams?.onNewTags(chap, tags, this.study.chapters.list, this.round.customScoring);

  private readonly socketHandlers = {
    relaySync: (sync: RelaySync) => {
      this.data.sync = {
        ...sync,
        log: this.data.sync?.log || sync.log,
      };
      this.redraw();
    },
    relayLog: (event: LogEvent) => {
      if (!this.data.sync) return;
      this.data.sync.log.push(event);
      this.data.sync.log = this.data.sync.log.slice(-20);
      this.cooldown = true;
      setTimeout(() => {
        this.cooldown = false;
        this.redraw();
      }, 4500);
      this.redraw();
    },
  };

  socketHandler = (t: string, d: any): boolean => {
    const handler = (this.socketHandlers as SocketHandlers)[t];
    if (handler && d.id === this.study.data.id) {
      handler(d);
      return true;
    }
    return false;
  };
}
