// The guided tour after the first-start welcome (and again from Ayuda): one
// step per part of Havi Hub over the real interface. Each one opens the page it
// talks about and lights up its parts ([data-tour="…"], or a selector) with a
// card beside them. Skip it at any time; it isn't shown again by itself.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../lib/focus.js';
import Icon from './Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { t } from '../lib/i18n.js';

// inst: a profile to show the inside of one (left out with none); signedIn:
// with an account, its menu opens; without, the button is where to sign in
const STEPS = (inst, signedIn) =>
  [
    {
      id: 'discover',
      route: { page: 'discover' },
      targets: ['sources', 'types', 'more'],
      icon: 'compass',
      title: t('CurseForge y Modrinth juntos'),
      text: t('Busca en CurseForge, en Modrinth o en los dos.'),
    },
    {
      id: 'library',
      route: { page: 'library' },
      targets: ['filter', 'create'],
      icon: 'layers',
      title: t('Tus perfiles'),
      text: t('Arrástralos para agruparlos. Clic derecho para más opciones.'),
    },
    inst && {
      id: 'instance',
      route: { page: 'instance', id: inst.id, tab: 'content' },
      targets: ['instance-tabs', 'content-bar'],
      icon: 'puzzle',
      title: t('Dentro de un perfil'),
      text: t('Activa, actualiza o fija tus mods. Sus mundos, logs y capturas, en las pestañas.'),
    },
    {
      id: 'account',
      route: { page: 'library' },
      // a click on the skin's face opens the account menu: lit up with it
      open: signedIn ? 'account' : undefined,
      targets: ['account', '.account-menu'],
      icon: 'users',
      text: signedIn ? t('Cambia de cuenta o agrega una nueva.') : t('Inicia sesión aquí con tu cuenta de Microsoft.'),
    },
    {
      id: 'layout',
      route: { page: 'settings', section: 'themes' },
      targets: ['layout', 'settings-themes'],
      icon: 'layout',
      title: t('¿No te gusta este diseño? Puedes cambiarlo.'),
      text: t('Cambia entre CurseForge y Modrinth cuando quieras.'),
    },
    {
      id: 'help',
      route: { page: 'help' },
      targets: ['.help-reach', 'report'],
      icon: 'help',
      title: t('Si algo falla'),
      text: t('El botón rojo prepara un reporte con tu log, que tú envías. Este tutorial se repite desde aquí.'),
    },
  ].filter(Boolean);

const GAP = 14;
const PAD = 6;

const find = (target) => document.querySelector(target.startsWith('.') ? target : `[data-tour="${target}"]`);

function measure(targets) {
  const out = [];
  for (const target of targets) {
    const el = find(target);
    const r = el ? el.getBoundingClientRect() : null;
    if (r && r.width && r.height) out.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  }
  return out;
}

const same = (a, b) => a.length === b.length && a.every((r, i) => r.x === b[i].x && r.y === b[i].y && r.w === b[i].w && r.h === b[i].h);

// The lit parts, measured on every frame while the tour is open: the page under
// it may still be loading, changing layout or opening a menu
function useTargetRects(targets) {
  const [rects, setRects] = useState([]);
  const key = targets.join('|');
  useLayoutEffect(() => {
    let frame = 0;
    let last = [];
    const tick = () => {
      const next = measure(targets);
      if (!same(next, last)) {
        last = next;
        setRects(next);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return rects;
}

// The menu a step opens (the account's): opened as if clicked, opened again if
// a click on the tour closed it, closed when the step ends
function useOpenMenu(open) {
  useEffect(() => {
    if (!open) return undefined;
    let frame = 0;
    let missing = 0;
    const click = () => {
      const anchor = find(open);
      if (anchor) anchor.click();
    };
    // closed for a while (a click on the tour card, the window resized): again
    const tick = () => {
      if (document.querySelector('.account-menu')) missing = 0;
      else if (++missing > 30) {
        click();
        missing = 0;
      }
      frame = requestAnimationFrame(tick);
    };
    // let the page it is on show up first
    const start = setTimeout(() => {
      if (!document.querySelector('.account-menu')) click();
      tick();
    }, 250);
    return () => {
      clearTimeout(start);
      cancelAnimationFrame(frame);
      // any click outside a menu closes it
      if (document.querySelector('.account-menu')) document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    };
  }, [open]);
}

// Where the card goes: below, above, right or left of the first lit part (what
// the step is about), inside the window; the first spot that covers none of the
// lit parts, else the one that covers the least of them
function place(rects, size, vw, vh) {
  const clamp = (p) => ({ left: Math.round(Math.min(Math.max(16, p.left), vw - size.w - 16)), top: Math.round(Math.min(Math.max(16, p.top), vh - size.h - 16)) });
  if (!rects.length) return clamp({ left: (vw - size.w) / 2, top: (vh - size.h) / 2 });
  const main = rects[0];
  const cx = main.x + main.w / 2 - size.w / 2;
  const cy = main.y + main.h / 2 - size.h / 2;
  // beside it, or beside all of them (a lit menu hangs under its button)
  const x1 = Math.min(...rects.map((r) => r.x)) - PAD - GAP;
  const x2 = Math.max(...rects.map((r) => r.x + r.w)) + PAD + GAP;
  const y1 = Math.min(...rects.map((r) => r.y)) - PAD - GAP;
  const y2 = Math.max(...rects.map((r) => r.y + r.h)) + PAD + GAP;
  const spots = [
    { left: cx, top: main.y + main.h + PAD + GAP, fits: main.y + main.h + PAD + GAP + size.h <= vh - 16 },
    { left: cx, top: main.y - PAD - GAP - size.h, fits: main.y - PAD - GAP - size.h >= 16 },
    { left: x2, top: cy, fits: x2 + size.w <= vw - 16 },
    { left: x1 - size.w, top: cy, fits: x1 - size.w >= 16 },
    { left: cx, top: y2, fits: y2 + size.h <= vh - 16 },
    { left: cx, top: y1 - size.h, fits: y1 - size.h >= 16 },
  ];
  const covered = (p) =>
    rects.reduce((sum, r) => {
      const w = Math.min(p.left + size.w, r.x + r.w + PAD) - Math.max(p.left, r.x - PAD);
      const h = Math.min(p.top + size.h, r.y + r.h + PAD) - Math.max(p.top, r.y - PAD);
      return sum + (w > 0 && h > 0 ? w * h : 0);
    }, 0);
  let best = null;
  for (const spot of spots) {
    const p = clamp(spot);
    const c = covered(p) + (spot.fits ? 0 : 1e9);
    if (!best || c < best.c) best = { p, c };
    if (c === 0) break;
  }
  return best.p;
}

const onRoute = (route, want) => Object.keys(want).every((k) => route[k] === want[k]);

export default function Tour() {
  const app = useApp();
  const pending = Boolean(app.config && app.config.tourPending);
  const [i, setI] = useState(0);
  // the profile shown: chosen once when the tour starts, so the steps keep still
  const inst = useRef(null);
  if (pending && !inst.current) inst.current = (app.instances && app.instances[0]) || false;
  if (!pending && inst.current !== null) inst.current = null;
  const steps = STEPS(inst.current || null, app.accounts.length > 0);
  const step = steps[i] || steps[0];
  const card = useRef(null);
  const [size, setSize] = useState({ w: 380, h: 200 });
  const [ending, setEnding] = useState(false);
  const rects = useTargetRects(pending ? step.targets : []);
  // where the card was when the pointer went down on it
  const placed = useRef(null);
  const held = useRef(null);
  useEffect(() => {
    const up = () => {
      held.current = null;
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);
  // the page under it can be seen, not used: a lit menu included
  useEffect(() => {
    document.body.classList.toggle('touring', pending);
    return () => document.body.classList.remove('touring');
  }, [pending]);
  useOpenMenu(pending && !ending ? step.open : null);

  // where the person was when it started: skipped or finished, back there
  const home = useRef(null);
  if (pending && !home.current) home.current = app.route;
  // started again later (Ayuda → Ver el tutorial): from the first step
  useEffect(() => {
    if (!pending) {
      home.current = null;
      setI(0);
      setEnding(false);
    }
  }, [pending]);
  const box = useRef(null);
  const finish = useCallback(() => {
    setEnding(true);
    const back = home.current;
    if (back && !onRoute(app.route, back)) app.navigate(back);
    return app.updateConfig({ tourPending: false, tourDone: true });
  }, [app]);
  const go = useCallback(
    (n) => {
      if (n >= steps.length) return finish();
      setI(Math.max(0, n));
    },
    [steps.length, finish],
  );

  // each step shows its page
  useEffect(() => {
    if (pending && !onRoute(app.route, step.route)) app.navigate(step.route);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, i]);

  useEffect(() => {
    if (!pending) return undefined;
    const onKey = (e) => {
      if (document.querySelector('.modal-backdrop')) return;
      // the arrows of a search box the page focused move its text, not the tour
      const typing = e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (typing && e.key !== 'Escape') return;
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight') go(i + 1);
      else if (e.key === 'ArrowLeft' && i > 0) go(i - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, i, go, finish]);

  // its size, again whenever it changes (another step, a narrower window)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- compared first, so it settles
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w !== size.w || h !== size.h) setSize({ w, h });
  });

  useDialogFocus(box, Boolean(pending));
  if (!pending) return null;

  // the card goes beside the part the step is about, where it covers no lit part;
  // held still while it is pressed, so a click always lands where it started
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let pos = place(rects, size, vw, vh);
  if (held.current) pos = held.current;
  else placed.current = pos;
  const last = i === steps.length - 1;

  return createPortal(
    <div ref={box} tabIndex={-1} className="tour" role="dialog" aria-modal="true" aria-labelledby={step.title ? 'tour-title' : undefined} aria-label={step.title ? undefined : step.text}>
      {/* everything dimmed but the lit parts */}
      <svg className="tour-shade" width="100%" height="100%" aria-hidden="true">
        <defs>
          <mask id="tour-holes">
            <rect x="0" y="0" width="100%" height="100%" fill="#fff" />
            {rects.map((r, n) => (
              <rect key={n} className="tour-hole" fill="#000" style={{ x: r.x - PAD, y: r.y - PAD, width: r.w + PAD * 2, height: r.h + PAD * 2 }} />
            ))}
          </mask>
        </defs>
        <rect x="0" y="0" width="100%" height="100%" mask="url(#tour-holes)" className="tour-veil" />
      </svg>
      {rects.map((r, n) => (
        <div key={n} className={`tour-ring ${n === 0 ? 'tour-ring-lead' : ''}`} style={{ left: r.x - PAD, top: r.y - PAD, width: r.w + PAD * 2, height: r.h + PAD * 2 }} />
      ))}
      <div
        ref={card}
        className="tour-card"
        style={{ left: pos.left, top: pos.top }}
        key={i}
        onPointerDown={() => {
          held.current = placed.current;
        }}
      >
        <div className="tour-head">
          <span className="tour-icon">
            <Icon name={step.icon} size={18} />
          </span>
          <span className="tour-count">{t('{i} de {n}', { i: i + 1, n: steps.length })}</span>
          <button type="button" className="tour-skip" onClick={finish}>
            {t('Saltar tutorial')}
          </button>
        </div>
        {step.title ? <h3 id="tour-title">{step.title}</h3> : null}
        <p>{step.text}</p>
        <div className="tour-foot">
          <span className="tour-dots" aria-hidden="true">
            {steps.map((s, n) => (
              <i key={s.id} className={n === i ? 'on' : n < i ? 'done' : ''} />
            ))}
          </span>
          {i > 0 ? (
            <button type="button" className="tour-btn" onClick={() => go(i - 1)}>
              {t('Anterior')}
            </button>
          ) : null}
          <button type="button" className="tour-btn primary" onClick={() => go(i + 1)} autoFocus>
            {last ? t('Empezar') : t('Siguiente')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
