import type { ClockCentis } from './interfaces';

const clockTokenRegex = /\[%clk\s+([\d:,.]+)\]/g;

const intPart = (part: string): number | undefined => (/^\d+$/.test(part) ? Number(part) : undefined);

const decPart = (part: string): number | undefined =>
  /^\d+(?:[.,]\d+)?$/.test(part) ? Number(part.replace(',', '.')) : undefined;

// mirrors lila.tree.Node.Comment.parseTime
export const parseClockTime = (value: string): ClockCentis | undefined => {
  const parts = value.split(':');
  if (parts.length === 3) {
    const h = intPart(parts[0]);
    const m = intPart(parts[1]);
    const s = decPart(parts[2]);
    if (h === undefined || m === undefined || s === undefined) return undefined;
    return Math.round((h * 3600 + m * 60) * 100 + s * 100);
  }
  if (parts.length === 2) {
    const h = intPart(parts[0]);
    const alt = decPart(parts[1]);
    if (h === undefined || alt === undefined) return undefined;
    const m = Math.floor(alt);
    return Math.round((h * 3600 + m * 60) * 100 + (alt - m) * 100 * 100);
  }
  return undefined;
};

export const parseClockComment = (input: string): { text: string; clock?: ClockCentis } => {
  let clock: ClockCentis | undefined;
  const text = input.replace(clockTokenRegex, (match, value: string) => {
    const parsed = parseClockTime(value);
    if (parsed === undefined) return match;
    clock = parsed;
    return '';
  });
  if (clock === undefined) return { text: input, clock: undefined };
  return {
    text: text.replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+|[ \t]+$/g, ''),
    clock,
  };
};
