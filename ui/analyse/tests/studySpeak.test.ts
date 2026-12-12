import assert from 'node:assert/strict';
import { test } from 'node:test';

import { splitSpeechChunks } from 'lib/speech';

import { cleanForSpeech } from '../src/study/studySpeak';

// cleanForSpeech reads the localized castling strings
(globalThis as any).i18n = {
  nvui: { sanLongCastling: 'castle queenside', sanShortCastling: 'castle kingside' },
};

test('splitSpeechChunks keeps move numbers intact', () => {
  assert.deepEqual(splitSpeechChunks('After 5...Nxd5 6. Nxf7 the king is dragged out.'), [
    'After 5...Nxd5 6. Nxf7 the king is dragged out.',
  ]);
  assert.deepEqual(splitSpeechChunks('Eval is +1.5, e.g. winning. E.g. this line.'), [
    'Eval is +1.5, e.g. winning.',
    'E.g. this line.',
  ]);
});

test('cleanForSpeech + splitSpeechChunks does not split mid-move', () => {
  const text = cleanForSpeech('Standard line: 1. e4 e5 2. exd5 Qxd5 5. O-O.');
  assert.deepEqual(splitSpeechChunks(text), ['Standard line: 1. e 4 e 5 2. exd5 Qxd5 5. castle kingside.']);
});

test('cleanForSpeech strips markup and mentions, keeps Crazyhouse drops', () => {
  assert.equal(
    cleanForSpeech('See https://lichess.org/study/x [%cal Ge2e4] @someuser plays N@f7'),
    'See someuser plays N@f 7',
  );
});

test('splitSpeechChunks splits long sentences at clause boundaries', () => {
  const long = `${'word '.repeat(30)}, ${'word '.repeat(30)}.`;
  const chunks = splitSpeechChunks(long);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 185));
});
