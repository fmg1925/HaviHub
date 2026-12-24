// CurseForge-style tooltips. Any element with data-tip="text" shows one while
// hovered (data-tip-pos: top | bottom | right | left, default top). Over a
// wide element (a whole table cell, a long row) a tip above or below it
// points at the mouse instead of the element's middle, so it shows up where
// the person is looking.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const GAP = 10;
// wider than this, a tip above or below follows the mouse across it
const WIDE = 240;

function place(rect, pos, w, h) {
  let x;
  let y;
  if (pos === 'right') {
    x = rect.right + GAP;
    y = rect.top + rect.height / 2 - h / 2;
  } else if (pos === 'left') {
    x = rect.left - GAP - w;
    y = rect.top + rect.height / 2 - h / 2;
  } else if (pos === 'bottom') {
    x = rect.left + rect.width / 2 - w / 2;
    y = rect.bottom + GAP;
  } else {
    x = rect.left + rect.width / 2 - w / 2;
    y = rect.top - GAP - h;
  }
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const cx = Math.max(6, Math.min(vw - w - 6, x));
  const cy = Math.max(6, Math.min(vh - h - 6, y));
  // keep the arrow pointing at the element when the box had to move
  const arrow = pos === 'top' || pos === 'bottom' ? rect.left + rect.width / 2 - cx : rect.top + rect.height / 2 - cy;
  return { x: cx, y: cy, arrow };
}

export default function TooltipLayer() {
  const [tip, setTip] = useState(null);
  const [geo, setGeo] = useState(null);
  const box = useRef(null);

  useEffect(() => {
    let timer = null;
    let current = null;
    let mouseX = 0;
    const move = (e) => {
      mouseX = e.clientX;
    };
    const hide = () => {
      clearTimeout(timer);
      current = null;
      setTip(null);
    };
    let byKey = false;
    // the keyboard's own way in: only for a focus that moved with Tab or the
    // arrows (a dialog that gives the focus back shows no tip)
    const focus = (e) => byKey && over(e);
    const keyed = (e) => {
      byKey = e.key === 'Tab' || /^Arrow/.test(e.key);
      hide();
    };
    const pressed = () => {
      byKey = false;
      hide();
    };
    const over = (e) => {
      const el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
      if (el === current) return;
      clearTimeout(timer);
      current = el;
      setTip(null);
      if (!el || !el.getAttribute('data-tip')) return;
      timer = setTimeout(() => {
        if (!el.isConnected) return;
        const pos = el.getAttribute('data-tip-pos') || 'top';
        let rect = el.getBoundingClientRect();
        if ((pos === 'top' || pos === 'bottom') && rect.width > WIDE && mouseX >= rect.left && mouseX <= rect.right) {
          rect = { left: mouseX, right: mouseX, width: 0, top: rect.top, bottom: rect.bottom, height: rect.height };
        }
        setTip({ text: el.getAttribute('data-tip'), pos, rect, id: Date.now() });
      }, 380);
    };
    const leaveWindow = (e) => {
      if (!e.relatedTarget) hide();
    };
    document.addEventListener('mouseover', over);
    document.addEventListener('mousemove', move, { passive: true });
    document.addEventListener('mouseout', leaveWindow);
    document.addEventListener('focusin', focus);
    document.addEventListener('mousedown', pressed, true);
    document.addEventListener('keydown', keyed, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mouseover', over);
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseout', leaveWindow);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('mousedown', pressed, true);
      document.removeEventListener('keydown', keyed, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !box.current) return setGeo(null);
    const r = box.current.getBoundingClientRect();
    setGeo(place(tip.rect, tip.pos, r.width, r.height));
    return undefined;
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={box}
      key={tip.id}
      className={`tip tip-${tip.pos} ${geo ? 'show' : ''}`}
      role="tooltip"
      style={geo ? { left: geo.x, top: geo.y, '--arrow': `${geo.arrow}px` } : { left: -9999, top: -9999 }}
    >
      {tip.text}
    </div>
  );
}
