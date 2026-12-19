import assert from 'node:assert/strict';
import { after, beforeEach, describe, mock, test } from 'node:test';

import { splitSpeechChunks } from 'lib/speech';

interface MockUtterance {
  text: string;
  lang: string;
  voice: any;
  volume: number;
  rate: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

const winGlobals = globalThis as unknown as typeof window;
const origAudioContext = globalThis.AudioContext;
const origUtterance = globalThis.SpeechSynthesisUtterance;
const origSpeechSynthesis = window.speechSynthesis;
const origSite = winGlobals.site;
const origDollar = (globalThis as any).$;

class FakeAudioContext {
  state = 'running';
  destination = {};
  currentTime = 0;
  createGain(): { gain: { setValueAtTime(): void }; connect(): void; disconnect(): void } {
    return { gain: { setValueAtTime(): void {} }, connect(): void {}, disconnect(): void {} };
  }
  createBufferSource(): {
    buffer: null;
    connect(): void;
    disconnect(): void;
    start(): void;
    onended: null;
  } {
    return { buffer: null, connect(): void {}, disconnect(): void {}, start(): void {}, onended: null };
  }
  resume(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

class FakeUtterance implements MockUtterance {
  text: string;
  lang = '';
  voice: any = null;
  volume = 1;
  rate = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

Object.defineProperty(globalThis, 'AudioContext', {
  value: FakeAudioContext,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
  value: FakeUtterance,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, '$', {
  value: () => ({ removeClass: (): void => {} }),
  configurable: true,
  writable: true,
});

let spokenUtterances: FakeUtterance[] = [];
let cancelCalls = 0;
let speakHook: (u: FakeUtterance) => void = u => {
  queueMicrotask(() => {
    u.onstart?.();
    queueMicrotask(() => u.onend?.());
  });
};

const speechSynthesisMock = {
  speak(u: FakeUtterance): void {
    spokenUtterances.push(u);
    speakHook(u);
  },
  cancel(): void {
    cancelCalls++;
  },
  getVoices(): SpeechSynthesisVoice[] {
    return [];
  },
};

Object.defineProperty(window, 'speechSynthesis', {
  value: speechSynthesisMock,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, 'speechSynthesis', {
  value: speechSynthesisMock,
  configurable: true,
  writable: true,
});

const permalogUrl = new URL('../../lib/src/permalog.ts', import.meta.url).href;
mock.module(permalogUrl, {
  namedExports: {
    log: (): Promise<void> => Promise.resolve(),
  },
});

let loadI18nImpl: (cat: string) => Promise<void> = async () => {};
Object.defineProperty(globalThis, 'site', {
  value: {
    sri: '_test_sri_',
    asset: {
      loadI18n: (cat: string): Promise<void> => loadI18nImpl(cat),
      url: (p: string): string => `/assets/${p}`,
    },
  },
  configurable: true,
  writable: true,
});

const soundMod = await import('../src/sound');
const sound = soundMod.default;

describe('splitSpeechChunks', () => {
  test('preserves move numbers (including pawn captures, spaced squares, castling, Crazyhouse drops), decimals, ellipses, abbreviations, CJK', () => {
    assert.deepEqual(splitSpeechChunks('Compare 1. e4 e5 2. Nf3 Nc6 and 5...Na5.'), [
      'Compare 1. e4 e5 2. Nf3 Nc6 and 5...Na5.',
    ]);
    assert.deepEqual(splitSpeechChunks('Standard line: 1. e 4 e 5 2. exd5 Qxd5 5. O-O.'), [
      'Standard line: 1. e 4 e 5 2. exd5 Qxd5 5. O-O.',
    ]);
    assert.deepEqual(splitSpeechChunks('Drops 1. N@f 7 2. @e 4. Turn 10. In section 1. examine this.'), [
      'Drops 1. N@f 7 2. @e 4.',
      'Turn 10.',
      'In section 1.',
      'examine this.',
    ]);
    assert.deepEqual(splitSpeechChunks('E.g. check e.g. this; I.e. +1.5 is winning! 第一句。第二句！'), [
      'E.g. check e.g. this; I.e. +1.5 is winning!',
      '第一句。',
      '第二句！',
    ]);
  });

  test('protects localized castling words after move numbers when nvui is loaded', () => {
    const winObj = window as unknown as { i18n?: Record<string, unknown> };
    const origWindowI18n = winObj.i18n;
    winObj.i18n = {
      ...origWindowI18n,
      nvui: {
        sanShortCastling: 'short castling',
        sanLongCastling: 'long castling',
      },
    };
    try {
      assert.deepEqual(
        splitSpeechChunks('E 4. After 5. short castling and 8. long castling, White stands better.'),
        ['E 4.', 'After 5. short castling and 8. long castling, White stands better.'],
      );
    } finally {
      winObj.i18n = origWindowI18n;
    }
  });

  test('splits over-long sentences at clause or word boundaries', () => {
    const longText =
      'This is a very long chess explanation without any period in the middle of it, ' +
      'designed to exceed one hundred and eighty characters easily, so that it gets split ' +
      'cleanly at a comma or semicolon or space boundary without stalling the browser.';
    const chunks = splitSpeechChunks(longText);
    assert.ok(chunks.length >= 2);
    for (const c of chunks) assert.ok(c.length <= 181, `chunk length ${c.length} > 181: ${c}`);
  });
});

describe('sound.sayAsync & stopSaying', () => {
  beforeEach(() => {
    spokenUtterances = [];
    cancelCalls = 0;
    localStorage.clear();
    document.documentElement.lang = 'en-GB';
    sound.theme = 'standard';
    sound.listeners.clear();
    loadI18nImpl = async () => {};
    speakHook = u => {
      queueMicrotask(() => {
        u.onstart?.();
        queueMicrotask(() => u.onend?.());
      });
    };
  });

  after(async () => {
    await sound.ctxPromise.catch(() => {});
    Object.defineProperty(globalThis, 'AudioContext', {
      value: origAudioContext,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: origUtterance,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, 'speechSynthesis', {
      value: origSpeechSynthesis,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'site', { value: origSite, configurable: true, writable: true });
    Object.defineProperty(globalThis, '$', { value: origDollar, configurable: true, writable: true });
  });

  test('speaks regardless of sound theme and respects translated lang, volume, and rate', async () => {
    sound.theme = 'silent';
    document.documentElement.lang = 'fr-FR';
    localStorage.setItem('sound-volume', '0.45');
    localStorage.setItem('speech.rate', '1.4');

    const ok = await sound.sayAsync('Bonjour. Ça va?', true);
    assert.equal(ok, true);
    assert.deepEqual(
      spokenUtterances.map(u => u.text),
      ['Bonjour.', 'Ça va?'],
    );
    assert.equal(spokenUtterances[0].lang, 'fr-FR');
    assert.equal(spokenUtterances[0].volume, 0.45);
    assert.equal(spokenUtterances[0].rate, 1.4);
  });

  test('cancels cleanly under Safari quirk (onend fired on cancel)', async () => {
    const active: FakeUtterance[] = [];
    speakHook = u => {
      active.push(u);
      queueMicrotask(() => u.onstart?.());
    };

    const p = sound.sayAsync('First sentence. Second sentence.');
    await new Promise(r => setTimeout(r, 10));
    assert.equal(active.length, 1);

    sound.stopSaying();
    active[0].onend?.();
    assert.equal(await p, false);
    assert.equal(active.length, 1);
  });

  test('cancels immediately under iOS quirk (no onend/onerror) and ignores late onstart without unbalanced events', async () => {
    const events: Array<[string, string | undefined]> = [];
    sound.listeners.add((ev, txt) => events.push([ev, txt]));
    const captured: FakeUtterance[] = [];
    speakHook = u => {
      captured.push(u);
      // Never call onstart, onend, or onerror automatically
    };

    const p = sound.sayAsync('First sentence. Second sentence.');
    await new Promise(r => setTimeout(r, 10));
    sound.stopSaying();
    // Late browser onstart after settle must not emit an orphan 'start'
    captured[0].onstart?.();
    assert.equal(await p, false);
    assert.deepEqual(events, []);
    assert.ok(cancelCalls >= 1);
  });

  test('emits balanced start/stop listeners and cancels prior sayAsync if called concurrently', async () => {
    const events: Array<[string, string | undefined]> = [];
    sound.listeners.add((ev, txt) => events.push([ev, txt]));

    const pending: FakeUtterance[] = [];
    speakHook = u => {
      pending.push(u);
      queueMicrotask(() => u.onstart?.());
    };

    const p1 = sound.sayAsync('Old 1. Old 2.');
    await new Promise(r => setTimeout(r, 10));
    const p2 = sound.sayAsync('New.');
    await new Promise(r => setTimeout(r, 10));
    pending[1].onend?.();

    assert.equal(await p1, false);
    assert.equal(await p2, true);
    assert.deepEqual(events, [
      ['start', 'Old 1.'],
      ['stop', undefined],
      ['start', 'New.'],
      ['stop', undefined],
    ]);
  });

  test('cancels during slow nvuiReady() without speaking afterward', async () => {
    let resolveLoad!: () => void;
    loadI18nImpl = () =>
      new Promise(r => {
        resolveLoad = r;
      });
    const freshUrl = `../src/sound.ts?t=${Date.now()}`;
    const { default: freshSound } = await import(freshUrl);
    try {
      const p = freshSound.sayAsync('Never spoken.');
      freshSound.stopSaying();
      resolveLoad();
      assert.equal(await p, false);
      assert.equal(spokenUtterances.length, 0);
    } finally {
      await freshSound.ctxPromise.catch(() => {});
    }
  });

  test('onerror canceled/interrupted returns false while other errors allow continuing', async () => {
    speakHook = u => {
      queueMicrotask(() => {
        if (u.text === 'First.') u.onerror?.({ error: 'synthesis-failed' });
        else u.onend?.();
      });
    };
    assert.equal(await sound.sayAsync('First. Second.'), true);
    assert.equal(spokenUtterances.length, 2);

    spokenUtterances = [];
    speakHook = u => {
      queueMicrotask(() => u.onerror?.({ error: 'canceled' }));
    };
    assert.equal(await sound.sayAsync('First. Second.'), false);
    assert.equal(spokenUtterances.length, 1);
  });
});
