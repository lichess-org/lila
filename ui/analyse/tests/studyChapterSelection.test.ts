import assert from 'node:assert/strict';
import { test } from 'node:test';

import { prop } from 'lib';

import type { ChapterId, ChapterPreview } from '../src/study/interfaces';
import { ChapterSelection, StudyChapters, shiftBlock } from '../src/study/studyChapters';

const ids = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd', 'eeeeeeee'];

const chapters = (list: string[] = ids) =>
  new StudyChapters(prop(list.map(id => ({ id, name: id }) as ChapterPreview)));

const selection = (current: ChapterId = ids[0], list = chapters()) =>
  new ChapterSelection(list, () => current);

const selected = (sel: ChapterSelection) => ids.filter(sel.has);

test('toggle grows and shrinks the selection from its ends', () => {
  const sel = selection(ids[2]);
  sel.toggle(ids[1]);
  sel.toggle(ids[3]);
  assert.deepEqual(selected(sel), ids.slice(1, 4));
  sel.toggle(ids[3]);
  assert.deepEqual(selected(sel), ids.slice(1, 3));
});

test('the first toggle includes the open chapter', () => {
  const sel = selection(ids[2]);
  sel.toggle(ids[3]);
  assert.deepEqual(selected(sel), ids.slice(2, 4));
  sel.reset(ids[2]);
  sel.toggle(ids[0]);
  assert.deepEqual(selected(sel), []);
});

test('toggle cannot leave a gap', () => {
  const sel = selection();
  sel.toggle(ids[1]);
  sel.toggle(ids[3]);
  assert.deepEqual(selected(sel), ids.slice(0, 2));
  sel.reset(ids[1]);
  sel.extendTo(ids[3]);
  sel.toggle(ids[2]);
  assert.deepEqual(selected(sel), ids.slice(1, 4));
});

test('prune drops a selection that was split up', () => {
  const list = chapters();
  const sel = new ChapterSelection(list, () => ids[0]);
  sel.extendTo(ids[1]);
  list.all().splice(1, 0, ...list.all().splice(4, 1));
  sel.prune();
  assert.equal(sel.size(), 0);
});

test('a block shifts one place at a time, and stops at the ends', () => {
  const list = listOf(ids);
  const group = Array.from(list.children).slice(0, 4) as HTMLElement[];
  shiftBlock(list, group, true);
  assert.deepEqual(order(list), [ids[4], ...ids.slice(0, 4)]);
  shiftBlock(list, group, true);
  assert.deepEqual(order(list), [ids[4], ...ids.slice(0, 4)]);
  shiftBlock(list, group, false);
  assert.deepEqual(order(list), ids);
});

test('shift click extends from the current chapter', () => {
  const sel = selection(ids[1]);
  sel.extendTo(ids[3]);
  assert.deepEqual(selected(sel), ids.slice(1, 4));
});

test('shift click extends backwards, and re-extends from the same anchor', () => {
  const sel = selection(ids[3]);
  sel.extendTo(ids[1]);
  assert.deepEqual(selected(sel), ids.slice(1, 4));
  sel.extendTo(ids[4]);
  assert.deepEqual(selected(sel), ids.slice(3));
});

test('anchor moves to the last chapter clicked', () => {
  const sel = selection(ids[2]);
  sel.toggle(ids[2]);
  sel.extendTo(ids[4]);
  assert.deepEqual(selected(sel), ids.slice(2));
});

test('reset drops the selection and reports whether it had one', () => {
  const sel = selection();
  assert.equal(sel.reset(ids[0]), false);
  sel.toggle(ids[1]);
  assert.equal(sel.reset(ids[0]), true);
  assert.equal(sel.size(), 0);
});

test('prune forgets chapters that are gone', () => {
  const list = chapters();
  const sel = new ChapterSelection(list, () => ids[0]);
  sel.extendTo(ids[2]);
  list.all().splice(1, 1);
  sel.prune();
  assert.deepEqual(selected(sel), [ids[0], ids[2]]);
});

const listOf = (order: string[]) => {
  const list = document.createElement('div');
  for (const id of order) {
    const button = document.createElement('button');
    button.dataset['id'] = id;
    list.appendChild(button);
  }
  return list;
};

const order = (list: HTMLElement) => Array.from(list.children).map(c => (c as HTMLElement).dataset['id']);
