import { INITIAL_FEN } from 'chessops/fen';
import { opposite } from 'chessops/util';
import type Sortable from 'sortablejs';

import { blurIfPrimaryClick, defined, prop, type Prop, scrollToInnerSelector } from 'lib';
import { fenColor } from 'lib/game/chess';
import { licon } from 'lib/licon';
import { type VNode, bind, hl, alert, icon, button } from 'lib/view';

import type AnalyseCtrl from '../ctrl';
import type { StudySocketSend } from '../socket';
import { StudyChapterEditForm } from './chapterEditForm';
import { StudyChapterNewForm } from './chapterNewForm';
import { federations, localizedName } from './fideFeds';
import type {
  LocalPaths,
  StudyChapter,
  StudyChapterConfig,
  ChapterPreview,
  TagArray,
  ServerNodeMsg,
  ChapterPreviewFromServer,
  ChapterId,
  StudyPlayerFromServer,
  StudyPlayer,
  ChapterSelect,
  StatusStr,
} from './interfaces';
import type StudyCtrl from './studyCtrl';

/* read-only interface for external use */
export class StudyChapters {
  constructor(private readonly list: Prop<ChapterPreview[]>) {}
  all = () => this.list();
  get = (id: ChapterId | number) => {
    const str = id.toString();
    const number = str.length < 4 && parseInt(str);
    return number ? this.list()[number - 1] : this.list().find(c => c.id === id);
  };
  size = () => this.list().length;
  first = () => this.list()[0];
  looksNew = () => {
    const cs = this.all();
    return cs.length === 1 && cs[0].name === 'Chapter 1';
  };
  maxChapters = 64;
}

export default class StudyChaptersCtrl {
  store: Prop<ChapterPreview[]> = prop([]);
  list: StudyChapters;
  newForm: StudyChapterNewForm;
  editForm: StudyChapterEditForm;
  localPaths: LocalPaths = {};
  scroller = new StudyChapterScroller();
  selection: ChapterSelection;

  constructor(
    initChapters: ChapterPreviewFromServer[],
    readonly send: StudySocketSend,
    readonly isBroadcast: boolean,
    setTab: () => void,
    chapterConfig: (id: string) => Promise<StudyChapterConfig>,
    root: AnalyseCtrl,
    private readonly currentChapter: () => StudyChapter,
  ) {
    this.list = new StudyChapters(this.store);
    this.selection = new ChapterSelection(this.list, () => this.currentChapter().id);
    this.loadFromServer(initChapters);
    this.newForm = new StudyChapterNewForm(send, this.list, isBroadcast, setTab, root, currentChapter);
    this.editForm = new StudyChapterEditForm(send, chapterConfig, isBroadcast, root.redraw);
  }

  sort = (ids: string[]) => this.send('sortChapters', ids);
  toggleNewForm = () => {
    if (this.newForm.isOpen()) this.newForm.close();
    else if (this.list.size() < this.list.maxChapters) this.newForm.open();
    else
      alert(
        `You have reached the limit of ${this.list.maxChapters} chapters per study. Please create a new study.`,
      );
  };
  loadFromServer = (chapters: ChapterPreviewFromServer[]) => {
    this.store(
      chapters.map(c => ({
        ...c,
        fen: c.fen || INITIAL_FEN,
        players: c.players ? this.convertPlayersFromServer(c.players) : undefined,
        orientation: c.orientation || 'white',
        playing: defined(c.lastMove) && c.status === '*',
        lastMoveAt: defined(c.thinkTime) ? Date.now() - 1000 * c.thinkTime : undefined,
      })),
    );
    this.selection.prune();
  };
  private readonly convertPlayersFromServer = (players: PairOf<StudyPlayerFromServer>) => {
    const conv: StudyPlayer[] = players.map(convertPlayerFromServer);
    return { white: conv[0], black: conv[1] };
  };

  addNode = (d: ServerNodeMsg) => {
    const pos = d.p;
    const node = d.n;
    const cp = this.list.get(pos.chapterId);
    if (cp) {
      const onRelayPath = d.relayPath === d.p.path + d.n.id;
      if (onRelayPath || !d.relayPath) {
        cp.fen = node.fen;
        cp.lastMove = node.uci;
        cp.check = node.san?.includes('#') ? '#' : node.san?.includes('+') ? '+' : undefined;
      }
      if (onRelayPath) {
        cp.lastMoveAt = Date.now();
        const playerWhoMoved = cp.players?.[opposite(fenColor(cp.fen))];
        if (playerWhoMoved) playerWhoMoved.clock = node.clock;
      }
    }
  };

  setTags = (id: ChapterId, tags: TagArray[]) => {
    const chap = this.list.get(id);
    const result = findTag(tags, 'result');
    if (chap && result) chap.status = result.replace(/1\/2/g, '½') as StatusStr;
  };

  hasPlayingChapter = () => this.list.all().some(c => c.playing);
}

export const convertPlayerFromServer = <A extends StudyPlayerFromServer>(player: A) => {
  const i18nName = player.fed && localizedName(player.fed);
  const fedName = player.fed && federations?.[player.fed]?.[0];
  return {
    ...player,
    fed: player.fed && fedName ? { id: player.fed, name: fedName, i18nName } : undefined,
  };
};

export function isFinished(c: StudyChapter) {
  const result = findTag(c.tags, 'result');
  return !!result && result !== '*';
}

export const findTag = (tags: TagArray[], name: string) => tags.find(t => t[0].toLowerCase() === name)?.[1];

export const looksLikeLichessGame = (tags: TagArray[]) =>
  !!findTag(tags, 'site')?.match(new RegExp(location.hostname + '/\\w{8}$'));

export const gameLinkAttrs = (roundPath: string, game: { id: ChapterId }) => ({
  href: `${roundPath}/${game.id}`,
});
export const gameLinksListener = (select: ChapterSelect) => (elm: HTMLElement) =>
  elm.addEventListener(
    'click',
    async e => {
      let target = e.target as HTMLLinkElement;
      while (target && target.tagName !== 'A') target = target.parentNode as HTMLLinkElement;
      const href = target?.href;
      const id = target?.dataset['board'] || href?.match(/^[^?#]*/)?.[0].slice(-8);
      if (id && select.is(id)) {
        if (!href?.match(/[?&]embed=/)) e.preventDefault();
        await select.set(id);
      }
    },
    { passive: false },
  );

function onListUpdate({ chapters, members, redraw }: StudyCtrl, vnode: VNode) {
  const vData = vnode.data!.li!;
  const el = vnode.elm as HTMLElement;

  chapters.scroller.scrollIfNeeded(el);

  if (members.canContribute() && chapters.list.size() > 1 && !vData.sortable) {
    site.asset.loadEsm<typeof Sortable>('sortable.esm', { npm: true }).then(s => {
      vData.sortable = s.create(el, {
        draggable: '.draggable',
        handle: 'ontouchstart' in window ? 'span' : undefined,
        onStart: e => {
          vData.order = vData.sortable.toArray();
          vData.dragged = draggedGroup(el, chapters.selection, e.item);
          for (const c of vData.dragged) if (c !== e.item) c.classList.add('dragged-along');
        },
        onMove: e => {
          const group: HTMLElement[] = vData.dragged ?? [];
          if (group.length < 2) return true;
          // move the block until the grabbed chapter reaches the hovered one, instead of letting sortable do it
          const rows = Array.from(el.children);
          const steps = rows.indexOf(e.related) - rows.indexOf(e.dragged);
          for (let i = 0; i < Math.abs(steps); i++) shiftBlock(el, group, steps > 0);
          return false;
        },
        onEnd: () => {
          const group: HTMLElement[] = vData.dragged ?? [];
          vData.dragged = undefined;
          for (const c of group) c.classList.remove('dragged-along');
          if (group.length < 2 && chapters.selection.clear()) redraw();
          const order: string[] = vData.sortable.toArray();
          if (order.join(',') !== vData.order?.join(',')) chapters.sort(order);
        },
      });
    });
  }
}

const draggedGroup = (list: HTMLElement, selection: ChapterSelection, item: HTMLElement): HTMLElement[] => {
  const id = item.dataset['id'];
  if (!id || !selection.has(id) || selection.size() < 2) return [item];
  return Array.from(list.children).filter(c =>
    selection.has((c as HTMLElement).dataset['id'] ?? ''),
  ) as HTMLElement[];
};

export const shiftBlock = (list: HTMLElement, group: HTMLElement[], down: boolean) => {
  const last = group[group.length - 1];
  const neighbor = down ? last.nextElementSibling : group[0].previousElementSibling;
  if (neighbor) list.insertBefore(neighbor, down ? group[0] : last.nextSibling);
};

export function view(ctrl: StudyCtrl): VNode {
  const canContribute = ctrl.members.canContribute();
  const current = ctrl.currentChapter();

  return hl('div.study__chapters', [
    hl(
      'div.study-list',
      {
        hook: {
          insert(vnode) {
            vnode.data!.li = {};
            ctrl.chapters.scroller.request('instant');
            onListUpdate(ctrl, vnode);
          },
          postpatch(old, vnode) {
            vnode.data!.li = old.data!.li;
            onListUpdate(ctrl, vnode);
          },
          destroy: vnode => {
            const sortable: Sortable = vnode.data!.li!.sortable;
            if (sortable) sortable.destroy();
          },
        },
      },
      ctrl.chapters.list.all().map((chapter, i) => {
        const editing = ctrl.chapters.editForm.isEditing(chapter.id);
        const active = !ctrl.vm.loading && current?.id === chapter.id;
        return hl(
          'button',
          {
            key: chapter.id,
            attrs: { 'data-id': chapter.id },
            class: {
              active,
              editing,
              draggable: canContribute,
              selected: canContribute && ctrl.chapters.selection.has(chapter.id),
            },
            on: {
              click: e => {
                const selection = ctrl.chapters.selection;
                if (canContribute && (e.shiftKey || e.ctrlKey || e.metaKey)) {
                  if (e.shiftKey) selection.extendTo(chapter.id);
                  else selection.toggle(chapter.id);
                  ctrl.redraw();
                } else {
                  if (selection.reset(chapter.id)) ctrl.redraw();
                  ctrl.setChapter(chapter.id);
                }
                blurIfPrimaryClick(e);
              },
            },
          },
          [
            hl('span', i + 1),
            hl('h3', chapter.name),
            chapter.status && hl('res', chapter.status),
            canContribute &&
              button(
                '.act',
                {
                  on: {
                    click: e => {
                      if (ctrl.chapters.selection.reset(chapter.id)) ctrl.redraw();
                      ctrl.chapters.editForm.toggle(chapter);
                      e.stopPropagation();
                      blurIfPrimaryClick(e);
                    },
                  },
                },
                icon(licon.Gear)({ title: i18n.study.editChapter }),
              ),
          ],
        );
      }),
    ),
    ctrl.members.canContribute() &&
      hl(
        'button.add',
        {
          hook: bind(
            'click',
            e => {
              blurIfPrimaryClick(e);
              ctrl.chapters.toggleNewForm();
            },
            ctrl.redraw,
          ),
        },
        [icon(licon.PlusButton)(), hl('h3', i18n.study.addNewChapter)],
      ),
  ]);
}

export class ChapterSelection {
  private readonly ids = new Set<ChapterId>();
  private anchor?: ChapterId;

  constructor(
    private readonly list: StudyChapters,
    private readonly current: () => ChapterId,
  ) {}

  has = (id: ChapterId) => this.ids.has(id);
  size = () => this.ids.size;
  // returns whether anything was deselected
  clear = () => {
    const some = this.ids.size > 0;
    this.ids.clear();
    return some;
  };
  reset = (anchor: ChapterId) => {
    this.anchor = anchor;
    return this.clear();
  };
  // ignored if it would leave a gap in the selection
  toggle = (id: ChapterId) => {
    const next = new Set(this.ids);
    // the open chapter counts as selected when starting from nothing
    if (!next.size) next.add(this.current());
    if (!this.ids.size && id === this.current()) next.add(id);
    else if (!next.delete(id)) next.add(id);
    if (!this.isContiguous(next)) return;
    this.ids.clear();
    for (const i of next) this.ids.add(i);
    this.anchor = id;
  };
  extendTo = (id: ChapterId) => {
    const ids = this.list.all().map(c => c.id);
    const to = ids.indexOf(id);
    if (to === -1) return;
    const from = Math.max(ids.indexOf(this.anchor ?? this.current()), 0);
    this.ids.clear();
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) this.ids.add(ids[i]);
    this.anchor ??= ids[from];
  };
  prune = () => {
    for (const id of this.ids) if (!this.list.all().some(c => c.id === id)) this.ids.delete(id);
    if (!this.isContiguous(this.ids)) this.ids.clear();
  };
  private readonly isContiguous = (ids: Set<ChapterId>) => {
    const at = this.list.all().flatMap((c, i) => (ids.has(c.id) ? [i] : []));
    return at.length < 2 || at[at.length - 1] - at[0] === at.length - 1;
  };
}

export class StudyChapterScroller {
  request: Prop<ScrollBehavior | null> = prop('instant');
  private rafId?: number;

  scrollIfNeeded(list: HTMLElement) {
    const request = this.request();
    if (!request) return;
    const active = list.querySelector('.active');
    if (!active) return;
    this.request(null);
    const [c, l] = [list.getBoundingClientRect(), active.getBoundingClientRect()];
    if (c.top < l.top || c.bottom > l.bottom) {
      cancelAnimationFrame(this.rafId ?? 0);
      this.rafId = requestAnimationFrame(() => {
        scrollToInnerSelector(list, '.active', false, request);
        this.rafId = undefined;
      });
    }
  }
}
