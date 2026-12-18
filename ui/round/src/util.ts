import type { EncodedDests, RoundData, Step } from './interfaces';

export function parsePossibleMoves(dests?: EncodedDests): Dests {
  const dec: Dests = new Map();
  if (!dests) return dec;
  if (typeof dests === 'string')
    for (const ds of dests.split(' ')) {
      dec.set(ds.slice(0, 2) as Key, (ds.slice(2).match(/.{2}/g) || []) as Key[]);
    }
  else for (const k in dests) dec.set(k as Key, (dests[k].match(/.{2}/g) || []) as Key[]);
  return dec;
}

export const firstPly = (d: RoundData): number => d.steps[0].ply;

export const lastPly = (d: RoundData): number => lastStep(d).ply;

export const lastStep = (d: RoundData): Step => d.steps[d.steps.length - 1];

export const plyStep = (d: RoundData, ply: number): Step => d.steps[ply - firstPly(d)];

export const upgradeServerData = (d: RoundData): void => {
  if (d.correspondence) d.correspondence.showBar = d.pref.clockBar;

  if (['horde', 'crazyhouse'].includes(d.game.variant.key)) d.pref.showCaptured = false;

  if (d.expiration) d.expiration.movedAt = Date.now() - d.expiration.idleMillis;
};

export function cleanDom(): void {
  setTimeout(
    () => {
      document.querySelectorAll('html>div:not([class],[id])').forEach(div => {
        try {
          div.attachShadow({ mode: 'open' }).innerHTML = '<slot>';
          div.remove();
        } catch (_) {
          div.remove();
        }
      });
      cleanDom();
    },
    1000 * (Math.random() * 15 + 5),
  );
}
