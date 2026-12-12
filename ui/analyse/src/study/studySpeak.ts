import { speakable } from 'lib/game/sanWriter';
import type { TreeNode } from 'lib/tree/types';

import type StudyCtrl from './studyCtrl';

// Voice mode for studies: speaks the move and comments of the node
// currently shown, then stays there. The board does not auto-advance;
// navigating (next/prev buttons, arrow keys, clicking a move, playing a
// move on the board) interrupts the current text and speaks the new
// node's text instead (see StudyCtrl.onJump).
export default class StudySpeakCtrl {
  private generation = 0;
  private speaking = false;

  constructor(private readonly study: StudyCtrl) {
    // speechSynthesis queues can outlive the page; don't keep talking
    // after leaving the study
    window.addEventListener('pagehide', this.stop);
  }

  active = (): boolean => this.speaking;

  available = (): boolean =>
    typeof window.speechSynthesis !== 'undefined' &&
    !this.study.relay &&
    (hasText(this.study.chapterDesc.text) || this.study.ctrl.mainline.some(hasComments));

  toggle = (): void => {
    if (this.speaking) this.stop();
    else void this.start();
  };

  stop = (): void => {
    if (!this.speaking) return;
    this.generation++;
    this.speaking = false;
    site.sound.stopSaying();
    this.study.redraw();
  };

  // The user navigated while voice mode is on: cut off the current text
  // and speak the new node's text instead of continuing the previous one.
  onJump = (): void => {
    if (this.speaking) void this.start();
  };

  private readonly start = async (): Promise<void> => {
    const { ctrl } = this.study;
    ctrl.autoplay.stop();
    const generation = ++this.generation;
    site.sound.stopSaying();
    this.speaking = true;
    this.study.redraw();

    try {
      // speakable() reads i18n.nvui, which is only preloaded for speech
      // users; load it before speaking any move
      await site.asset.loadI18n('nvui');
    } catch {
      if (generation === this.generation) {
        this.speaking = false;
        this.study.redraw();
      }
      return;
    }
    if (generation !== this.generation) return;

    if (ctrl.path === '') {
      const intro = [this.study.currentChapter().name, this.study.chapterDesc.text]
        .filter(hasText)
        .join('. ');
      if (intro && !(await this.say(intro, generation))) return;
    }

    const node = ctrl.node;
    const text = [node.san && speakable(node.san), nodeText(node)].filter(Boolean).join('. ');
    if (text) await this.say(text, generation);
    // stay in voice mode, waiting for the user to move to another node
  };

  // Returns false when narration was stopped while speaking.
  private readonly say = async (text: string, generation: number): Promise<boolean> => {
    site.sound.stopSaying(); // never let the previous step's text run on
    const finished = await site.sound.sayAsync(cleanForSpeech(text), true);
    return finished && generation === this.generation;
  };
}

const hasText = (text?: string): boolean => !!text && text !== '-';

const hasComments = (node: TreeNode): boolean =>
  !!node.comments?.some(comment => comment.text) || !!node.startingComments?.some(comment => comment.text);

const nodeText = (node: TreeNode): string =>
  [...(node.startingComments ?? []), ...(node.comments ?? [])].map(comment => comment.text).join(' ');

// Make study text pronounceable: drop links and shape markup, and separate
// square names so that "f7" is not read as a word.
export const cleanForSpeech = (text: string): string =>
  text
    // protect move numbers ("1. e4", "5...Nxd5") from sentence splitting
    // after squares/castling are expanded below; splitSpeechChunks restores
    .replace(/\b(\d+)\.\.\./g, '$1\u0001')
    .replace(/\b(\d+)\./g, '$1\u0002')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\[%[a-z]+\s[^\]]*\]/gi, '')
    .replace(/(^|[^\w@#/])@([a-z0-9_-]{2,30})/gi, '$1$2')
    .replace(/\b(?:O-O-O|0-0-0)\b/g, i18n.nvui.sanLongCastling)
    .replace(/\b(?:O-O|0-0)\b/g, i18n.nvui.sanShortCastling)
    .replace(/\b([a-h])([1-8])\b/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
