const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Split text into sentence-sized chunks for speech synthesis, without
// breaking inside move numbers ("5...Na5"), decimals, or ellipses, and
// splitting over-long sentences at clause boundaries.
export const splitSpeechChunks = (text: string): string[] => {
  const nvui =
    (typeof window !== 'undefined' ? window.i18n?.nvui : undefined) ??
    (typeof i18n !== 'undefined' ? i18n?.nvui : undefined);
  const castlingWords = [nvui?.sanShortCastling, nvui?.sanLongCastling]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .map(escapeRe);
  const moveTarget = [
    '[KQRBN](?:[a-h1-8]{0,2}x?|@)[a-h]\\s?[1-8]',
    '[a-h](?:\\s?[1-8]|x[a-h](?:\\s?[1-8]|\\b))',
    '@[a-h]\\s?[1-8]',
    'O-O',
    '0-0',
    ...castlingWords,
  ].join('|');
  const moveNumRe = new RegExp(`\\b(\\d+)\\. ?(?=(?:${moveTarget}))`, 'g');

  // protect ellipses, decimals/move numbers, and abbreviations from splitting
  const protectedText = text
    .replace(/\b(e\.g|i\.e)\./gi, m => m.replace(/\./g, '\u0002'))
    .replace(/\.{3}/g, '\u0001')
    .replace(/(\d)\.(\d)/g, '$1\u0002$2')
    .replace(moveNumRe, '$1\u0002 ');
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
