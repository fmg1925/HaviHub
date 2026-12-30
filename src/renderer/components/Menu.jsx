// Popover menus (anchored to an element or to the mouse position).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { focusables, setAnchor, whenReleased } from '../lib/focus.js';

// side='right': opens beside the anchor (bottom-aligned), for the left bar
export function Popover({ anchor, point, open, onClose, align = 'left', side = 'bottom', children, className = '', offset = 6, matchWidth = false, maxHeight }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: -9999, top: -9999, minWidth: 0 });

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const el = ref.current;
    let w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left;
    let top;
    let minWidth = 0;
    if (point) {
      left = point.x;
      top = point.y;
    } else if (anchor && anchor.current) {
      const r = anchor.current.getBoundingClientRect();
      // the min-width is applied after this measure: place it with its final width
      if (matchWidth) w = Math.max(w, r.width);
      if (side === 'right') {
        left = r.right + offset + 4;
        top = r.bottom - h;
      } else {
        left = align === 'right' ? r.right - w : r.left;
        top = r.bottom + offset;
        if (top + h > vh - 8 && r.top - h - offset > 8) top = r.top - h - offset;
      }
      if (matchWidth) minWidth = r.width;
    } else return;
    left = Math.max(8, Math.min(left, vw - w - 8));
    top = Math.max(8, Math.min(top, vh - h - 8));
    setPos({ left, top, minWidth });
  }, [open, anchor, point, align, side, offset, matchWidth, children]);

  // what opened it, for a dialog opened from one of its items; and the focus
  // goes back there when the menu closes with it inside
  useLayoutEffect(() => {
    const el = ref.current;
    const from = anchor && anchor.current;
    if (!open || !el || !from) return undefined;
    setAnchor(el, from);
    return () => {
      // (its entries are already gone from the page here: the focus is then on nothing)
      whenReleased(() => {
        const at = document.activeElement;
        if ((!at || at === document.body || el.contains(at)) && from.isConnected) from.focus({ preventScroll: true });
      });
    };
  }, [open, anchor]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      // the tutorial's card sits over the page: a click on it is not one beside the menu
      if (e.target && e.target.closest && e.target.closest('.tour')) return;
      if (anchor && anchor.current && anchor.current.contains(e.target)) return;
      onClose();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault(); // used here: the dialog or the page below stays (Modal.jsx, MrShell.jsx)
        onClose();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Tab') return;
      const box = ref.current;
      const at = document.activeElement;
      const inside = box && box.contains(at);
      const anchored = anchor && anchor.current && anchor.current.contains(at);
      if (!box || (!inside && !anchored && at !== document.body)) return;
      if (e.key === 'Tab') {
        // it is drawn at the end of the page: without this Tab would never reach it
        const list = focusables(box);
        const out = inside && at === (e.shiftKey ? list[0] : list[list.length - 1]);
        if (inside && !out) return;
        e.preventDefault();
        if (inside || !list.length || e.shiftKey) onClose();
        else list[0].focus();
        return;
      }
      // the arrows walk the menu's entries (not in a panel with fields of its own)
      if (inside && /^(INPUT|TEXTAREA)$/.test(at.tagName)) return;
      const items = focusables(box).filter((x) => x.classList.contains('menu-item'));
      if (!items.length) return;
      e.preventDefault();
      const i = items.indexOf(at);
      const next = i < 0 ? Math.max(0, items.findIndex((x) => x.querySelector('.menu-check'))) : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    };
    const onBlur = () => onClose();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, [open, onClose, anchor]);

  // opened under the pointer: the second press of a double click chooses nothing
  const onClickCapture = (e) => {
    if (point && e.detail > 1) e.stopPropagation();
  };

  if (!open) return null;
  return createPortal(
    <div ref={ref} onClickCapture={onClickCapture} className={`popover ${className}`} style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth || undefined, maxHeight }} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({ icon, label, onClick, danger, disabled, right, external, checked, hint }) {
  return (
    <button className={`menu-item${danger ? ' danger' : ''}`} disabled={disabled} onClick={onClick}>
      {icon !== undefined ? <span className="menu-icon">{typeof icon === 'string' ? <Icon name={icon} size={20} /> : icon || null}</span> : null}
      <span className="menu-label">
        {label}
        {hint ? <small>{hint}</small> : null}
      </span>
      {checked ? <Icon name="check" size={16} className="menu-check" /> : null}
      {right}
      {external ? <Icon name="external" size={18} className="menu-ext" /> : null}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-sep" />;
}

export function MenuHeader({ children }) {
  return <div className="menu-header">{children}</div>;
}

// Hook for a simple anchored menu
export function useMenu() {
  const anchor = useRef(null);
  const [open, setOpen] = useState(false);
  return { anchor, open, setOpen, toggle: () => setOpen((o) => !o), close: () => setOpen(false) };
}

// Hook for context menus at mouse position
export function useContextMenu() {
  const [state, setState] = useState(null);
  return {
    point: state ? state.point : null,
    data: state ? state.data : null,
    open: Boolean(state),
    show: (e, data) => {
      e.preventDefault();
      e.stopPropagation();
      setState({ point: { x: e.clientX, y: e.clientY }, data });
    },
    close: () => setState(null),
  };
}
