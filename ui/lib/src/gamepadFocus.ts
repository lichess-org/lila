// Moves the keyboard focus the way the Tab key does, for game controllers.

const tabbableSelector =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"]';

const isVisible = (el: HTMLElement): boolean =>
  el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

/** What Tab would stop on, in page order. An open modal dialog keeps the focus inside it. */
export function tabbables(
  root: ParentNode = document.querySelector('dialog[open]') ?? document,
  visible: (el: HTMLElement) => boolean = isVisible,
): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(tabbableSelector)].filter(
    el => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest('[inert]') && visible(el),
  );
}

const textEntrySelector =
  'textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="image"], [type="file"], [type="color"])';

/** Where the keyboard types or changes a value, so the controller must stay out of the way. */
export const isTextEntry = (el: Element | null): boolean => !!el?.matches(textEntrySelector);

let listening = false;

// lets the stylesheet show the focus ring for focus that came from a controller
function markGamepadFocus(): void {
  const root = document.documentElement;
  root.dataset.gamepadNav = '';
  if (listening) return;
  listening = true;
  const clear = () => delete root.dataset.gamepadNav;
  window.addEventListener('pointerdown', clear, { capture: true });
  window.addEventListener('keydown', clear, { capture: true });
}

/** Like Tab (delta 1) or Shift+Tab (delta -1): wraps around at the ends. */
export function focusStep(delta: 1 | -1, items: HTMLElement[] = tabbables()): HTMLElement | undefined {
  if (!items.length) return undefined;
  const at = items.findIndex(el => el === document.activeElement);
  const next = at === -1 ? (delta > 0 ? 0 : items.length - 1) : (at + delta + items.length) % items.length;
  items[next].focus();
  markGamepadFocus();
  return items[next];
}

/** Presses the focused button or link. Text fields are left alone. */
export function activateFocused(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return false;
  if (isTextEntry(el)) return false;
  el.click();
  return true;
}
