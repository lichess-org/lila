import type { Classes } from 'snabbdom';

import { isSafari } from 'lib/device';
import { playable } from 'lib/game';
import { enrichText, innerHTML } from 'lib/richText';
import { ops as treeOps, path as treePath } from 'lib/tree/tree';
import type { TreeComment, TreeNode, TreePath } from 'lib/tree/types';
import { type VNode, type LooseVNodes, hl } from 'lib/view';

import type AnalyseCtrl from '@/ctrl';
import type { DiscloseState } from '@/idbTree';
import type { Conceal } from '@/interfaces';
import { authorText } from '@/study/studyComments';
import { renderMoveNodes, renderIndex } from '@/view/components';

export function renderInlineView(ctrl: AnalyseCtrl): VNode {
  const renderer = new InlineView(ctrl);
  const parentNode = ctrl.tree.root;
  const parentDisclose = ctrl.idbTree.discloseOf(parentNode, true);
  return hl(
    'div.tview2.tview2-inline',
    { class: { hidden: ctrl.treeView.hidden, anchor: !!parentDisclose } },
    [
      renderer.commentNodes(parentNode, parentNode.comments),
      renderer.renderNodes(ctrl.visibleChildren(parentNode), {
        parentPath: '',
        parentNode,
        parentDisclose,
        isMainline: true,
      }),
    ],
  );
}

export interface Args {
  isMainline: boolean;
  parentPath: TreePath;
  parentNode: TreeNode;
  parentDisclose?: DiscloseState;
  parenthetical?: boolean;
  conceal?: Conceal;
}

export class InlineView {
  readonly inline: boolean = true;
  private readonly glyphs = ['good', 'mistake', 'brilliant', 'blunder', 'interesting', 'inaccuracy'];

  constructor(readonly ctrl: AnalyseCtrl) {}

  renderNodes([child, ...siblings]: TreeNode[], args: Args): LooseVNodes {
    if (!child) return undefined;
    const { isMainline, parentDisclose } = args;
    return child.forceVariation && isMainline
      ? hl('interrupt', this.lines([child, ...siblings], args))
      : [
          parentDisclose !== 'collapsed' && this.commentNodes(child, child.startingComments, {}),
          this.moveNode(child, args),
          parentDisclose !== 'collapsed' && [
            this.commentNodes(child, child.comments),
            siblings[0] && hl('interrupt', this.lines(siblings, args)),
          ],
          this.renderNodes(this.ctrl.visibleChildren(child), this.childArgs(child, args, true)),
        ];
  }

  commentNodes(node: TreeNode, comments: TreeComment[] | undefined, classes: Classes = {}): LooseVNodes[] {
    if (!this.ctrl.showComments || !comments) return [];
    return comments
      .map(comment =>
        this.ctrl.retro?.hideComputerLine(node) && comment.comp
          ? hl('comment', i18n.site.learnFromThisMistake)
          : (!comment.comp || this.ctrl.settings.showMainlineAnalysis) &&
            hl(
              'comment',
              {
                class: {
                  inaccuracy: comment.text.startsWith('Inaccuracy.'),
                  mistake:
                    comment.text.startsWith('Mistake.') ||
                    comment.text.startsWith('Checkmate is now unavoidable.'),
                  blunder: comment.text.startsWith('Blunder.'),
                  ...classes,
                },
              },
              [
                comments.length > 1 && [hl('span.by', authorText(comment.by)), ' '],
                hl('span', { hook: innerHTML(comment.text, enrichText) }),
              ],
            ),
      )
      .filter(Boolean);
  }

  protected lines(lines: TreeNode[], args: Args): LooseVNodes {
    const { parentDisclose, parentPath, parentNode, isMainline } = args;
    if (!lines.length || parentDisclose === 'collapsed') return undefined;
    const anchor = parentDisclose === 'expanded' && (this.inline || !isMainline);
    const lineArgs = { parentPath, parentNode, isMainline: false };

    return (!isMainline || this.inline) && args.parenthetical
      ? hl('inline', this.sidelineNodes(lines, lineArgs))
      : hl('lines', { class: { anchor } }, [
          parentDisclose === 'expanded' && this.disclosureConnector(parentPath),
          lines.map(line =>
            hl('line', [parentDisclose && hl('branch'), this.sidelineNodes([line], lineArgs)]),
          ),
        ]);
  }

  private sidelineNodes([child, ...siblings]: TreeNode[], args: Args): LooseVNodes {
    if (!child) return undefined;
    const childArgs = this.childArgs(child, args, false);
    const children = this.ctrl.visibleChildren(child);
    const sideline = [
      this.commentNodes(child, child.startingComments, {}),
      this.moveNode(child, args),
      this.commentNodes(child, child.comments),
      args.parenthetical && this.lines(siblings, args),
      this.ctrl.settings.disclosureMode || children.length < 2 || childArgs.parenthetical
        ? this.sidelineNodes(children, childArgs)
        : this.lines(children, childArgs),
      !args.parenthetical && this.lines(siblings, args),
    ];
    return this.ctrl.settings.disclosureMode && args.parentDisclose === 'expanded'
      ? hl('interrupt', sideline)
      : sideline;
  }

  private childArgs(child: TreeNode, args: Args, isMainline = false) {
    return {
      isMainline,
      parentPath: args.parentPath + child.id,
      parentNode: child,
      parentDisclose: this.ctrl.idbTree.discloseOf(child, false),
      parenthetical: this.parenthetical(child),
    };
  }

  private parenthetical(node: TreeNode): boolean {
    const [, second, third] = this.ctrl.visibleChildren(node);
    return !third && second && !treeOps.hasBranching(second, 6);
  }

  protected moveNode(
    node: TreeNode,
    { conceal, isMainline, parentPath, parentNode, parentDisclose, parenthetical }: Args,
  ): LooseVNodes {
    const { ctrl } = this;
    const path = parentPath + node.id;
    const currentPath =
      (!ctrl.synthetic && playable(ctrl.data) && ctrl.initialPath) ||
      ctrl.retro?.current()?.prev.path ||
      ctrl.study?.data.chapter.relayPath;
    const withIndex =
      (!isMainline || this.inline) &&
      (node.ply % 2 === 1 ||
        (!isMainline &&
          parentNode.children.length > 1 &&
          (!parenthetical || parentNode.children[0] !== node))); // ugh
    const classes: Classes = {
      mainline: isMainline && this.inline,
      conceal: conceal === 'conceal',
      hide: conceal === 'hide',
      active: path === ctrl.path,
      current: path === currentPath,
      comp: Boolean(node.comp),
      nongame:
        !currentPath && !!ctrl.gamePath && treePath.contains(path, ctrl.gamePath) && path !== ctrl.gamePath,
      'context-menu': path === ctrl.contextMenuPath,
      'pending-deletion': path.startsWith(ctrl.pendingDeletionPath() || ' '),
      'pending-copy': ctrl.isPendingCopy(path, isMainline),
    };
    const glyphs = ctrl.visibleGlyphs(node);
    const liveGlyph = ctrl.liveAnnotate?.get(path);
    if (liveGlyph && ctrl.settings.showLiveAnnotations && !glyphs.some(g => g.id <= this.glyphs.length))
      glyphs.push(liveGlyph);
    if (ctrl.showMoveGlyphs()) {
      glyphs
        ?.map(g => this.glyphs[g.id - 1])
        .filter(Boolean)
        .forEach(cls => (classes[cls] = true));
    }
    return hl('move', { attrs: { p: path }, class: classes }, [
      parentDisclose && this.disclosureBtn(parentNode, parentPath),
      withIndex && renderIndex(node.ply, true),
      renderMoveNodes(
        node,
        isMainline && !this.inline,
        ctrl.showMoveGlyphs(),
        ctrl.allowedEval(node) || false,
        glyphs,
      ),
    ]);
  }

  protected disclosureConnector(parentPath: TreePath): LooseVNodes {
    const callback = (vnode: VNode) => this.connectToDisclosureBtn(vnode, parentPath);
    return (
      this.ctrl.settings.disclosureMode &&
      hl(
        'div.disclosure-connector',
        { hook: { insert: callback, update: v => setTimeout(() => callback(v)) } },
        hl('div.disclosure-connector.riser'),
      )
    );
  }

  private disclosureBtn(node: TreeNode, path: TreePath): LooseVNodes {
    return (
      this.ctrl.settings.disclosureMode &&
      hl('a.disclosure', {
        class: { expanded: !node.collapsed },
        attrs: { 'data-path': path },
        on: { click: () => this.ctrl.idbTree.setCollapsed(path, !node.collapsed) },
      })
    );
  }

  private connectToDisclosureBtn(v: VNode, path: TreePath): void {
    const [el, btn] = [v.elm as HTMLElement, this.findDisclosureBtn(v.elm, path)];
    if (!el || !btn || isSafari({ below: '16' })) return;

    const btnRect = btn.getBoundingClientRect();
    const anchorRect = el.closest('.anchor')!.getBoundingClientRect();
    const isFirstOnRow = btnRect.left < anchorRect.left + 8;
    const distanceMinusRiser = anchorRect.top - btnRect.bottom + btnRect.height / 2;
    const baseHeight = Math.max(0, distanceMinusRiser - (isFirstOnRow ? 0 : 12));
    const btnCenter = btnRect.width / 2;
    const width = isFirstOnRow
      ? 3
      : document.documentElement.dir === 'rtl'
        ? anchorRect.right - btnRect.left - btnCenter
        : btnRect.right - anchorRect.left - btnCenter;

    el.style.width = `${width}px`;
    el.style.height = `${baseHeight}px`;
    el.style.top = `-${baseHeight}px`;
    (el.firstElementChild as HTMLElement).style.display = isFirstOnRow ? 'none' : 'block';
  }

  private findDisclosureBtn(el: Node | null | undefined, path: TreePath): HTMLElement | undefined {
    while (el && (el.nodeName !== 'A' || (el as HTMLElement).dataset.path !== path)) {
      if (!el.previousSibling) el = el.parentNode;
      else {
        el = el.previousSibling;
        while (el.lastChild) el = el.lastChild;
      }
    }
    return el as HTMLElement;
  }
}
