import { speakable } from 'lib/game/sanWriter';
import type { TreeNode } from 'lib/tree/types';

import type StudyCtrl from './studyCtrl';

// Voice mode for studies: speaks the move and comments of the node
// currently shown, then stays there. The board does not auto-advance;
// manual navigation (next/prev buttons, arrow keys, clicking a move)
// interrupts the current text and speaks the new node's text instead
// (see AnalyseCtrl.userJump). Narration is local to this client: it never
// broadcasts the position to sync members (see StudyCtrl.onSetPath).
export default class StudySpeakCtrl {
  private generation = 0;
  private speaking = false;

  constructor(private readonly study: StudyCtrl) {}

  active = (): boolean => this.speaking;

  available = (): boolean =>
    typeof window.speechSynthesis !== 'undefined' &&
    !this.study.relay &&
    this.study.ctrl.mainline.some(node => nodeText(node));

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

  // The user navigated while narrating: cut off the current text and speak
  // the new node's text instead of continuing the previous one. Navigating
  // into a variation stops narration, as only the mainline is read.
  onUserJump = (): void => {
    if (!this.speaking) return;
    if (this.study.ctrl.mainline.includes(this.study.ctrl.node)) void this.start();
    else this.stop();
  };

  private readonly start = async (): Promise<void> => {
    const { ctrl } = this.study;
    ctrl.autoplay.stop();
    const generation = ++this.generation;
    site.sound.stopSaying();
    this.speaking = true;
    this.study.redraw();

    const mainline = ctrl.mainline;
    // resume from the current node when it is on the mainline, else restart
    const currentIndex = mainline.indexOf(ctrl.node);
    const startIndex = currentIndex === -1 ? 0 : currentIndex;

    if (startIndex === 0) {
      const intro = [this.study.currentChapter().name, this.study.chapterDesc.text]
        .filter(text => text && text !== '-')
        .join('. ');
      if (!(await this.say(intro, generation))) return;
    }

    const node = mainline[startIndex];
    const text = [node.san && speakable(node.san), nodeText(node)].filter(Boolean).join('. ');
    if (text) await this.say(text, generation);
    // stay in voice mode, waiting for the user to move to another node
  };

  // Returns false when narration was stopped while speaking.
  private readonly say = async (text: string, generation: number): Promise<boolean> => {
    site.sound.stopSaying(); // never let the previous step's text run on
    const finished = await site.sound.sayAsync(cleanForSpeech(text));
    return finished && generation === this.generation;
  };
}

const nodeText = (node: TreeNode): string =>
  [...(node.startingComments ?? []), ...(node.comments ?? [])].map(comment => comment.text).join(' ');

// Make study text pronounceable: drop links and shape markup, and separate
// square names so that "f7" is not read as a word.
const cleanForSpeech = (text: string): string =>
  text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\[%[a-z]+\s[^\]]*\]/gi, '')
    .replace(/@([a-z0-9_-]{2,30})/gi, '$1')
    .replace(/\bO-O-O\b/g, 'castle queenside')
    .replace(/\bO-O\b/g, 'castle kingside')
    .replace(/\b([a-h])([1-8])\b/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
