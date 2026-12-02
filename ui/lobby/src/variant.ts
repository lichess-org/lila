import { storage } from 'lib/storage';
import { confirm } from 'lib/view';

import type { Hook } from './interfaces';

type ActualVariant = Exclude<VariantKey, 'standard' | 'fromPosition'>;

const variantConfirm = (variant: ActualVariant): string =>
  `${i18n.variant[variant]}\n\n${i18n.variant[`${variant}Title`]}`;

const storageKey = (key: ActualVariant) => `lobby.variant.${key}`;

export const variantOf = (hook: Hook): VariantKey => (isActualVariant(hook.perf) ? hook.perf : 'standard');

const isActualVariant = (perf: Perf): perf is ActualVariant =>
  perf === 'chess960' ||
  perf === 'antichess' ||
  perf === 'kingOfTheHill' ||
  perf === 'threeCheck' ||
  perf === 'atomic' ||
  perf === 'horde' ||
  perf === 'racingKings' ||
  perf === 'crazyhouse';

export default async function (variant: Perf) {
  if (!isActualVariant(variant)) return true;
  if (storage.get(storageKey(variant))) return true;
  const confirmed = await confirm(variantConfirm(variant));
  if (confirmed) storage.set(storageKey(variant), '1');
  return confirmed;
}
