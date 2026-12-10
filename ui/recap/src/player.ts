import { makeBackground, type Palette } from './background';
import { slideDurationMultiplier } from './constants';
import { esc } from './html';
import type { Opts, SlideDef } from './interfaces';
import { makeScope, type Scope } from './scope';
import { buildSlides } from './slides';

// back to the site, at the end of the recap. The site's name rather than words, so there is nothing to translate
const exitLink = (cls: string, attrs = '') =>
  `<a class="recap__exit ${cls}"${attrs} href="/">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 5l-7 7 7 7" /></svg>
    <img src="${site.asset.url('logo/lichess-white.svg')}" alt="">lichess.org</a>`;

export const skeleton = (): string => `
  <canvas class="recap__bg" aria-hidden="true"></canvas>
  <div class="blobs" aria-hidden="true">
    <div class="blob blob--a"></div>
    <div class="blob blob--b"></div>
    <div class="blob blob--c"></div>
  </div>
  <div class="grain" aria-hidden="true"></div>
  <header class="hud">
    <div class="progress"></div>
    <div class="hud__bar">
      <a href="/" class="hud__home"><img class="hud__logo" src="${site.asset.url('logo/lichess-white.svg')}" alt="Lichess"></a>
      <span class="hud__title"></span>
      <button class="hud__btn hud__pause" aria-label="${esc(i18n.site.pause)}">
        <svg viewBox="0 0 24 24"><path class="i-pause" d="M7 5h3v14H7zM14 5h3v14h-3z" /><path class="i-play" d="M8 5l11 7-11 7z" /></svg>
      </button>
      ${exitLink('hud__exit')}
    </div>
  </header>
  <main class="stage" aria-live="polite"></main>
  <button class="nav nav--prev" aria-label="Previous"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 5l-7 7 7 7" /></svg></button>
  <button class="nav nav--next" aria-label="${esc(i18n.site.next)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5l7 7-7 7" /></svg></button>`;

export function play(root: HTMLElement, opts: Opts): void {
  const $in = <E extends Element = HTMLElement>(s: string) => root.querySelector<E>(s)!;
  // slides run right to left too: the progress bar, the arrows, taps and arrow keys
  const rtl = document.documentElement.dir === 'rtl';
  const stage = $in('.stage');
  const progress = $in('.progress');
  const bg = makeBackground($in<HTMLCanvasElement>('.recap__bg'));
  const prev = $in('.nav--prev');
  const next = $in('.nav--next');
  let idx = -1;
  let current: { el: HTMLElement; scope: Scope } | undefined;
  let elapsed = 0;
  let last = performance.now();
  let paused = false;
  let holding = false;

  const go = (i: number, force = false) => {
    if (i < 0 || i >= slides.length || (i === idx && !force)) return;
    const back = i < idx;
    // skipping quickly: only ever one slide fading out, the others go at once
    stage.querySelectorAll('.slide--leaving').forEach(e => e.remove());
    let fading = false;
    if (current) {
      const old = current;
      old.scope.dispose();
      // a slide skipped before it had settled in just goes, rather than flashing in to fade out
      if (old.el.classList.contains('slide--arriving')) old.el.remove();
      else {
        old.el.classList.add('slide--leaving');
        setTimeout(() => old.el.remove(), 500);
        fading = true;
      }
    }
    idx = i;
    elapsed = 0;
    prev.classList.toggle('nav--off', i === 0);
    next.classList.toggle('nav--off', i === slides.length - 1);
    // nothing left to play or pause: the way out takes the pause button's place
    root.classList.toggle('recap--end', i === slides.length - 1);
    const def = slides[i];
    setTheme(def.theme);
    bg.warp(back ? 0.4 : 1);
    // while paused, the current slide's bar is full too, to show where you are
    bars.forEach((b, k) => (b.style.transform = `scaleX(${k < i || (k === i && paused) ? 1 : 0})`));
    const el = document.createElement('section');
    // arriving: the tap that brought this slide must not also press what is now under the finger
    el.className = `slide slide--arriving slide--${def.key}${back ? ' slide--back' : ''}${def.top ? ' slide--top' : ''}`;
    // come in once the previous slide is mostly gone, so the two don't overlap
    if (fading) el.classList.add('slide--after');
    stage.appendChild(el);
    const scope = makeScope();
    def.render(el, scope);
    // the recap ends here: a way out, below whatever the last slide shows
    if (i === slides.length - 1)
      el.insertAdjacentHTML('beforeend', exitLink('slide__exit reveal', ' style="--d:2.6s"'));
    scope.after(450, () => el.classList.remove('slide--arriving'));
    current = { el, scope };
  };

  const setTheme = (theme: Palette) => {
    // one style write rather than three
    root.style.cssText = theme.map((c, i) => `--c${i + 1}:${c}`).join(';');
    bg.setColors(theme);
  };

  const slides: SlideDef[] = buildSlides({ opts, bg, restart: () => go(0, true) });
  progress.innerHTML = slides.map(() => '<div class="progress__seg"><i></i></div>').join('');
  const bars = [...progress.querySelectorAll<HTMLElement>('i')];
  $in('.hud__title').textContent = i18n.recap.shareableTitleLichess(opts.recap!.year);

  // phones that can't keep up get a calmer recap rather than a choppy one
  let slowFrames = 0;
  let frames = 0;
  const goLite = () => {
    root.classList.add('recap--lite');
    bg.lite();
  };
  if (new URLSearchParams(location.search).has('lite')) goLite();

  const tick = (now: number) => {
    const dt = now - last;
    last = now;
    if (!document.hidden && frames++ > 30 && !root.classList.contains('recap--lite')) {
      slowFrames = dt > 34 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames > 45) goLite();
    }
    const def = slides[idx];
    if (def && !paused && !holding) {
      elapsed += dt;
      const dur = (def.dur ?? 6000) * slideDurationMultiplier;
      bars[idx].style.transform = `scaleX(${Math.min(1, elapsed / dur)})`;
      if (elapsed >= dur && idx < slides.length - 1) go(idx + 1);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const pauseBtn = $in('.hud__pause');
  const setPaused = (p: boolean) => {
    paused = p;
    root.classList.toggle('paused', p);
    pauseBtn.setAttribute('aria-label', p ? i18n.site.resume : i18n.site.pause);
  };

  // press and hold to pause; tap left/right to navigate, unless the arrows are shown (see .nav css)
  const hasArrows = matchMedia('(hover: hover) and (min-width: 900px)');
  let holdTimer: Timeout | undefined;
  let pressed = false;
  stage.addEventListener('pointerdown', e => {
    // taps on controls, or anywhere in the donate panel, must not change slide
    if ((e.target as HTMLElement).closest('a,button,.donate__panel,.donate__after')) return;
    pressed = true;
    holdTimer = setTimeout(() => (holding = true), 220);
  });
  const release = (e: PointerEvent) => {
    clearTimeout(holdTimer);
    if (!pressed) return;
    const wasHold = holding;
    holding = false;
    pressed = false;
    if (wasHold || e.type === 'pointercancel' || hasArrows.matches) return;
    // the edge to tap to go back: left, or right in right-to-left languages
    const backEdge = rtl ? e.clientX > innerWidth * 0.7 : e.clientX < innerWidth * 0.3;
    go(backEdge ? idx - 1 : idx + 1);
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  prev.onclick = () => go(idx - 1);
  next.onclick = () => go(idx + 1);
  pauseBtn.onclick = () => setPaused(!paused);
  addEventListener('keydown', e => {
    // let focused controls handle their own keys: typing in fields, Space on a button or link
    const target = e.target as HTMLElement;
    if (target.closest?.('input,textarea,select')) return;
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) go(idx + 1);
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) go(idx - 1);
    else if (e.key === ' ' && !target.closest?.('button,a')) {
      e.preventDefault();
      setPaused(!paused);
    } else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(slides.length - 1);
  });
  document.addEventListener('visibilitychange', () => document.hidden && setPaused(true));

  // #n deep-links to slide n
  const fromHash = () => {
    const n = parseInt(location.hash.slice(1), 10);
    go(Number.isFinite(n) ? Math.max(0, Math.min(slides.length - 1, n)) : 0, true);
  };
  addEventListener('hashchange', fromHash);
  fromHash();
}
