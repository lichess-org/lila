import { judgementK, povChances } from 'lib/ceval/winningChances';
import type { TreeWrapper } from 'lib/tree';
import type { Glyph, TreeNode, TreePath } from 'lib/tree/types';

const glyphs: Record<string, Glyph> = {
  inaccuracy: { id: 6, symbol: '?!', name: 'Inaccuracy' },
  mistake: { id: 2, symbol: '?', name: 'Mistake' },
  blunder: { id: 4, symbol: '??', name: 'Blunder' },
};

export default class LiveAnnotate {
  private readonly glyphs = new Map<TreePath, Glyph>();

  constructor(private readonly variant: () => VariantKey) {}

  readonly get = this.glyphs.get.bind(this.glyphs);

  readonly onNewCeval = (path: TreePath, node: TreeNode, tree: TreeWrapper): void => {
    const parent = tree.parentNode(path);
    this.update(path, node, parent);
    node.children.forEach(child => this.update(path + child.id, child, node));
  };

  private readonly liveGlyph = (node: TreeNode, parent: TreeNode): Glyph | undefined => {
    if (!parent.ceval || node.uci === parent.ceval.bestmove) return undefined;
    const postMoveEval = parent.ceval.pvs.find(pv => node.uci === pv.moves[0]) ?? node.ceval;
    if (!postMoveEval) return undefined;
    const color = node.ply % 2 === 1 ? 'white' : 'black';
    const k = judgementK(this.variant());
    const loss = povChances(color, parent.ceval, k) - povChances(color, postMoveEval, k);
    if (loss > 0.3) return glyphs.blunder;
    if (loss > 0.2) return glyphs.mistake;
    if (loss > 0.1) return glyphs.inaccuracy;
    return undefined;
  };

  private readonly update = (path: TreePath, node: TreeNode, parent: TreeNode): void => {
    if (!path.length) return;
    const glyph = this.liveGlyph(node, parent);
    if (glyph) this.glyphs.set(path, glyph);
    else this.glyphs.delete(path);
  };
}
