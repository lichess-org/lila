import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { activateFocused, focusStep, isTextEntry, tabbables } from '../src/gamepadFocus';

const all = () => true;
const ids = (els: HTMLElement[]) => els.map(el => el.id);

describe('gamepad focus, like the Tab key', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <a id="link" href="/x">link</a>
      <button id="b1">one</button>
      <button id="off" disabled>off</button>
      <div id="div" tabindex="0">div</div>
      <div id="skip" tabindex="-1">skip</div>
      <input id="hidden" type="hidden">
      <input id="text" type="text">
      <div inert><button id="inert">inert</button></div>
      <a id="nohref">no href</a>
      <input id="check" type="checkbox">`;
    (document.activeElement as HTMLElement | null)?.blur();
  });

  test('finds what Tab would stop on, in page order', () => {
    assert.deepEqual(ids(tabbables(document, all)), ['link', 'b1', 'div', 'text', 'check']);
  });

  test('leaves out what is not shown', () => {
    assert.deepEqual(ids(tabbables(document, el => el.id !== 'b1')), ['link', 'div', 'text', 'check']);
  });

  test('keeps the focus inside an open dialog', () => {
    document.body.insertAdjacentHTML('beforeend', '<dialog open><button id="in">in</button></dialog>');
    assert.deepEqual(ids(tabbables(undefined, all)), ['in']);
  });

  test('steps forward and back, and wraps around', () => {
    const items = tabbables(document, all);
    assert.equal(focusStep(1, items)?.id, 'link', 'forward from nothing starts at the first');
    assert.equal(focusStep(1, items)?.id, 'b1');
    assert.equal(focusStep(-1, items)?.id, 'link');
    assert.equal(focusStep(-1, items)?.id, 'check', 'wraps to the last');
    assert.equal(focusStep(1, items)?.id, 'link', 'and back to the first');
    assert.equal(document.activeElement?.id, 'link');
  });

  test('backward from nothing starts at the last', () => {
    assert.equal(focusStep(-1, tabbables(document, all))?.id, 'check');
  });

  test('marks the focus as coming from a controller until the mouse or keyboard is used', () => {
    focusStep(1, tabbables(document, all));
    assert.equal('gamepadNav' in document.documentElement.dataset, true);
    window.dispatchEvent(new window.Event('keydown'));
    assert.equal('gamepadNav' in document.documentElement.dataset, false);
  });

  test('knows which fields are typed into', () => {
    const is = (id: string) => isTextEntry(document.getElementById(id));
    assert.equal(is('text'), true);
    assert.equal(is('check'), false, 'a checkbox is pressed, not typed into');
    assert.equal(is('b1'), false);
    document.body.insertAdjacentHTML(
      'beforeend',
      '<textarea id="ta"></textarea><select id="sel"></select><input id="radio" type="radio"><input id="plain">',
    );
    assert.equal(is('ta'), true);
    assert.equal(is('sel'), true);
    assert.equal(is('radio'), false);
    assert.equal(is('plain'), true);
    assert.equal(isTextEntry(null), false);
  });

  test('does nothing when there is nothing to focus', () => {
    assert.equal(focusStep(1, []), undefined);
  });

  test('south presses the focused button or link, not text fields', () => {
    let clicks = 0;
    document.getElementById('b1')!.addEventListener('click', () => clicks++);
    assert.equal(activateFocused(), false, 'nothing focused');
    document.getElementById('b1')!.focus();
    assert.equal(activateFocused(), true);
    assert.equal(clicks, 1);
    document.getElementById('text')!.focus();
    assert.equal(activateFocused(), false);
    document.getElementById('check')!.focus();
    assert.equal(activateFocused(), true);
    assert.equal((document.getElementById('check') as HTMLInputElement).checked, true);
  });
});
