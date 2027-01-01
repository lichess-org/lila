import { opposite } from 'chessops';

import { capitalize } from 'lib/game';
import { licon } from 'lib/licon';
import type { TreeNode } from 'lib/tree/types';
import { bind, hl, type VNode, spinnerVdom as spinner, icon } from 'lib/view';

import type AnalyseCtrl from '../ctrl';
import { renderIndexAndMove } from '../view/components';
import type { RetroCtrl } from './retroCtrl';

const skipOrViewSolution = (ctrl: RetroCtrl): VNode =>
  hl('div.choices', [
    hl('a', { hook: bind('click', ctrl.viewSolution, ctrl.redraw) }, i18n.site.viewTheSolution),
    hl('a', { hook: bind('click', ctrl.skip) }, i18n.site.skipThisMove),
  ]);

const jumpToNext = (ctrl: RetroCtrl): VNode =>
  hl('a.half.continue', { hook: bind('click', ctrl.jumpToNext) }, [
    icon(licon.PlayTriangle)(),
    i18n.site.next,
  ]);

const minDepth = 8;
const maxDepth = 18;

const renderEvalProgress = (node: TreeNode): VNode =>
  hl(
    'div.progress',
    hl('div', {
      attrs: {
        style: `width: ${
          node.ceval ? (100 * Math.max(0, node.ceval.depth - minDepth)) / (maxDepth - minDepth) + '%' : 0
        }`,
      },
    }),
  );

const feedback = {
  find(ctrl: RetroCtrl): VNode[] {
    return [
      hl('div.player', [
        hl('div.no-square', hl('piece.king.' + ctrl.color)),
        hl('div.instruction', [
          hl(
            'strong',
            i18n.site.xWasPlayed.asArray(
              hl('move', renderIndexAndMove(ctrl.current()!.fault.node, false, true)),
            ),
          ),
          hl('em', i18n.site[`findBetterMoveFor${capitalize(ctrl.color)}`]),
          skipOrViewSolution(ctrl),
        ]),
      ]),
    ];
  },
  // user has browsed away from the move to solve
  offTrack(ctrl: RetroCtrl): VNode[] {
    return [
      hl('div.player', [
        hl('div.icon.off', '!'),
        hl('div.instruction', [
          hl('strong', i18n.site.youBrowsedAway),
          hl('div.choices.off', [
            hl('a', { hook: bind('click', ctrl.jumpToNext) }, i18n.site.resumeLearning),
          ]),
        ]),
      ]),
    ];
  },
  fail(ctrl: RetroCtrl): VNode[] {
    return [
      hl('div.player', [
        hl('div.icon', '✗'),
        hl('div.instruction', [
          hl('strong', i18n.site.youCanDoBetter),
          hl('em', i18n.site[`tryAnotherMoveFor${capitalize(ctrl.color)}`]),
          skipOrViewSolution(ctrl),
        ]),
      ]),
    ];
  },
  win(ctrl: RetroCtrl): VNode[] {
    return [
      hl(
        'div.half.top',
        hl('div.player', [hl('div.icon', '✓'), hl('div.instruction', hl('strong', i18n.study.goodMove))]),
      ),
      jumpToNext(ctrl),
    ];
  },
  view(ctrl: RetroCtrl): VNode[] {
    return [
      hl(
        'div.half.top',
        hl('div.player', [
          hl('div.icon', '✓'),
          hl('div.instruction', [
            hl('strong', i18n.site.solution),
            hl(
              'em',
              i18n.site.bestWasX.asArray(
                hl('strong', renderIndexAndMove(ctrl.current()!.solution.node, false, false)),
              ),
            ),
          ]),
        ]),
      ),
      jumpToNext(ctrl),
    ];
  },
  eval(ctrl: RetroCtrl): VNode[] {
    return [
      hl(
        'div.half.top',
        hl(
          'div.player.center',
          hl('div.instruction', [
            hl('strong', i18n.site.evaluatingYourMove),
            renderEvalProgress(ctrl.node()),
          ]),
        ),
      ),
    ];
  },
  end(ctrl: RetroCtrl, hasFullComputerAnalysis: () => boolean): VNode[] {
    if (!hasFullComputerAnalysis())
      return [
        hl(
          'div.half.top',
          hl('div.player', [hl('div.icon', spinner()), hl('div.instruction', i18n.site.waitingForAnalysis)]),
        ),
      ];
    const nothing = !ctrl.completion()[1];
    return [
      hl('div.player', [
        hl('div.no-square', hl('piece.king.' + ctrl.color)),
        hl('div.instruction', [
          hl(
            'em',
            nothing
              ? i18n.site[`noMistakesFoundFor${capitalize(ctrl.color)}`]
              : i18n.site[`doneReviewing${capitalize(ctrl.color)}Mistakes`],
          ),
          hl('div.choices.end', [
            ctrl.hasMissed() &&
              hl(
                'a',
                {
                  key: 'retry-missed',
                  hook: bind('click', ctrl.retryMissed),
                },
                i18n.site.retryMissedMistakes,
              ),
            !nothing &&
              hl(
                'a',
                {
                  key: 'reset',
                  hook: bind('click', ctrl.reset),
                },
                i18n.site.doItAgain,
              ),
            hl(
              'a',
              {
                key: 'flip',
                hook: bind('click', ctrl.flip),
              },
              i18n.site[`review${capitalize(opposite(ctrl.color))}Mistakes`],
            ),
          ]),
        ]),
      ]),
    ];
  },
};

function renderFeedback(root: AnalyseCtrl, fb: Exclude<keyof typeof feedback, 'end'>) {
  const ctrl: RetroCtrl = root.retro!;
  const current = ctrl.current();
  if (ctrl.isSolving() && current && root.path !== current.prev.path) return feedback.offTrack(ctrl);
  if (fb === 'find') return current ? feedback.find(ctrl) : feedback.end(ctrl, root.hasFullComputerAnalysis);
  return feedback[fb](ctrl);
}

export default function (root: AnalyseCtrl): VNode | undefined {
  const ctrl = root.retro;
  if (!ctrl) return undefined;
  const fb = ctrl.feedback();
  const completion = ctrl.completion();
  return hl('div.retro-box.training-box.sub-box', [
    hl('div.title', [
      hl('span', i18n.site.learnFromYourMistakes),
      hl('span', `${Math.min(completion[0] + 1, completion[1])} / ${completion[1]}`),
      hl('button.fbt', {
        hook: bind('click', root.toggleRetro, root.redraw),
        attrs: { 'data-icon': licon.X, 'aria-label': 'Close learn window' },
      }),
    ]),
    hl('div.feedback.' + fb, renderFeedback(root, fb)),
  ]);
}
