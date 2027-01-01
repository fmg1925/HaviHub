// Skins: animated 3D preview (cape / elytra, day / night / no background,
// pause, classic / slim arms) + skin library shared with Prism Launcher.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as skinview3d from 'skinview3d';
import { isQuiet } from '../lib/quiet.js';
import { mcIdle, mcWalk, mcSprint } from '../lib/mc-animations.js';
import Icon from '../components/Icon.jsx';
import { Button, IconButton, Spinner, ExpandingSearch } from '../components/ui.jsx';
import { Popover, MenuItem, MenuSeparator, MenuHeader, useMenu, useContextMenu } from '../components/Menu.jsx';
import { useApp } from '../lib/store.jsx';
import { call, on } from '../lib/api.js';
import { toTrash } from '../lib/trash.js';
import { t } from '../lib/i18n.js';
import { shownName, shownSkinName } from '../lib/format.js';
import { defaultSkinUrl, defaultCapeUrl, detectSlim, readPicture, dataUrlToBytes } from '../lib/skin.js';
import { SkyScene, FESTIVE_SCENES } from '../lib/skyscene.js';
import { SkySound } from '../lib/skysound.js';
import { SeasonIcon } from '../components/Seasonal.jsx';
import { seasonYear } from '../../shared/seasons.js';
import { now } from '../lib/clock.js';
import AddAccountDialog from '../dialogs/AddAccountDialog.jsx';

// 2D front render of a skin texture (for the library cards)
const frontCache = new Map();
// "Renovar sesión": a new session without signing in (the account's own
// refresh token); only if Microsoft refuses it, the sign-in window
async function renewSession(app, account) {
  const r = (account && (await call('accounts.renew', account.id).catch(() => null))) || { ok: false };
  await app.refreshAccounts();
  // (with no internet nothing expired: signing in again would not load either)
  if (r.kind === 'network') app.toast(t('Microsoft no responde. Revisa tu internet y prueba de nuevo.'), { type: 'warning' });
  else if (r.ok) app.toast(t('Sesión renovada: {name}', { name: shownName(account, app.config) }), { type: 'success' });
  else app.openDialog(AddAccountDialog, account ? { relogin: account.name, expired: !account.needsLogin } : {});
}

function renderFront(src, slim) {
  const key = `${src}|${slim}`;
  if (frontCache.has(key)) return Promise.resolve(frontCache.get(key));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const legacy = img.height === 32;
      const aw = slim ? 3 : 4;
      const S = 10;
      const cv = document.createElement('canvas');
      cv.width = 16 * S;
      cv.height = 32 * S;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = false;
      const part = (sx, sy, w, h, dx, dy, flip = false) => {
        ctx.save();
        if (flip) {
          ctx.translate((dx + w) * S, dy * S);
          ctx.scale(-1, 1);
          ctx.drawImage(img, sx, sy, w, h, 0, 0, w * S, h * S);
        } else ctx.drawImage(img, sx, sy, w, h, dx * S, dy * S, w * S, h * S);
        ctx.restore();
      };
      const ax = 4 - aw;
      // base layer
      part(8, 8, 8, 8, 4, 0); // head
      part(20, 20, 8, 12, 4, 8); // body
      part(44, 20, aw, 12, ax, 8); // right arm (viewer's left)
      if (legacy) part(44, 20, aw, 12, 12, 8, true);
      else part(36, 52, aw, 12, 12, 8); // left arm
      part(4, 20, 4, 12, 4, 20); // right leg
      if (legacy) part(4, 20, 4, 12, 8, 20, true);
      else part(20, 52, 4, 12, 8, 20); // left leg
      // overlay layer
      part(40, 8, 8, 8, 4, 0);
      if (!legacy) {
        part(20, 36, 8, 12, 4, 8);
        part(44, 36, aw, 12, ax, 8);
        part(52, 52, aw, 12, 12, 8);
        part(4, 36, 4, 12, 4, 20);
        part(4, 52, 4, 12, 8, 20);
      }
      const url = cv.toDataURL('image/png');
      frontCache.set(key, url);
      resolve(url);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function SkinCard({ skin, selected, inUse, onSelect, onContext, label }) {
  const [front, setFront] = useState(null);
  useEffect(() => {
    let alive = true;
    renderFront(skin.url, skin.model === 'SLIM').then((f) => alive && setFront(f));
    return () => {
      alive = false;
    };
  }, [skin.url, skin.model]);
  return (
    <button className={`skin-card ${selected ? 'selected' : ''} ${inUse ? 'in-use' : ''}`} onClick={onSelect} onContextMenu={onContext} title={label || skin.name}>
      <div className="skin-card-img">
        {front ? <img src={front} alt="" /> : <Spinner size={18} />}
        {inUse ? <span className="skin-in-use">{t('En uso')}</span> : null}
      </div>
      <div className="skin-card-label">
        {selected ? <Icon name="check" size={16} /> : null}
        <span>{label || skin.name}</span>
      </div>
    </button>
  );
}

// Minecraft's default skins, from the game files on this computer (Havi Hub
// ships none of Mojang's pictures). Each comes with wide and slim arms.
const DEFAULT_SKINS = [
  ['steve', 'Steve', 'CLASSIC'],
  ['alex', 'Alex', 'SLIM'],
  ['ari', 'Ari', 'CLASSIC'],
  ['efe', 'Efe', 'CLASSIC'],
  ['kai', 'Kai', 'CLASSIC'],
  ['makena', 'Makena', 'CLASSIC'],
  ['noor', 'Noor', 'CLASSIC'],
  ['sunny', 'Sunny', 'CLASSIC'],
  ['zuri', 'Zuri', 'CLASSIC'],
];
const LEGACY_DEFAULTS = { steve: 'entity/steve', alex: 'entity/alex' }; // games before 1.19.3

async function loadDefaultSkins() {
  const read = async (names) => ((await call('mc.textures', names).catch(() => null)) || {}).textures || {};
  let tex = await read(DEFAULT_SKINS.flatMap(([id]) => [`entity/player/wide/${id}`, `entity/player/slim/${id}`]));
  // the old names only when they are needed: today's game doesn't have them, and
  // what it lacks is looked for in all of its .jar, and then in the latest one
  if (!Object.keys(tex).length) tex = await read(Object.values(LEGACY_DEFAULTS));
  return DEFAULT_SKINS.map(([id, name, model]) => {
    let wide = tex[`entity/player/wide/${id}`] || null;
    let slim = tex[`entity/player/slim/${id}`] || null;
    if (!wide && !slim && LEGACY_DEFAULTS[id]) (id === 'alex' ? (slim = tex[LEGACY_DEFAULTS[id]] || null) : (wide = tex[LEGACY_DEFAULTS[id]] || null));
    return { key: `default:${id}`, name, model, wide, slim, url: (model === 'SLIM' ? slim : wide) || wide || slim };
  }).filter((d) => d.url);
}

// the pixels of a picture, to tell whether two skins are the same
function pixelsOf(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = img.width;
      cv.height = img.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      resolve({ w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data });
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
async function sameSkin(a, b) {
  const [x, y] = await Promise.all([pixelsOf(a), pixelsOf(b)]);
  if (!x || !y || x.w !== y.w || x.h !== y.h) return false;
  for (let i = 0; i < x.data.length; i += 4) {
    // fully transparent pixels count as equal whatever colour they keep
    if (x.data[i + 3] === 0 && y.data[i + 3] === 0) continue;
    if (x.data[i] !== y.data[i] || x.data[i + 1] !== y.data[i + 1] || x.data[i + 2] !== y.data[i + 2] || x.data[i + 3] !== y.data[i + 3]) return false;
  }
  return true;
}

function CapePreview({ src }) {
  // the cape front is at (1,1) 10x16 on the 64x32 texture
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!src) return setUrl(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const scale = img.width / 64;
      const cv = document.createElement('canvas');
      cv.width = 20;
      cv.height = 32;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 1 * scale, 1 * scale, 10 * scale, 16 * scale, 0, 0, 20, 32);
      setUrl(cv.toDataURL());
    };
    img.src = src;
  }, [src]);
  return <span className="cape-thumb">{url ? <img src={url} alt="" /> : null}</span>;
}

// The edge between the skin viewer and "Mis skins": dragged (or with the
// arrow keys) the viewer gets wider and the list makes room; a double click
// puts it back as it was.
const VIEWER_MIN = 380;
const LIBRARY_MIN = 340;
function ViewerResizer({ pageRef, panelRef, width, onDrag, onCommit }) {
  const maxWidth = () => Math.max(VIEWER_MIN, (pageRef.current ? pageRef.current.clientWidth : 1200) - 22 - LIBRARY_MIN);
  const clamp = (w) => Math.round(Math.min(maxWidth(), Math.max(VIEWER_MIN, w)));
  const start = (e) => {
    if (e.button !== 0 || !panelRef.current) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const from = panelRef.current.offsetWidth;
    const x0 = e.clientX;
    let w = from;
    const move = (ev) => {
      w = clamp(from + ev.clientX - x0);
      onDrag(w);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      document.body.classList.remove('col-resizing');
      onCommit(w);
    };
    document.body.classList.add('col-resizing');
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };
  const key = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const now = width || (panelRef.current ? panelRef.current.offsetWidth : VIEWER_MIN);
    onCommit(clamp(now + (e.key === 'ArrowRight' ? 40 : -40)));
  };
  return (
    <div
      className="skin-resizer"
      role="separator"
      aria-orientation="vertical"
      // (a separator that takes the keyboard says where it is)
      aria-valuemin={VIEWER_MIN}
      aria-valuenow={width || VIEWER_MIN}
      aria-valuetext={width ? `${width} px` : t('Automático')}
      aria-label={t('Ancho de la vista de la skin')}
      data-tip={t('Arrastra para cambiar el ancho')}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => onCommit(0)}
      onKeyDown={key}
    >
      <span />
    </div>
  );
}

// The 3D view outlives the page for a few minutes: coming back to Skins shows
// it at once and leaving does not wait for the graphics card to let go of it.
// Not back in time: its graphics memory is given back.
const KEEP_VIEWER_MS = 3 * 60 * 1000;
let keptViewer = null;

function makeViewer() {
  const canvas = document.createElement('canvas');
  const viewer = new skinview3d.SkinViewer({ canvas, width: 400, height: 600, zoom: 0.66, fov: 50, renderPaused: true });
  viewer.controls.enablePan = false;
  viewer.playerWrapper.rotation.y = 0.45;
  return { canvas, viewer, sky: new SkyScene(viewer) };
}

function destroyViewer(k) {
  k.sky.dispose();
  k.viewer.dispose();
  // the graphics memory of the 3D view goes back now, not whenever the page gets tidied up
  k.viewer.renderer.forceContextLoss();
}

function keepViewer(k) {
  if (keptViewer) destroyViewer(keptViewer);
  keptViewer = k;
  k.timer = setTimeout(() => {
    if (keptViewer === k) keptViewer = null;
    destroyViewer(k);
  }, KEEP_VIEWER_MS);
}

const hasKeptViewer = () => Boolean(keptViewer);

function takeKeptViewer() {
  const k = keptViewer;
  if (!k) return null;
  clearTimeout(k.timer);
  keptViewer = null;
  return k;
}

export default function Skins() {
  const app = useApp();
  const { activeAccount } = app;
  const cfg = (app.config && app.config.skins) || {};
  const wrapRef = useRef(null);
  const pageRef = useRef(null);
  const panelRef = useRef(null);
  // the viewer's width: dragged at its edge, kept for next time (0: the usual)
  const savedWidth = Number(app.config && app.config.skinViewerWidth) || 0;
  const [dragWidth, setDragWidth] = useState(null);
  const viewerWidth = dragWidth === null ? savedWidth : dragWidth;
  const viewerRef = useRef(null);
  const skyRef = useRef(null);
  const soundRef = useRef(null);
  const [viewerGen, setViewerGen] = useState(0); // a 3D view was put in place
  const [skins, setSkins] = useState(null);
  const [defaults, setDefaults] = useState(null); // (null: still looking for them, or being downloaded)
  const [noDefaults, setNoDefaults] = useState(false); // their download failed
  const [defaultsTry, setDefaultsTry] = useState(0); // looked for again ("Reintentar")
  // the skin the account wears (a library skin's name or "default:<id>") and the one being looked at
  const [inUse, setInUse] = useState(null);
  const [selected, setSelected] = useState(null);
  const picked = useRef(false); // the user chose one: what the account wears no longer takes over
  const [model, setModel] = useState('CLASSIC');
  const [capeId, setCapeId] = useState('');
  const [elytra, setElytra] = useState(false);
  // In its season the viewer shows that season's scene (Christmas, Halloween,
  // New Year) unless another one was chosen during it; the choice lasts the season.
  const festive = FESTIVE_SCENES.includes(app.season) ? app.season : null;
  const festiveKey = festive ? `${festive}-${seasonYear(now(), festive)}` : null;
  const sceneFor = () => {
    if (festive) return cfg.festive && cfg.festive.key === festiveKey && cfg.festive.mode ? cfg.festive.mode : festive;
    return FESTIVE_SCENES.includes(cfg.background) ? 'night' : cfg.background || 'night';
  };
  const [bg, setBg] = useState(sceneFor);
  useEffect(() => setBg(sceneFor()), [festiveKey]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the season changes
  const pickBg = (mode) => {
    bgMenu.close();
    setBg(mode);
    if (festive) app.updateConfig({ skins: { festive: { key: festiveKey, mode } } }).catch(() => {});
  };
  // the Christmas snow over the 3D view: it falls over it unless chosen otherwise (only while it snows)
  const snowing = app.season === 'christmas' && !(app.config && app.config.reduceMotion);
  const snowShield = Boolean(cfg.snowShield);
  // the scene's sounds, the game's own: off unless turned on
  const sound = Boolean(cfg.sound);
  const [paused, setPaused] = useState(Boolean(cfg.paused));
  const [anim, setAnim] = useState(cfg.animation || 'walk');
  const [capeTextures, setCapeTextures] = useState({});
  const [applying, setApplying] = useState(false);
  const [typed, setSearch] = useState('');
  const search = typed.trim(); // (a space at the end is not part of a name)
  const [webglError, setWebglError] = useState('');
  const [fallbackFront, setFallbackFront] = useState(null);
  const capeMenu = useMenu();
  const bgMenu = useMenu();
  const animMenu = useMenu();
  const cardMenu = useContextMenu();
  const fileRef = useRef(null);

  const loadSkins = useCallback(
    () =>
      call('skins.list')
        .then(setSkins)
        .catch(() => setSkins([])),
    [],
  );
  useEffect(() => void loadSkins(), [loadSkins, app.skinsVersion]);
  // The game's own skins. With no game on this computer yet, Havi Hub is
  // downloading its files (mcassets.js): they come when that ends
  useEffect(() => {
    let alive = true;
    const look = async () => {
      const d = await loadDefaultSkins();
      const st = d.length ? null : await call('mc.status').catch(() => null);
      if (!alive || (st && st.active)) return;
      setDefaults(d);
      setNoDefaults(Boolean(st && st.error && !st.ready));
    };
    look();
    const offs = [on('mc:assets', look), on('mc:fetch', (s) => s && !s.active && s.error && look())];
    return () => {
      alive = false;
      offs.forEach((off) => off());
    };
  }, [defaultsTry]);
  const retryDefaults = async () => {
    setDefaults(null);
    setNoDefaults(false);
    await call('mc.fetch').catch(() => {});
    setDefaultsTry((n) => n + 1);
  };
  const choose = (key) => {
    picked.current = true;
    setSelected(key);
  };

  // account state -> what is shown at first
  useEffect(() => {
    if (!activeAccount) return;
    setCapeId(activeAccount.currentCape || '');
    setModel(activeAccount.skin.variant === 'SLIM' ? 'SLIM' : 'CLASSIC');
    picked.current = false;
  }, [activeAccount && activeAccount.id, activeAccount && activeAccount.skin.url]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another account or skin

  // Which skin of the list the account wears. One of the game's own, or one
  // put on somewhere else (not in the list yet: then it is saved into it, so
  // every skin is kept in the one list).
  useEffect(() => {
    if (!activeAccount || !activeAccount.skin.data || skins === null) {
      if (!activeAccount) setInUse(null);
      return undefined;
    }
    let alive = true;
    (async () => {
      let key = await call('skins.current', activeAccount.id).catch(() => null);
      if (!key && defaults === null) return; // (it may be one of the game's: once they are here)
      if (!key) {
        for (const d of defaults) {
          if ((d.wide && (await sameSkin(activeAccount.skin.data, d.wide))) || (d.slim && (await sameSkin(activeAccount.skin.data, d.slim)))) {
            key = d.key;
            break;
          }
        }
      }
      if (!key) key = await call('skins.current', activeAccount.id, { keep: true }).catch(() => null);
      if (!alive) return;
      setInUse(key);
      if (!picked.current) setSelected(key);
    })();
    return () => {
      alive = false;
    };
  }, [activeAccount && activeAccount.id, activeAccount && activeAccount.skin.url, skins === null, defaults === null]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another account or skin, once the lists are there

  // cape textures (from accounts.json data, or fetched through the main process)
  useEffect(() => {
    if (!activeAccount) return;
    let alive = true;
    (async () => {
      const out = {};
      for (const c of activeAccount.capes) {
        if (c.data) out[c.id] = c.data;
        else if (c.url) {
          try {
            out[c.id] = await call('app.fetchImage', c.url.replace('http://', 'https://'));
          } catch {
            /* offline */
          }
        }
      }
      if (alive) setCapeTextures(out);
    })();
    return () => {
      alive = false;
    };
  }, [activeAccount && activeAccount.id]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another account

  const shownKey = selected || inUse;
  const currentSkin = useMemo(() => {
    if (shownKey && shownKey.startsWith('default:')) {
      const d = (defaults || []).find((x) => x.key === shownKey);
      // a default skin is drawn with the arms chosen: each has a picture for both
      if (d) return { name: d.name, url: (model === 'SLIM' ? d.slim : d.wide) || d.url, model, isDefault: true };
    }
    const own = shownKey && (skins || []).find((x) => x.name === shownKey);
    if (own) return { ...own, shown: shownSkinName(own.name, app.accounts, app.config) };
    if (activeAccount && activeAccount.skin.data) return { name: shownName(activeAccount, app.config), url: activeAccount.skin.data, model: activeAccount.skin.variant, isAccount: true };
    const steve = (defaults || [])[0];
    if (steve) return { name: steve.name, url: steve.url, model: steve.model, isDefault: true };
    return { name: t('Skin por defecto'), url: defaultSkinUrl(), model: 'CLASSIC' };
  }, [shownKey, skins, defaults, model, activeAccount, app.accounts, app.config]);

  // A new 3D view waits for the list and its pictures (or a few seconds): the
  // graphics card prepares it with the page held, and the first time that can
  // take long
  const [viewerDue, setViewerDue] = useState(hasKeptViewer);
  useEffect(() => {
    if (viewerDue) return undefined;
    let alive = true;
    const due = () => alive && setViewerDue(true);
    const timer = setTimeout(due, 4000);
    if (skins !== null && defaults !== null) Promise.all([...skins, ...defaults].map((s) => renderFront(s.url, s.model === 'SLIM'))).then(due, due);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [viewerDue, skins, defaults]);

  // The 3D view: one kept from the last visit is shown at once; a new one is
  // made right after this page is on screen, so the page never waits for it
  // (WebGL can be unavailable on very old drivers)
  useEffect(() => {
    if (!viewerDue) return undefined;
    let live = null;
    let detach = null;
    let cancelled = false;
    let raf = 0;
    let timer = 0;
    const start = () => {
      if (cancelled) return;
      live = takeKeptViewer();
      if (!live) {
        try {
          live = makeViewer();
        } catch (e) {
          setWebglError(String((e && e.message) || e));
          return;
        }
      }
      detach = attachViewer(live);
      setViewerGen((g) => g + 1);
    };
    const attachViewer = (k) => {
      const { viewer, canvas, sky } = k;
      wrapRef.current.insertBefore(canvas, wrapRef.current.firstChild);
      viewerRef.current = viewer;
      skyRef.current = sky;
      soundRef.current = new SkySound();
      sky.onSound = (kind, o) => soundRef.current && soundRef.current.play(kind, o);
      sky.wake();
      // as a new one would be: facing the same way, the camera where it starts
      viewer.resetCameraPose();
      viewer.playerWrapper.rotation.y = 0.45;
      // no drawing while nobody is looking (window hidden, Havi Hub not the window
      // in use, or the 3D view scrolled out of sight)
      let inView = true;
      const onQuiet = () => {
        viewer.renderPaused = isQuiet() || !inView;
      };
      const io = new IntersectionObserver((entries) => {
        inView = entries.some((e) => e.isIntersecting);
        onQuiet();
      });
      io.observe(canvas);
      window.addEventListener('havihub:quiet', onQuiet);
      document.addEventListener('visibilitychange', onQuiet);
      onQuiet();
      // A new size empties the canvas until the next picture: drawn at once,
      // before the window shows it, so dragging the edge does not flicker
      let size = '';
      const ro = new ResizeObserver(() => {
        const el = wrapRef.current;
        if (!el || !el.clientWidth || !el.clientHeight) return;
        const now = `${el.clientWidth}x${el.clientHeight}`;
        if (now === size) return;
        size = now;
        viewer.setSize(el.clientWidth, el.clientHeight);
        viewer.render();
      });
      ro.observe(wrapRef.current);
      let typed = '';
      const onKey = (e) => {
        const el = e.target;
        if (e.ctrlKey || e.metaKey || e.altKey || !/^[a-z]$/i.test(e.key) || (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) return;
        typed = (typed + e.key.toLowerCase()).slice(-9);
        let h = 2166136261;
        for (const c of typed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
        if (h === 3242111069 && skyRef.current) skyRef.current.summon();
      };
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('keydown', onKey);
        ro.disconnect();
        io.disconnect();
        window.removeEventListener('havihub:quiet', onQuiet);
        document.removeEventListener('visibilitychange', onQuiet);
        // leaving the page: not one sound more
        sky.onSound = null;
        soundRef.current.dispose();
        soundRef.current = null;
        viewer.renderPaused = true;
        sky.sleep();
        canvas.remove();
      };
    };
    if (hasKeptViewer()) start();
    else raf = requestAnimationFrame(() => (timer = setTimeout(start, 0)));
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (detach) detach();
      viewerRef.current = null;
      skyRef.current = null;
      if (live) keepViewer(live);
    };
  }, [viewerDue]);

  // skin + model
  useEffect(() => {
    const v = viewerRef.current;
    if (!currentSkin) return;
    if (!v) {
      if (webglError) renderFront(currentSkin.url, model === 'SLIM').then(setFallbackFront);
      return;
    }
    v.loadSkin(currentSkin.url, { model: model === 'SLIM' ? 'slim' : 'default' });
  }, [currentSkin && currentSkin.url, model, webglError, viewerGen]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another picture

  // when choosing a skin: the arms and cape it was saved with (the ones worn, for the skin in use)
  useEffect(() => {
    if (!selected) return;
    if (selected === inUse && activeAccount) {
      setModel(activeAccount.skin.variant === 'SLIM' ? 'SLIM' : 'CLASSIC');
      setCapeId(activeAccount.currentCape || '');
      return;
    }
    if (selected.startsWith('default:')) {
      const d = (defaults || []).find((x) => x.key === selected);
      if (d) setModel(d.model);
      return;
    }
    const own = (skins || []).find((x) => x.name === selected);
    if (!own) return;
    setModel(own.model === 'SLIM' ? 'SLIM' : 'CLASSIC');
    if (own.capeId !== undefined && own.capeId !== null && activeAccount && activeAccount.capes.some((c) => c.id === own.capeId)) setCapeId(own.capeId);
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps -- only when a skin is chosen: the arms and cape chosen afterwards stay

  // cape / elytra
  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    const tex = capeId ? capeTextures[capeId] : null;
    if (tex) v.loadCape(tex, { backEquipment: elytra ? 'elytra' : 'cape' });
    else if (elytra) v.loadCape(defaultCapeUrl(), { backEquipment: 'elytra' });
    else v.loadCape(null);
  }, [capeId, elytra, capeTextures, viewerGen]);

  // background
  const themePreset = app.config && app.config.themePreset;
  const palette = app.config && JSON.stringify(app.config.palette);
  useEffect(() => {
    const surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#101010';
    if (skyRef.current) skyRef.current.setMode(bg, surface);
    if (soundRef.current) soundRef.current.setMode(bg);
  }, [bg, themePreset, palette, viewerGen]);

  // animation
  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    // idle, walking and sprinting move as in the game; the rest come with the viewer
    const A = { walk: mcWalk, run: mcSprint, idle: mcIdle, fly: () => new skinview3d.FlyingAnimation(), wave: () => new skinview3d.WaveAnimation(), crouch: () => new skinview3d.CrouchAnimation() }[anim] || mcWalk;
    const a = A();
    a.paused = paused;
    if (skyRef.current) skyRef.current.setMotion(anim);
    v.animation = a;
  }, [anim, viewerGen]); // eslint-disable-line react-hooks/exhaustive-deps -- pausing must not start the animation again

  useEffect(() => {
    if (soundRef.current) soundRef.current.setEnabled(sound);
  }, [sound, viewerGen]);

  useEffect(() => {
    const v = viewerRef.current;
    if (v && v.animation) v.animation.paused = paused;
    if (skyRef.current) skyRef.current.paused = paused;
  }, [paused, viewerGen]);

  // remember viewer preferences
  useEffect(() => {
    if (!app.config) return;
    const s = app.config.skins || {};
    // a festive scene is not kept as the usual one: after its season, the usual one is back
    const background = FESTIVE_SCENES.includes(bg) ? s.background : bg;
    if (s.background !== background || s.paused !== paused || s.animation !== anim) app.updateConfig({ skins: { background, paused, animation: anim } }).catch(() => {});
  }, [bg, paused, anim]); // eslint-disable-line react-hooks/exhaustive-deps -- app changes with everything: only these are kept

  const original = useMemo(() => {
    if (!activeAccount) return null;
    return { model: activeAccount.skin.variant === 'SLIM' ? 'SLIM' : 'CLASSIC', capeId: activeAccount.currentCape || '' };
  }, [activeAccount]);
  const dirty = Boolean(original) && ((selected && selected !== inUse) || model !== original.model || capeId !== original.capeId);

  const reset = () => {
    picked.current = false;
    setSelected(inUse);
    if (original) {
      setModel(original.model);
      setCapeId(original.capeId);
    }
    setElytra(false);
    if (viewerRef.current) viewerRef.current.resetCameraPose();
  };

  const apply = async () => {
    if (!activeAccount) return;
    setApplying(true);
    try {
      if ((!selected || selected === inUse) && original && model === original.model) {
        await call('accounts.setCape', activeAccount.id, capeId || null);
      } else {
        const opts = { model: model === 'SLIM' ? 'slim' : 'classic', capeId };
        if (currentSkin.isDefault || currentSkin.isAccount) opts.png = dataUrlToBytes(currentSkin.url);
        else opts.name = currentSkin.name;
        await call('skins.apply', activeAccount.id, opts);
      }
      picked.current = false;
      await app.refreshAccounts();
      app.toast(t('¡Skin aplicada! La verás la próxima vez que juegues.'), { type: 'success' });
    } catch (e) {
      if (e.code === 'TOKEN_EXPIRED') {
        app.toast(e.message, { type: 'warning', duration: 9000, action: { label: t('Renovar sesión'), onClick: () => renewSession(app, activeAccount) } });
      } else app.showError(e);
    } finally {
      setApplying(false);
    }
  };

  const upload = async (file) => {
    if (!file) return;
    try {
      const { url } = await readPicture(file);
      const slim = await detectSlim(url);
      const name = await call('skins.add', dataUrlToBytes(url), { name: file.name.replace(/\.png$/i, ''), model: slim ? 'SLIM' : 'CLASSIC' });
      await loadSkins(); // (its arms come with the list)
      choose(name);
    } catch (e) {
      app.showError(e);
    }
  };

  const importPlayer = async () => {
    const name = await app.prompt({ title: t('Copiar skin de un jugador'), label: t('Nombre de usuario de Minecraft'), maxLength: 16, placeholder: 'Notch', confirmLabel: t('Copiar skin') });
    if (!name) return;
    try {
      const n = await call('skins.importPlayer', name);
      await loadSkins();
      choose(n);
    } catch (e) {
      app.showError(e);
    }
  };

  const capes = activeAccount ? activeAccount.capes : [];
  const matches = (name) => !search || name.toLowerCase().includes(search.toLowerCase());
  const visibleSkins = (skins || []).filter((s) => matches(s.name));
  const visibleDefaults = (defaults || []).filter((d) => matches(d.name));
  const ANIMS = [
    ['walk', t('Caminar')],
    ['run', t('Correr')],
    ['idle', t('Quieto')],
    ['wave', t('Saludar')],
    ['crouch', t('Agacharse')],
    ['fly', t('Volar')],
  ];

  return (
    <div className="page skins-page" ref={pageRef} style={viewerWidth ? { '--skin-viewer-w': `${viewerWidth}px` } : undefined}>
      <div className="skin-viewer-panel" ref={panelRef}>
        <div className="skin-hint">
          <Icon name="drag" size={16} /> {t('Arrastra para rotar')}
          <span className="hint-sep" />
          <Icon name="sort" size={16} /> {t('Rueda para hacer zoom')}
        </div>
        <div className="skin-canvas-wrap" ref={wrapRef} data-snow-shield={snowing && snowShield ? '' : undefined}>
          {webglError ? (
            <div className="skin-fallback">
              {fallbackFront ? <img src={fallbackFront} alt="" /> : null}
              <p className="muted small">{t('Tu tarjeta gráfica no pudo mostrar la vista animada (WebGL). Actualizar sus drivers suele arreglarlo.')}</p>
            </div>
          ) : !viewerGen ? (
            <div className="skin-loading">
              <Spinner size={32} />
            </div>
          ) : null}
        </div>
        <div className="skin-toolbar-row">
          <div className="skin-toolbar">
            <button ref={capeMenu.anchor} className={`skin-tool wide ${capeMenu.open ? 'active' : ''}`} onClick={capeMenu.toggle} title={t('Capas')} disabled={!activeAccount}>
              <Icon name="cape" size={20} />
              <span>{t('Capas')}</span>
            </button>
            <button className={`skin-tool ${elytra ? 'active' : ''}`} onClick={() => setElytra((e) => !e)} title={elytra ? t('Mostrar capa') : t('Mostrar con élitros')}>
              <Icon name="wings" size={20} />
            </button>
            <button ref={bgMenu.anchor} className={`skin-tool ${bgMenu.open ? 'active' : ''}`} onClick={bgMenu.toggle} title={t('Fondo')}>
              {FESTIVE_SCENES.includes(bg) ? <SeasonIcon season={bg} size={20} /> : <Icon name={bg === 'day' ? 'sun' : bg === 'night' ? 'sparkle' : 'noBg'} size={20} />}
            </button>
            {snowing ? (
              <button className={`skin-tool ${snowShield ? '' : 'active'}`} onClick={() => app.updateConfig({ skins: { snowShield: !snowShield } }).catch(() => {})} title={snowShield ? t('La nieve no cae sobre la vista — hacer que caiga') : t('La nieve cae sobre la vista — quitarla de aquí')} aria-pressed={!snowShield}>
                <Icon name="snowflake" size={20} />
              </button>
            ) : null}
            {bg !== 'none' ? (
              <button className={`skin-tool ${sound ? 'active' : ''}`} onClick={() => app.updateConfig({ skins: { sound: !sound } }).catch(() => {})} title={sound ? t('Sonidos del fondo: activados — silenciar') : t('Sonidos del fondo: desactivados — activar')} aria-pressed={sound}>
                <Icon name={sound ? 'volume' : 'volume-off'} size={20} />
              </button>
            ) : null}
            <button className={`skin-tool ${paused ? 'active' : ''}`} onClick={() => setPaused((p) => !p)} title={paused ? t('Reanudar animación') : t('Pausar animación')}>
              <Icon name={paused ? 'play' : 'pause'} size={paused ? 18 : 20} />
            </button>
            <button className={`skin-tool ${model === 'SLIM' ? 'active' : ''}`} onClick={() => setModel((m) => (m === 'SLIM' ? 'CLASSIC' : 'SLIM'))} title={model === 'SLIM' ? t('Brazos delgados (Slim) — cambiar a clásicos') : t('Brazos clásicos — cambiar a delgados (Slim)')}>
              <Icon name="arms" size={20} />
            </button>
            <button ref={animMenu.anchor} className={`skin-tool ${animMenu.open ? 'active' : ''}`} onClick={animMenu.toggle} title={t('Animación')}>
              <Icon name="user" size={20} />
            </button>
            <span className="skin-model-label">{model === 'SLIM' ? 'Slim' : t('Clásico')}</span>
          </div>
        </div>
        <div className="skin-bottom">
          <span className="skin-current-name" title={currentSkin ? currentSkin.shown || currentSkin.name : ''}>
            {currentSkin ? currentSkin.shown || currentSkin.name : ''}
          </span>
          <IconButton icon="refresh" title={t('Restablecer')} onClick={reset} />
          <Button variant="primary" disabled={!dirty || !activeAccount} loading={applying} onClick={apply}>
            {t('Aplicar')}
          </Button>
        </div>
        <Popover anchor={capeMenu.anchor} open={capeMenu.open} onClose={capeMenu.close} className="menu cape-menu" maxHeight={380}>
          <MenuItem icon="minus" label={t('Sin capa')} checked={!capeId} onClick={() => (capeMenu.close(), setCapeId(''))} />
          {capes.map((c) => (
            <MenuItem key={c.id} icon={null} label={<span className="cape-row"><CapePreview src={capeTextures[c.id]} />{c.alias}</span>} checked={capeId === c.id} onClick={() => (capeMenu.close(), setCapeId(c.id))} />
          ))}
          {!capes.length ? <div className="menu-header">{t('Esta cuenta no tiene capas')}</div> : null}
        </Popover>
        <Popover anchor={bgMenu.anchor} open={bgMenu.open} onClose={bgMenu.close} className="menu">
          {festive ? (
            <MenuItem icon={<SeasonIcon season={festive} size={20} />} label={{ christmas: t('Navidad'), halloween: t('Halloween'), newyear: t('Año Nuevo') }[festive]} checked={bg === festive} onClick={() => pickBg(festive)} />
          ) : null}
          <MenuItem icon="noBg" label={t('Sin fondo')} checked={bg === 'none'} onClick={() => pickBg('none')} />
          <MenuItem icon="sun" label={t('Cielo de día')} checked={bg === 'day'} onClick={() => pickBg('day')} />
          <MenuItem icon="sparkle" label={t('Cielo de noche')} checked={bg === 'night'} onClick={() => pickBg('night')} />
        </Popover>
        <Popover anchor={animMenu.anchor} open={animMenu.open} onClose={animMenu.close} className="menu">
          <MenuHeader>{t('Animación')}</MenuHeader>
          {ANIMS.map(([id, label]) => (
            <MenuItem key={id} label={label} checked={anim === id} onClick={() => (animMenu.close(), setAnim(id))} />
          ))}
        </Popover>
      </div>

      <ViewerResizer pageRef={pageRef} panelRef={panelRef} width={viewerWidth} onDrag={setDragWidth} onCommit={(w) => (setDragWidth(null), app.updateConfig({ skinViewerWidth: w }).catch(() => {}))} />
      <div className="skin-library">
        <div className="skin-lib-head">
          <h2>{t('Mis skins')}</h2>
          <span className="spacer" />
          <ExpandingSearch value={typed} onChange={setSearch} placeholder={t('Buscar skins…')} size={22} />
        </div>
        {!activeAccount ? (
          <div className="banner warn">
            <Icon name="user" size={20} />
            <span>{t('Puedes ver y guardar skins, pero para usarlas inicia sesión con Microsoft.')}</span>
            <Button size="sm" variant="secondary" onClick={() => app.openDialog(AddAccountDialog, {})}>
              {t('Iniciar sesión')}
            </Button>
          </div>
        ) : activeAccount && !activeAccount.tokenValid ? (
          <div className="banner info">
            <Icon name="info" size={20} />
            <span>{t('La sesión de {name} expiró. Juega una partida o renuévala para cambiar tu skin.', { name: shownName(activeAccount, app.config) })}</span>
            <Button size="sm" variant="secondary" onClick={() => renewSession(app, activeAccount)}>
              {t('Renovar sesión')}
            </Button>
          </div>
        ) : null}
        <div className="skin-grid">
          <button className="skin-card upload" onClick={() => fileRef.current.click()}>
            <span className="upload-circle">
              <Icon name="upload" size={26} />
            </span>
            <span>{t('Subir skin')}</span>
          </button>
          <input ref={fileRef} type="file" accept="image/png" className="hidden-input" onChange={(e) => (upload(e.target.files[0]), (e.target.value = ''))} />
          <button className="skin-card upload" onClick={importPlayer}>
            <span className="upload-circle">
              <Icon name="users" size={26} />
            </span>
            <span>{t('Copiar de un jugador')}</span>
          </button>
          {skins === null ? <Spinner /> : null}
          {visibleSkins.map((s) => (
            <SkinCard key={s.name} skin={s} label={shownSkinName(s.name, app.accounts, app.config)} selected={shownKey === s.name} inUse={inUse === s.name} onSelect={() => choose(s.name)} onContext={(e) => cardMenu.show(e, s)} />
          ))}
          {visibleDefaults.length || defaults === null || noDefaults ? <h3 className="skin-grid-head">{t('Skins por defecto')}</h3> : null}
          {defaults === null ? (
            <div className="skin-grid-note">
              <Spinner size={20} />
              <span>{t('Cargando las skins de Minecraft…')}</span>
            </div>
          ) : noDefaults ? (
            <div className="skin-grid-note">
              <span>{t('No se pudo descargar Minecraft. Revisa tu internet.')}</span>
              <Button size="sm" variant="secondary" icon="refresh" onClick={retryDefaults}>
                {t('Reintentar')}
              </Button>
            </div>
          ) : null}
          {visibleDefaults.map((d) => (
            <SkinCard key={d.key} skin={d} selected={shownKey === d.key} inUse={inUse === d.key} onSelect={() => choose(d.key)} />
          ))}
        </div>
      </div>
      {cardMenu.data ? (
        <Popover point={cardMenu.point} open={cardMenu.open} onClose={cardMenu.close} className="menu">
          <MenuItem
            icon="edit"
            label={t('Renombrar')}
            onClick={async () => {
              const s = cardMenu.data;
              cardMenu.close();
              const n = await app.prompt({ title: t('Renombrar skin'), value: s.name, maxLength: 48, confirmLabel: t('Renombrar') });
              if (n && n !== s.name) {
                await call('skins.update', s.name, { newName: n }).catch(app.showError);
                loadSkins();
                if (selected === s.name) setSelected(n);
                if (inUse === s.name) setInUse(n);
              }
            }}
          />
          <MenuItem
            icon="arms"
            label={cardMenu.data.model === 'SLIM' ? t('Usar brazos clásicos') : t('Usar brazos delgados (Slim)')}
            onClick={async () => {
              const s = cardMenu.data;
              cardMenu.close();
              const arms = s.model === 'SLIM' ? 'CLASSIC' : 'SLIM';
              await call('skins.update', s.name, { model: arms }).then(() => selected === s.name && setModel(arms), app.showError);
              loadSkins();
            }}
          />
          <MenuItem icon="folder" label={t('Mostrar en la carpeta')} onClick={() => (cardMenu.close(), call('app.showItem', cardMenu.data.file))} />
          {cardMenu.data.name !== inUse ? <MenuSeparator /> : null}
          {cardMenu.data.name !== inUse ? (
          <MenuItem
            icon="trash"
            danger
            label={t('Eliminar')}
            onClick={async () => {
              const s = cardMenu.data;
              cardMenu.close();
              const ok = await app.confirm({ title: t('Eliminar skin'), message: t('Se moverá a la papelera: {name}', { name: shownSkinName(s.name, app.accounts, app.config) }), confirmLabel: t('Eliminar'), danger: true });
              if (ok) {
                const gone = await toTrash(app, (opts) => call('skins.remove', s.name, opts)).catch(app.showError);
                if (gone && selected === s.name) setSelected(null);
                loadSkins();
              }
            }}
          />
          ) : null}
        </Popover>
      ) : null}
    </div>
  );
}
