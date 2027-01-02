// no side effects allowed due to re-export by index.ts

import { isFirefox } from '@/device';
import type { ClientEval } from '@/tree/types';
import { domDialog } from '@/view';

import { escapeHtml } from '../index';

export const useFirstEval = (a: ClientEval, b: ClientEval, desiredPvs: number): boolean =>
  (a.pvs.length === desiredPvs && b.pvs.length !== desiredPvs) || a.nodes >= b.nodes;

export function renderEval(e: number): string {
  e = Math.max(Math.min(Math.round(e / 10) / 10, 99), -99);
  return (e > 0 ? '+' : '') + e.toFixed(1);
}

export function renderNodes(nodes: number | undefined): string {
  if (!nodes || nodes < 0) return '';
  if (nodes < 1000) return `${nodes} nodes`;
  for (const [i, suffix] of ['K', 'M', 'B', 'T'].entries()) {
    const scaled = (nodes / 1000 ** (i + 1)).toFixed(2);
    if (Number(scaled) < 1000) return `${scaled}${suffix} nodes`;
  }
  return '';
}

export function sanIrreversible(variant: VariantKey, san: string): boolean {
  if (san.startsWith('O-O')) return true;
  if (variant === 'crazyhouse') return false;
  if (san.includes('x')) return true; // capture
  if (san[0].toLowerCase() === san[0]) return true; // pawn move
  return variant === 'threeCheck' && san.includes('+');
}

export const sharedWasmMemory = (lo: number, hi = 32767): WebAssembly.Memory => {
  let shrink = 4; // 32767 -> 24576 -> 16384 -> 12288 -> 8192 -> 6144 -> etc
  while (true) {
    try {
      return new WebAssembly.Memory({ shared: true, initial: lo, maximum: hi });
    } catch (e) {
      if (hi <= lo || !(e instanceof RangeError)) throw e;
      hi = Math.max(lo, Math.ceil(hi - hi / shrink));
      shrink = shrink === 4 ? 3 : 4;
    }
  }
};

export function showEngineError(engine: string, error: string): void {
  domDialog({
    closeButton: true,
    class: 'engine-error',
    modal: true,
    easyClose: 'clickOutside',
    htmlText:
      `<h2>${escapeHtml(engine)} <bad>error</bad></h2>` +
      (error.includes('Status 503')
        ? $html`
          <p>Your external engine does not appear to be connected.</p>
          <p>Please check the network and restart your provider if possible.</p>`
        : $html`
          <pre>${escapeHtml(error)}</pre>
          <h2>Things to try</h2>
          <ul>
            <li>Decrease memory slider in engine settings</li>
            <li>Clear site data for lichess.org</li>
            <li>Select another engine</li>
            <li>Update your browser</li>
          </ul>`),
  }).then(dlg => {
    const select = () =>
      setTimeout(() => {
        const range = document.createRange();
        range.selectNodeContents(dlg.view.querySelector('.err')!);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      }, 0);
    dlg.view.querySelector('.err')?.addEventListener('focus', select);
    dlg.show();
  });
}

export function disableLeakyAtomicsWaitAsync(): void {
  // https://bugzilla.mozilla.org/show_bug.cgi?id=2077868
  if (isFirefox()) (Atomics as any).waitAsync = undefined;
}
