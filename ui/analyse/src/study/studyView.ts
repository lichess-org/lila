import { render as renderKeyboardMove } from 'keyboard-move';

import { blurIfPrimaryClick } from 'lib';
import { view as cevalView } from 'lib/ceval';
import { renderChat } from 'lib/chat/renderChat';
import { displayColumns, shareIcon } from 'lib/device';
import { licon } from 'lib/licon';
import type { TreeNode, TreePath } from 'lib/tree/types';
import { type VNode, bind, dataIcon, type LooseVNodes, onInsert, hl, icon, svgIcon } from 'lib/view';
import { verticalResize } from 'lib/view/verticalResize';
import { watchers } from 'lib/view/watchers';

import { viewContext, renderBoard, renderMain, renderUnderboard } from '@/view/components';
import { renderControls } from '@/view/controls';
import { renderTools } from '@/view/tools';
import { wikiToggleBox } from '@/wiki';

import crazyView from '../crazy/crazyView';
import type AnalyseCtrl from '../ctrl';
import type * as studyDeps from '../study/studyDeps';
import { render as trainingView } from '../view/roundTraining';
import * as commentForm from './commentForm';
import { view as descView } from './description';
import { playButtons as gbPlayButtons, overrideButton as gbOverrideButton } from './gamebook/gamebookButtons';
import type { Tab, ToolTab } from './interfaces';
import { view as multiBoardView } from './multiBoard';
import { view as notifView } from './notif';
import * as practiceView from './practice/studyPracticeView';
import { view as serverEvalView } from './serverEval';
import { view as chapterView } from './studyChapters';
import type StudyCtrl from './studyCtrl';
import * as glyphForm from './studyGlyph';
import { view as memberView } from './studyMembers';
import { view as studyShareView } from './studyShare';
import { view as tagsView } from './studyTags';
import { view as topicsView } from './topics';

export function studyView(ctrl: AnalyseCtrl, study: StudyCtrl, deps: typeof studyDeps): VNode {
  const ctx = viewContext(ctrl, deps);
  const { gamebookPlayView, gaugeOn } = ctx;
  return renderMain(
    ctx,
    renderBoard(ctx),
    gaugeOn && cevalView.renderGauge(ctrl),
    crazyView(ctrl, ctrl.topColor(), 'top'),
    gamebookPlayView || renderTools(ctx),
    crazyView(ctrl, ctrl.bottomColor(), 'bottom'),
    !gamebookPlayView && renderControls(ctrl),
    renderUnderboard(ctx),
    ctrl.keyboardMove && renderKeyboardMove(ctrl.keyboardMove),
    trainingView(ctrl),
    ctrl.study?.practice
      ? deps?.studyPracticeView.side(study)
      : hl(
          'aside.analyse__side',
          {
            hook: onInsert(elm => {
              if (ctrl.opts.$side?.length) {
                $(elm).replaceWith(ctrl.opts.$side);
                wikiToggleBox();
              }
            }),
          },
          deps?.studyView.studySideNodes(study, true),
        ),
  );
}

export function studySideNodes(ctrl: StudyCtrl, withSearch: boolean): LooseVNodes {
  const activeTab = ctrl.vm.tab();

  const makeTab = (key: Tab, name: string) =>
    hl(
      `button.${key}`,
      {
        class: { active: activeTab === key },
        attrs: { role: 'tab' },
        on: {
          click: e => {
            ctrl.setTab(key);
            blurIfPrimaryClick(e);
          },
        },
      },
      name,
    );

  const chaptersTab =
    (ctrl.chapters.list.looksNew() && !ctrl.members.canContribute()) ||
    makeTab('chapters', i18n.study[ctrl.relay ? 'nbGames' : 'nbChapters'](ctrl.chapters.list.size()));

  const tabs = hl('div.tabs-horiz', { attrs: { role: 'tablist' } }, [
    chaptersTab,
    ctrl.members.size() > 0 && makeTab('members', i18n.study.nbMembers(ctrl.members.size())),
    withSearch &&
      hl(
        'button.search.narrow',
        {
          on: {
            click: ctrl.search.open,
          },
        },
        svgIcon('search'),
      ),
    ctrl.members.isOwner() &&
      hl('button.more.narrow', {
        attrs: { ...dataIcon(licon.Hamburger), title: i18n.study.editStudy },
        on: {
          click: () => ctrl.toggleStudyFormIfAllowed(),
        },
      }),
  ]);

  const content = (activeTab === 'members' ? memberView : chapterView)(ctrl);
  const trailer = withSearch && sideTrailerNodes(ctrl);
  return [
    hl('div.study__side', [tabs, content, displayColumns() > 2 && trailer]),
    displayColumns() < 3 && trailer,
  ];
}

export const contextMenu = (ctrl: StudyCtrl, path: TreePath, node: TreeNode): VNode[] =>
  ctrl.vm.mode.write
    ? [
        hl(
          'a',
          {
            attrs: dataIcon(licon.BubbleSpeech),
            hook: bind('click', () => {
              ctrl.vm.toolTab('comments');
              ctrl.commentForm.start(ctrl.currentChapter().id, path, node);
            }),
          },
          i18n.study.commentThisMove,
        ),
        hl(
          'a.glyph-icon',
          {
            hook: bind('click', () => {
              ctrl.vm.toolTab('glyphs');
              ctrl.ctrl.userJump(path);
            }),
          },
          i18n.study.annotateWithGlyphs,
        ),
      ]
    : [];

export function underboard(ctrl: AnalyseCtrl): LooseVNodes {
  if (ctrl.study?.practice) return practiceView.underboard(ctrl.study);
  const study = ctrl.study!;
  const toolTab = study.vm.toolTab();
  if (study.gamebookPlay)
    return [gbPlayButtons(ctrl), descView(study, true), descView(study, false), metadata(study)];
  let panel;
  switch (toolTab) {
    case 'tags':
      panel = metadata(study);
      break;
    case 'comments':
      panel = study.vm.mode.write
        ? commentForm.view(ctrl)
        : commentForm.viewDisabled(
            ctrl,
            study.members.canContribute()
              ? 'Press REC to comment moves'
              : 'Only the study members can comment on moves',
          );
      break;
    case 'glyphs':
      panel = ctrl.path
        ? study.vm.mode.write
          ? glyphForm.view(study.glyphForm)
          : glyphForm.viewDisabled('Press REC to annotate moves')
        : glyphForm.viewDisabled('Select a move to annotate');
      break;
    case 'serverEval':
      panel = serverEvalView(study.serverEval);
      if (study?.relay) panel = hl('div.eval-chart-and-training', [panel, trainingView(ctrl)]);
      break;
    case 'share':
      panel = studyShareView(study.share);
      break;
    case 'multiBoard':
      panel = multiBoardView(study.multiBoard, study);
      break;
  }
  return [notifView(study.notif), descView(study, true), descView(study, false), buttons(ctrl), panel];
}

export const resultTag = (s: string) => (s === '1' ? 'good' : s === '0' ? 'bad' : 'status');

interface ToolButtonOpts {
  ctrl: StudyCtrl;
  tab: ToolTab;
  hint: string;
  icon: VNode;
  onClick?: () => void;
  count?: number | string;
  shouldBlurIfPrimaryClick?: boolean;
}

const toolButton = (opts: ToolButtonOpts): VNode =>
  hl(
    'button.' + opts.tab,
    {
      attrs: { role: 'tab', title: opts.hint },
      class: { active: opts.tab === opts.ctrl.vm.toolTab() },
      hook: bind(
        'click',
        e => {
          if (opts.onClick) opts.onClick();
          opts.ctrl.vm.toolTab(opts.tab);
          if (opts.shouldBlurIfPrimaryClick) blurIfPrimaryClick(e);
        },
        opts.ctrl.redraw,
      ),
    },
    [!!opts.count && hl('count.data-count', { attrs: { 'data-count': opts.count } }), opts.icon],
  );

function buttons(root: AnalyseCtrl): VNode {
  const ctrl: StudyCtrl = root.study!;
  const canContribute = ctrl.members.canContribute();
  const showSticky =
    ctrl.data.features.sticky && (canContribute || (ctrl.vm.behind && ctrl.isUpdatedRecently()));
  const gbButton = gbOverrideButton(ctrl);
  return hl('div.study__buttons', [
    hl('div.left-buttons.tabs-horiz', { attrs: { role: 'tablist' } }, [
      // distinct classes (sync, write) allow snabbdom to differentiate buttons
      !!showSticky &&
        hl(
          'a.mode.sync',
          {
            attrs: { title: i18n.study.allSyncMembersRemainOnTheSamePosition },
            class: { on: ctrl.vm.mode.sticky },
            hook: bind('click', ctrl.toggleSticky),
          },
          [ctrl.vm.behind ? hl('span.behind', ctrl.vm.behind) : hl('icon.is'), 'SYNC'],
        ),
      canContribute &&
        hl(
          'a.mode.write',
          {
            attrs: { title: i18n.study.shareChanges },
            class: { on: ctrl.vm.mode.write },
            hook: bind('click', ctrl.toggleWrite),
          },
          [hl('icon.is'), 'REC'],
        ),
      toolButton({
        ctrl,
        tab: 'tags',
        hint: i18n.study.pgnTags,
        icon: icon(licon.Tag)(),
        shouldBlurIfPrimaryClick: true,
      }),
      canContribute &&
        toolButton({
          ctrl,
          tab: 'comments',
          hint: i18n.study.commentThisPosition,
          icon: icon(licon.BubbleSpeech)(),
          onClick() {
            ctrl.commentForm.start(ctrl.vm.chapterId, root.path, root.node);
          },
          count: (root.node.comments || []).length,
        }),
      canContribute &&
        toolButton({
          ctrl,
          tab: 'glyphs',
          hint: i18n.study.annotateWithGlyphs,
          icon: hl('icon.glyph-icon'),
          count: (root.node.glyphs || []).length,
          shouldBlurIfPrimaryClick: true,
        }),
      (canContribute || root.mainlineAnalysis) &&
        toolButton({
          ctrl,
          tab: 'serverEval',
          hint: i18n.site.computerAnalysis,
          icon: icon(licon.BarChart)(),
          onClick() {
            if (!root.settings.showMainlineAnalysis) root.settings.set('showMainlineAnalysis', true);
          },
          count: root.mainlineAnalysis && '✓',
          shouldBlurIfPrimaryClick: true,
        }),
      toolButton({
        ctrl,
        tab: 'multiBoard',
        hint: 'Multiboard',
        icon: icon(licon.Multiboard)(),
        shouldBlurIfPrimaryClick: true,
      }),
      ctrl.share.shareable() &&
        toolButton({
          ctrl,
          tab: 'share',
          hint: i18n.study.shareAndExport,
          icon: icon(shareIcon())(),
          shouldBlurIfPrimaryClick: true,
        }),
      ctrl.speak.available() &&
        hl('button.speak', {
          class: { on: ctrl.speak.active() },
          attrs: {
            type: 'button',
            title: ctrl.speak.active() ? i18n.study.stopReadingAloud : i18n.study.readChapterAloud,
            'aria-label': ctrl.speak.active() ? i18n.study.stopReadingAloud : i18n.study.readChapterAloud,
            'aria-pressed': String(ctrl.speak.active()),
            ...dataIcon(licon.Voice),
          },
          hook: bind('click', e => {
            blurIfPrimaryClick(e);
            ctrl.speak.toggle();
          }),
        }),
      !ctrl.relay &&
        !ctrl.data.chapter.gamebook &&
        hl('button.help', {
          attrs: { title: i18n.study.getTheTour, ...dataIcon(licon.InfoCircle) },
          hook: bind('click', ctrl.startTour),
        }),
    ]),
    gbButton && hl('div.right', gbButton),
  ]);
}

function metadata(ctrl: StudyCtrl): VNode {
  const d = ctrl.data;
  const title = `${d.name}: ${ctrl.currentChapter().name}`;
  return hl('div.study__metadata', [
    hl('h2', [
      hl('span.name', { attrs: { title } }, [
        d.flair && hl('img.icon-flair', { attrs: { src: site.asset.flairSrc(d.flair) } }),
        title,
      ]),
      hl(
        'span.liking',
        {
          class: { liked: d.liked },
          attrs: {
            title: d.liked ? i18n.site.liked : i18n.site.like,
          },
          hook: bind('click', ctrl.toggleLike),
        },
        [hl('span.heart-icon', svgIcon(`heart${d.liked ? '' : '-outline'}`)), d.likes],
      ),
    ]),
    topicsView(ctrl),
    tagsView(ctrl),
  ]);
}

function sideTrailerNodes(study: StudyCtrl): LooseVNodes {
  const showChat = study.ctrl.chatCtrl && study?.data.settings.chat !== 'nobody';
  const resizeId = displayColumns() > 2 && `studySide/${study?.data.id}`;
  return [
    resizeId &&
      verticalResize({
        selector: '.study-list',
        key: 'study-list',
        id: resizeId,
        min: () => 28,
        max: () => 28 * 64,
        initialMaxHeight: () => 28 * 6,
      }),
    showChat && renderChat(study.ctrl.chatCtrl!),
    showChat &&
      resizeId &&
      verticalResize({
        key: 'study-chat',
        id: resizeId,
        min: () => 34,
        max: () => window.innerHeight,
        initialMaxHeight: () => window.innerHeight / 3,
      }),
    hl('div.chat__members.none', { hook: onInsert(watchers) }),
  ];
}
