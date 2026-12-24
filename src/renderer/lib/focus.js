// The keyboard inside a window that covers the page (a dialog, the picture
// viewer, the welcome, the tour): it takes the focus when it opens, Tab goes
// round inside it, and closing gives the focus back to what opened it.
import { useEffect, useLayoutEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';
// the covering windows open now, the last one on top
const stack = [];

// what a menu was opened from: its items are gone by the time a dialog opened from one closes
const anchors = new WeakMap();
export const setAnchor = (menu, anchor) => anchors.set(menu, anchor);

export function focusables(box) {
  return [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && !el.disabled && !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
}

function opener() {
  const el = document.activeElement;
  const menu = el && el.closest && el.closest('.popover');
  return (menu && anchors.get(menu)) || el;
}

// a key held down now: Enter closes a dialog on its way down, and the button
// that got the focus back at that moment would be pressed by the same Enter
let keyDown = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (keyDown = true), true);
  window.addEventListener('keyup', () => (keyDown = false), true);
  window.addEventListener('blur', () => (keyDown = false)); // the window's own (not capturing: a field's would count)
}
export function whenReleased(fn) {
  if (!keyDown) return fn();
  const once = () => {
    window.removeEventListener('keyup', once);
    window.removeEventListener('blur', once);
    setTimeout(fn);
  };
  window.addEventListener('keyup', once);
  window.addEventListener('blur', once);
}

const isLoose = () => !document.activeElement || document.activeElement === document.body;

function onTab(e) {
  if (e.key !== 'Tab' || e.defaultPrevented || !stack.length) return;
  const box = stack[stack.length - 1];
  const at = document.activeElement;
  // a menu opened from the dialog has its own order, and its own way in (Menu.jsx)
  if ([...document.querySelectorAll('.popover')].some((m) => m.contains(at) || (anchors.get(m) && anchors.get(m).contains(at)))) return;
  const list = focusables(box);
  if (!list.length) {
    e.preventDefault();
    box.focus();
    return;
  }
  const inside = box.contains(at) && at !== box;
  const edge = e.shiftKey ? list[0] : list[list.length - 1];
  if (inside && at !== edge) return;
  e.preventDefault();
  (e.shiftKey ? list[list.length - 1] : list[0]).focus();
}

// ref: the window's own element, with tabIndex={-1}; active: false while it isn't shown
export function useDialogFocus(ref, active = true) {
  // read while drawing: a field with autoFocus takes the focus before any effect
  const back = useRef(null);
  const was = useRef(false);
  if (active && !was.current) back.current = opener();
  was.current = active;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!active || !box) return undefined;
    if (!stack.length) window.addEventListener('keydown', onTab);
    stack.push(box);
    if (!box.contains(document.activeElement)) box.focus({ preventScroll: true });
    return () => {
      stack.splice(stack.lastIndexOf(box), 1);
      if (!stack.length) window.removeEventListener('keydown', onTab);
    };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps -- ref is always the same
  // (not in the effect above: there the window is still in the page, with the focus in it)
  useEffect(() => {
    if (!active) return undefined;
    return () => {
      // only when nothing else took it (another dialog, a click elsewhere)
      const el = back.current;
      whenReleased(() => {
        if (isLoose() && el && el.isConnected && el !== document.body) el.focus({ preventScroll: true });
      });
    };
  }, [active]);
}

// What makes a card or a row that opens something work with the keyboard too.
// Only the key pressed on it itself counts: Enter on a button or a switch
// inside it is that one's.
export const onOwnEnter = (fn) => (e) => {
  if (e.key === 'Enter' && e.target === e.currentTarget) fn(e);
};
export const pressable = (fn) => ({ role: 'button', tabIndex: 0, onKeyDown: onOwnEnter(fn) });
// the same for one choice of a role="radiogroup"
export const radio = (checked, fn) => ({
  role: 'radio',
  'aria-checked': Boolean(checked),
  tabIndex: 0,
  onKeyDown: (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== e.currentTarget) return;
    e.preventDefault(); // Space would scroll the page
    fn(e);
  },
});
