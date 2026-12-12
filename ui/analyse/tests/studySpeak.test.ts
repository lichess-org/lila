import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';

import { splitSpeechChunks } from 'lib/speech';
import type { TreeNode } from 'lib/tree/types';

import type StudyCtrl from '../src/study/studyCtrl';
import StudySpeakCtrl, { cleanForSpeech } from '../src/study/studySpeak';

const nvuiStrings = {
  sanTakes: 'takes',
  sanCheck: 'check',
  sanCheckmate: 'checkmate',
  sanPromotesTo: 'promotes to',
  sanDroppedOn: 'dropped on',
  sanLongCastling: 'long castling',
  sanShortCastling: 'short castling',
  gameStart: 'game start',
  pawn: 'pawn',
  knight: 'knight',
  bishop: 'bishop',
  rook: 'rook',
  queen: 'queen',
  king: 'king',
};

const winGlobals = globalThis as unknown as typeof window;
const origI18n = winGlobals.i18n;
const origSite = winGlobals.site;
const origSpeechSynthesis = window.speechSynthesis;

let spoken: Array<{ text: string; translated?: boolean }> = [];
let stopCalls = 0;
let loadI18nCalls = 0;
let loadI18nImpl: (cat: string) => Promise<void>;
let sayAsyncImpl: (text: string, translated?: boolean) => Promise<boolean>;
let i18nStore: Record<string, any>;

function resetEnv(): void {
  spoken = [];
  stopCalls = 0;
  loadI18nCalls = 0;
  i18nStore = {
    study: { readChapterAloud: 'Read aloud', stopReadingAloud: 'Stop reading aloud' },
  };
  Object.defineProperty(globalThis, 'i18n', { value: i18nStore, configurable: true, writable: true });

  loadI18nImpl = async (cat: string): Promise<void> => {
    loadI18nCalls++;
    if (cat === 'nvui') i18nStore.nvui = { ...nvuiStrings };
  };
  sayAsyncImpl = async (text: string, translated?: boolean): Promise<boolean> => {
    spoken.push({ text, translated });
    return true;
  };

  Object.defineProperty(globalThis, 'site', {
    value: {
      sri: '_test_sri_',
      asset: { loadI18n: (cat: string): Promise<void> => loadI18nImpl(cat) },
      sound: {
        sayAsync: (text: string, translated?: boolean): Promise<boolean> => sayAsyncImpl(text, translated),
        stopSaying: (): void => {
          stopCalls++;
        },
      },
    },
    configurable: true,
    writable: true,
  });

  Object.defineProperty(window, 'speechSynthesis', {
    value: {},
    configurable: true,
    writable: true,
  });
}

function makeNode(id: string, ply: number, san?: string, comments?: string[], starting?: string[]): TreeNode {
  return {
    id,
    ply,
    san,
    comments: comments?.map((text, i) => ({ id: `c${i}`, by: 'u', text })),
    startingComments: starting?.map((text, i) => ({ id: `s${i}`, by: 'u', text })),
    children: [],
  } as unknown as TreeNode;
}

function makeStudy(
  mainline: TreeNode[],
  node: TreeNode,
  path: string,
  chapterName = 'Fried Liver',
  chapterDesc?: string,
  relay?: any,
): StudyCtrl & { redraws: number; autoplayStops: number } {
  const state = {
    redraws: 0,
    autoplayStops: 0,
    relay,
    chapterDesc: { text: chapterDesc },
    currentChapter: (): { id: string; name: string } => ({ id: 'chap1', name: chapterName }),
    redraw: (): void => {
      state.redraws++;
    },
    ctrl: {
      mainline,
      node,
      path,
      autoplay: {
        stop: (): void => {
          state.autoplayStops++;
        },
      },
    },
  };
  return state as unknown as StudyCtrl & { redraws: number; autoplayStops: number };
}

describe('cleanForSpeech & splitSpeechChunks', () => {
  beforeEach(() => {
    resetEnv();
    i18nStore.nvui = { ...nvuiStrings };
  });

  after(() => {
    Object.defineProperty(globalThis, 'i18n', { value: origI18n, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'site', { value: origSite, configurable: true, writable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      value: origSpeechSynthesis,
      configurable: true,
      writable: true,
    });
  });

  test('strips URLs, PGN markup, @mentions (not Crazyhouse drops), expands castling, separates squares', () => {
    const out = cleanForSpeech(
      'See https://lichess.org/abc [%cal Gg1f3] [%csl Rf7] @thibault plays N@f7, O-O, and 0-0-0 on e4 and a1.',
    );
    assert.equal(out, 'See thibault plays N@f 7, short castling, and long castling on e 4 and a 1.');
  });

  test('splitSpeechChunks keeps move numbers intact while still splitting sentence-ending numbers', () => {
    assert.deepEqual(splitSpeechChunks('After 5...Nxd5 6. Nxf7 the king is dragged out.'), [
      'After 5...Nxd5 6. Nxf7 the king is dragged out.',
    ]);
    assert.deepEqual(splitSpeechChunks('Eval is +1.5, e.g. winning. E.g. this line.'), [
      'Eval is +1.5, e.g. winning.',
      'E.g. this line.',
    ]);
    const text = cleanForSpeech(
      'Standard line: 1. e4 e5 2. exd5 Qxd5 5. O-O. Wait until move 10. Next line.',
    );
    assert.deepEqual(splitSpeechChunks(text), [
      'Standard line: 1. e 4 e 5 2. exd5 Qxd5 5. short castling.',
      'Wait until move 10.',
      'Next line.',
    ]);
  });

  test('splitSpeechChunks splits long sentences at clause boundaries', () => {
    const long = `${'word '.repeat(30)}, ${'word '.repeat(30)}.`;
    const chunks = splitSpeechChunks(long);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every(chunk => chunk.length <= 185));
  });
});

describe('StudySpeakCtrl', () => {
  beforeEach(resetEnv);

  after(() => {
    Object.defineProperty(globalThis, 'i18n', { value: origI18n, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'site', { value: origSite, configurable: true, writable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      value: origSpeechSynthesis,
      configurable: true,
      writable: true,
    });
  });

  test('available() checks speechSynthesis, !relay, and chapterDesc or mainline comments', () => {
    const n0 = makeNode('', 0);
    const n1 = makeNode('01', 1, 'e4');
    assert.equal(new StudySpeakCtrl(makeStudy([n0, n1], n0, '')).available(), false);
    assert.equal(new StudySpeakCtrl(makeStudy([n0, n1], n0, '', 'Ch', '-')).available(), false);
    assert.equal(new StudySpeakCtrl(makeStudy([n0, n1], n0, '', 'Ch', 'Intro')).available(), true);

    const commented = makeNode('01', 1, 'e4', ['Comment']);
    assert.equal(new StudySpeakCtrl(makeStudy([n0, commented], n0, '')).available(), true);
    assert.equal(
      new StudySpeakCtrl(makeStudy([n0, commented], n0, '', 'Ch', undefined, {})).available(),
      false,
    );

    const startCommented = makeNode('01', 1, 'e4', undefined, ['Before']);
    assert.equal(new StudySpeakCtrl(makeStudy([n0, startCommented], n0, '')).available(), true);

    Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
    assert.equal(new StudySpeakCtrl(makeStudy([n0, commented], n0, '')).available(), false);
  });

  test('non-speech user starting on move > 0 loads nvui before calling speakable()', async () => {
    assert.equal(i18nStore.nvui, undefined);
    const n0 = makeNode('', 0);
    const n1 = makeNode('01', 1, 'Nf3+', ['Attack f7 and O-O.']);
    const study = makeStudy([n0, n1], n1, '01');

    const speak = new StudySpeakCtrl(study);
    speak.toggle();
    await new Promise(r => setTimeout(r, 10));

    assert.equal(loadI18nCalls, 1);
    assert.equal(study.autoplayStops, 1);
    assert.equal(speak.active(), true);
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].translated, true);
    assert.equal(spoken[0].text, 'knight f 3 check. Attack f 7 and short castling.');
  });

  test('at root speaks chapter name + description + root comment, skipping "-"', async () => {
    const root = makeNode('', 0, undefined, ['Root comment.']);
    const study = makeStudy([root], root, '', 'Chapter 1', '-');

    const speak = new StudySpeakCtrl(study);
    speak.toggle();
    await new Promise(r => setTimeout(r, 10));

    assert.deepEqual(
      spoken.map(s => s.text),
      ['Chapter 1', 'Root comment.'],
    );
  });

  test('variation node speaks variation move & comment directly without rewinding to root', async () => {
    const root = makeNode('', 0, undefined, ['Root text']);
    const main1 = makeNode('01', 1, 'e4', ['Main']);
    const var2 = makeNode('ab', 2, 'Bc5', ['Side line on f7.']);
    const study = makeStudy([root, main1], var2, '01ab');

    const speak = new StudySpeakCtrl(study);
    speak.toggle();
    await new Promise(r => setTimeout(r, 10));

    assert.deepEqual(
      spoken.map(s => s.text),
      ['bishop c 5. Side line on f 7.'],
    );
  });

  test('onJump cuts off previous speech and narrates new node', async () => {
    let resolveFirst!: (v: boolean) => void;
    let firstCall = true;
    sayAsyncImpl = (text: string): Promise<boolean> => {
      spoken.push({ text });
      if (firstCall) {
        firstCall = false;
        return new Promise(r => {
          resolveFirst = r;
        });
      }
      return Promise.resolve(true);
    };

    const n0 = makeNode('', 0);
    const n1 = makeNode('01', 1, 'e4', ['Step 1']);
    const n2 = makeNode('02', 2, 'e5', ['Step 2']);
    const study = makeStudy([n0, n1, n2], n1, '01');

    const speak = new StudySpeakCtrl(study);
    speak.toggle();
    await new Promise(r => setTimeout(r, 10));

    (study.ctrl as any).node = n2;
    (study.ctrl as any).path = '0102';
    speak.onJump();
    resolveFirst(false);
    await new Promise(r => setTimeout(r, 10));

    assert.ok(stopCalls >= 2);
    assert.deepEqual(
      spoken.map(s => s.text),
      ['E 4. Step 1', 'E 5. Step 2'],
    );
    assert.equal(speak.active(), true);
  });

  test('loadI18n failure resets speaking state and redraws', async () => {
    loadI18nImpl = async (): Promise<void> => {
      throw new Error('offline');
    };
    const n0 = makeNode('', 0, undefined, ['Hi']);
    const study = makeStudy([n0], n0, '');
    const speak = new StudySpeakCtrl(study);
    speak.toggle();
    await new Promise(r => setTimeout(r, 10));

    assert.equal(speak.active(), false);
    assert.ok(study.redraws >= 2);
  });

  test('stop() during pending loadI18n or pagehide cancels narration', async () => {
    let resolveLoad!: () => void;
    loadI18nImpl = (): Promise<void> =>
      new Promise(r => {
        resolveLoad = () => {
          i18nStore.nvui = { ...nvuiStrings };
          r();
        };
      });

    const n0 = makeNode('', 0, undefined, ['Hi']);
    const speak = new StudySpeakCtrl(makeStudy([n0], n0, ''));
    speak.toggle();
    assert.equal(speak.active(), true);
    speak.stop();
    resolveLoad();
    await new Promise(r => setTimeout(r, 10));

    assert.equal(spoken.length, 0);
    assert.equal(speak.active(), false);

    // Also test pagehide listener
    loadI18nImpl = async (): Promise<void> => {
      i18nStore.nvui = { ...nvuiStrings };
    };
    speak.toggle();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(speak.active(), true);
    window.dispatchEvent(new window.Event('pagehide'));
    assert.equal(speak.active(), false);
  });
});
