import { requestIdleCallbackSafe, memoize } from 'lib';
import { throttle } from 'lib/async';
import { isIos } from 'lib/device';
import { speakable } from 'lib/game/sanWriter';
import { log } from 'lib/permalog';
import { storage } from 'lib/storage';

type Name = string;
type Path = string;

export default new (class implements SoundI {
  ctx?: AudioContext;
  ctxPromise: Promise<AudioContext>;
  listeners = new Set<SoundListener>();
  sounds = new Map<Path, Sound>(); // All loaded sounds and their instances
  paths = new Map<Name, Path>(); // sound names to paths
  theme = document.body.dataset.soundSet!;
  voiceStorage = storage.make('speech.voice');
  volumeStorage = storage.make('sound-volume');
  music?: SoundMove;
  primerEvents = ['touchend', 'pointerup', 'pointerdown', 'mousedown', 'keydown'];
  voiceRateRange = { min: 0.3, max: 1.7 };
  nvuiReady = memoize(() => site.asset.loadI18n('nvui'));

  constructor() {
    this.primerEvents.forEach(e => window.addEventListener(e, this.primer, { capture: true }));
    this.ctxPromise = new Promise((resolve, fail) => {
      requestIdleCallbackSafe(() => {
        this.ctx = makeAudioContext();
        if (this.ctx) resolve(this.ctx);
        else fail(new Error('AudioContext not supported'));
        window.speechSynthesis?.getVoices(); // preload
      });
    });
  }

  primer = async () => {
    if (!this.enabled()) return;
    const ctx = await this.ctxPromise;
    await ctx.resume();
    setTimeout(() => $('#warn-no-autoplay').removeClass('shown'), 500);
    for (const e of this.primerEvents) window.removeEventListener(e, this.primer, { capture: true });
  };

  async load(name: Name, path?: Path): Promise<Sound | undefined> {
    const ctx = await this.ctxPromise;
    if (path) this.paths.set(name, path);
    else path = this.paths.get(name) ?? this.resolvePath(name);
    if (!path) return undefined;
    if (this.sounds.has(path)) return this.sounds.get(path);

    const result = await fetch(path);
    if (!result.ok) throw new Error(`${path} failed ${result.status}`);

    const arrayBuffer = await result.arrayBuffer();
    const audioBuffer = await new Promise<AudioBuffer>((resolve, reject) => {
      if (ctx.decodeAudioData.length === 1) ctx.decodeAudioData(arrayBuffer).then(resolve).catch(reject);
      else ctx.decodeAudioData(arrayBuffer, resolve, reject);
    });
    const sound = new Sound(ctx, audioBuffer);
    this.sounds.set(path, sound);
    return sound;
  }

  resolvePath(name: Name): string | undefined {
    if (!this.enabled()) return undefined;
    let dir = this.theme;
    if (this.theme === 'music' || this.isSpeech()) {
      if (['move', 'capture', 'check', 'checkmate'].includes(name)) return undefined;
      dir = 'standard';
    }
    return this.url(`${dir}/${name[0].toUpperCase() + name.slice(1)}.mp3`);
  }

  url(name: Name): string {
    return site.asset.url(`sound/${name}`);
  }

  async play(name: Name, volume = 1): Promise<void> {
    if (!this.enabled()) return;
    const sound = await this.load(name);
    if (sound && (await this.resumeWithTest())) await sound.play(this.getVolume() * volume);
  }

  throttled = throttle(100, (name: Name, volume: number) => this.play(name, volume));

  async move(o?: SoundMoveOpts) {
    const volume = o?.volume ?? 1;
    if (o?.filter !== 'music' && this.theme !== 'music') {
      if (o?.name) this.throttled(o.name, volume);
      else {
        if (o?.san?.includes('x')) this.throttled('capture', volume);
        else this.throttled('move', volume);
        if (o?.san?.includes('#')) {
          this.throttled('checkmate', volume);
        } else if (o?.san?.includes('+')) {
          this.throttled('check', volume);
        }
      }
    }
    if (o?.filter === 'game' || this.theme !== 'music') return;
    this.music ??= await site.asset.loadEsm<SoundMove>('bits.soundMove');
    this.music(o);
  }

  async playAndDelayMateResultIfNecessary(name: Name): Promise<void> {
    if (this.theme === 'standard') this.play(name);
    else setTimeout(() => this.play(name), 600);
  }

  async countdown(count: number, interval = 500): Promise<void> {
    if (!this.enabled()) return;
    try {
      while (count > 0) {
        const promises = [new Promise(r => setTimeout(r, interval)), this.play(`countDown${count}`)];

        if (--count > 0) promises.push(this.load(`countDown${count}`));
        await Promise.all(promises);
      }
      await this.play('genericNotify');
    } catch (e) {
      console.error(e);
    }
  }

  playOnce(name: string): void {
    // increase chances that the first tab can put a local storage lock
    const doIt = () => {
      const store = storage.make('just-played');
      if (Date.now() - parseInt(store.get()!, 10) < 2000) return;
      store.set(String(Date.now()));
      this.play(name);
    };
    if (document.hasFocus()) doIt();
    else setTimeout(doIt, 10 + Math.random() * 500);
  }

  setVolume = this.volumeStorage.set;

  getVolume = () => {
    // garbage has been stored here by accident (e972d5612d)
    const v = parseFloat(this.volumeStorage.get() || '');
    return v >= 0 ? v : 0.7;
  };

  getVoice = (): SpeechSynthesisVoice | undefined => {
    let o: { name: string; lang: string } = { name: '', lang: document.documentElement.lang.split('-')[0] };
    try {
      o = JSON.parse(this.voiceStorage.get() ?? JSON.stringify(o));
    } catch {}
    const voiceMap = this.getVoiceMap();
    return voiceMap.get(o.name) ?? [...voiceMap.values()].find(v => v.lang.startsWith(o.lang));
  };

  getVoiceMap = (): Map<string, SpeechSynthesisVoice> => {
    const voices = speechSynthesis.getVoices();
    const voiceMap = new Map<string, SpeechSynthesisVoice>();

    for (const code of ['en', document.documentElement.lang.split('-')[0], document.documentElement.lang]) {
      voices
        .filter(v => v.lang.startsWith(code))
        .sort((a, b) => a.lang.localeCompare(b.lang))
        .forEach(v => voiceMap.set(v.name, v));
      // populate map with preferred regional language pronunciations taking precedence. if not matched
      // exactly by documentElement.lang, the chosen region will be the last one lexicographically
    }
    return voiceMap;
  };

  setVoice = (o?: { name: string; lang: string }) => {
    if (!o) this.voiceStorage.remove();
    else this.voiceStorage.set(JSON.stringify({ name: o.name, lang: o.lang }));
  };

  enabled = () => this.theme !== 'silent' && this.getVolume() !== 0;

  isSpeech = (): boolean => this.theme === 'speech';

  say = (text: string, cut = false, force = false, translated = false) =>
    this.sayLazy(() => text, cut, force, translated);

  makeUtterance(text: string, translated = false): SpeechSynthesisUtterance {
    const msg = new SpeechSynthesisUtterance(text);
    const selectedVoice = this.getVoice();
    if (selectedVoice) {
      msg.voice = selectedVoice;
    } else {
      msg.lang = translated ? document.documentElement.lang : 'en-GB';
    }
    msg.volume = this.getVolume();
    const rate = Number(localStorage.getItem('speech.rate'));
    if (rate >= this.voiceRateRange.min && rate <= this.voiceRateRange.max) msg.rate = rate;
    return msg;
  }

  sayLazy = (text: () => string, cut = false, force = false, translated = false): boolean => {
    if (typeof window.speechSynthesis === 'undefined') return false;
    if (!this.isSpeech() && !force) return false;
    this.nvuiReady()
      .then(() => {
        if (cut) speechSynthesis.cancel();
        const msg = this.makeUtterance(text(), translated);
        if (!isIos()) {
          // speech events are unreliable on iOS, but iphones do their own cancellation
          msg.onstart = () => this.listeners.forEach(l => l('start', text()));
          msg.onend = msg.onerror = () => this.listeners.forEach(l => l('stop'));
        }
        window.speechSynthesis.speak(msg);
      })
      .catch(log);
    return true;
  };

  // Speak a (possibly long) text regardless of the sound theme, resolving
  // when it has finished or been cancelled with stopSaying(). The text is
  // split into sentence-sized chunks, as browsers stall on long utterances.

  sayAsync = async (text: string, translated = false): Promise<boolean> => {
    if (typeof window.speechSynthesis === 'undefined') return false;
    const gen = ++sayGen;
    await this.nvuiReady();
    if (gen !== sayGen) return false;
    for (const chunk of splitChunks(text)) {
      if (gen !== sayGen) return false;
      const finished = await new Promise<boolean>(resolve => {
        const msg = this.makeUtterance(chunk, translated);
        // keep a reference so Chromium cannot GC the utterance mid-speech
        sayUtterance = msg;
        let settled = false;
        const settle = (value: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (cancelSay === cancel) cancelSay = undefined;
          if (sayUtterance === msg) sayUtterance = undefined;
          resolve(value);
        };
        const cancel = () => settle(false);
        cancelSay = cancel;
        // Speech events are unreliable on iOS, so also resolve after a
        // generous estimate of the speaking time. The estimate must start
        // when speech actually starts and be far longer than the chunk
        // takes: resolving early makes callers advance while earlier
        // chunks are still queued or speaking.
        let timeout = setTimeout(() => settle(true), 20000);
        msg.onstart = () => {
          this.listeners.forEach(l => l('start', chunk));
          clearTimeout(timeout);
          timeout = setTimeout(() => settle(true), (chunk.length * 250 + 5000) / (msg.rate || 1));
        };
        msg.onend = () => settle(true);
        msg.onerror = event => settle(event.error !== 'canceled' && event.error !== 'interrupted');
        window.speechSynthesis.speak(msg);
      });
      this.listeners.forEach(l => l('stop'));
      if (!finished || gen !== sayGen) return false;
    }
    return gen === sayGen;
  };

  stopSaying = (): void => {
    sayGen++;
    cancelSay?.();
    cancelSay = undefined;
    window.speechSynthesis?.cancel();
  };

  saySan = (san?: San, cut?: boolean, force?: boolean) => this.sayLazy(() => speakable(san), cut, force);

  sayOrPlay = (name: string, text: string, cut = false) => this.sayLazy(() => text, cut) || this.play(name);

  changeSet = (s: string) => {
    if (isIos()) this.ctx?.resume();
    this.theme = s;
  };

  preloadBoardSounds() {
    for (const name of ['move', 'capture', 'check', 'checkmate', 'genericNotify']) this.load(name);
  }

  async resumeWithTest(): Promise<boolean> {
    if (!this.ctx) return false;
    if (this.ctx.state !== 'running' && this.ctx.state !== 'suspended') {
      // in addition to 'closed', iOS has 'interrupted'. who knows what else is out there
      if (this.ctx.state !== 'closed') this.ctx.close();
      this.ctx = makeAudioContext();
      if (this.ctx) {
        for (const s of this.sounds.values()) s.rewire(this.ctx);
      }
    }
    // if suspended, try audioContext.resume() with a timeout (sometimes it never resolves)
    if (this.ctx?.state === 'suspended') {
      await Promise.race([
        this.ctx.resume(),
        new Promise<void>(resolve => {
          setTimeout(() => {
            $('#warn-no-autoplay').addClass('shown');
            resolve();
          }, 400);
        }),
      ]);
    }

    if (this.ctx?.state !== 'running') return false;
    $('#warn-no-autoplay').removeClass('shown');
    return true;
  }
})();

class Sound {
  node: GainNode;
  ctx: AudioContext;

  constructor(
    ctx: AudioContext,
    readonly buffer: AudioBuffer,
  ) {
    this.rewire(ctx);
  }

  play(volume = 1): Promise<void> {
    this.node.gain.setValueAtTime(volume, this.ctx.currentTime);
    const source = this.ctx.createBufferSource();
    source.buffer = this.buffer;
    source.connect(this.node);
    return new Promise<void>(resolve => {
      source.onended = () => {
        source.disconnect();
        resolve();
      };
      source.start(0);
    });
  }
  rewire(ctx: AudioContext) {
    this.node?.disconnect();
    this.ctx = ctx;
    this.node = this.ctx.createGain();
    this.node.connect(this.ctx.destination);
  }
}

function makeAudioContext(): AudioContext | undefined {
  return window.webkitAudioContext
    ? new window.webkitAudioContext({ latencyHint: 'interactive' })
    : typeof AudioContext !== 'undefined'
      ? new AudioContext({ latencyHint: 'interactive' })
      : undefined;
}

// sayAsync cancellation state (module-level: the exported anonymous
// class may not have private members)
let sayGen = 0;
let cancelSay: (() => void) | undefined;
let sayUtterance: SpeechSynthesisUtterance | undefined;

// Split text into sentence-sized chunks for speech synthesis, without
// breaking inside move numbers ("5...Na5"), decimals, or ellipses, and
// splitting over-long sentences at clause boundaries.
const splitChunks = (text: string): string[] => {
  // protect ellipses, decimals/move numbers, and abbreviations from splitting
  const protectedText = text
    .replace(/\b(e\.g|i\.e)\./g, m => m.replace(/\./g, '\u0002'))
    .replace(/\.{3}/g, '\u0001')
    .replace(/(\d)\.(\d)/g, '$1\u0002$2')
    .replace(/\b(\d+)\. ?(?=(?:[KQRBN][a-h1-8x]|[a-h][1-8]|O-O))/g, '$1\u0002 ');
  const sentences = protectedText.match(/[^.!?。！？]+[.!?。！？]+["'”)]?\s*|[^.!?。！？]+$/g) ?? [];
  const chunks: string[] = [];
  for (const sentence of sentences) {
    let rest = sentence
      .replace(/\u0001/g, '...')
      .replace(/\u0002/g, '.')
      .trim();
    while (rest.length > 180) {
      const cut = Math.max(
        rest.lastIndexOf(',', 180),
        rest.lastIndexOf(';', 180),
        rest.lastIndexOf(' ', 180),
      );
      if (cut <= 0) break;
      chunks.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks.filter(Boolean);
};
