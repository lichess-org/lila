import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseClockComment, parseClockTime } from '../src/study/clockComment';

describe('parseClockTime', () => {
  test('parses H:MM:SS', () => {
    assert.equal(parseClockTime('0:00:00'), 0);
    assert.equal(parseClockTime('1:03:56'), 383600);
    assert.equal(parseClockTime('10:40:33'), 3843300);
  });

  test('parses fractional seconds and comma decimals', () => {
    assert.equal(parseClockTime('10:40:33.55'), 3843355);
    assert.equal(parseClockTime('10:40:33,556'), 3843356);
  });

  test('parses the H:MM.SS alternative format', () => {
    assert.equal(parseClockTime('2:10'), 780000);
    assert.equal(parseClockTime('2:10.33'), 783300);
  });

  test('rejects invalid times', () => {
    assert.equal(parseClockTime(''), undefined);
    assert.equal(parseClockTime('abc'), undefined);
    assert.equal(parseClockTime('1:xx:00'), undefined);
    assert.equal(parseClockTime('1:2:3:4'), undefined);
  });
});

describe('parseClockComment', () => {
  test('extracts [%clk ...] tokens and removes them from the comment', () => {
    assert.deepEqual(parseClockComment('[%clk 1:03:56]'), { text: '', clock: 383600 });
    assert.deepEqual(parseClockComment('Hello [%clk 1:03:56]'), { text: 'Hello', clock: 383600 });
    assert.deepEqual(parseClockComment('[%clk 0:00:00] Hello'), { text: 'Hello', clock: 0 });
    assert.deepEqual(parseClockComment('Hello [%clk 1:00:00] world'), {
      text: 'Hello world',
      clock: 360000,
    });
  });

  test('strips all valid tokens and uses the last clock value', () => {
    assert.deepEqual(parseClockComment('[%clk 1:00:00] comment [%clk 0:59:59]'), {
      text: 'comment',
      clock: 359900,
    });
  });

  test('does not parse curly-brace syntax or invalid times', () => {
    assert.deepEqual(parseClockComment('{%clk 1:00:00}'), {
      text: '{%clk 1:00:00}',
      clock: undefined,
    });
    assert.deepEqual(parseClockComment('[%clk invalid]'), {
      text: '[%clk invalid]',
      clock: undefined,
    });
  });

  test('leaves ordinary comments untouched', () => {
    assert.deepEqual(parseClockComment('Good move!'), { text: 'Good move!', clock: undefined });
  });
});
