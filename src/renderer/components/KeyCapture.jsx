// One key binding: click, then press a key or a mouse button (Esc = none),
// like Minecraft's Controls screen. Used in Ajustes → Minecraft and in each
// profile's Opciones del juego.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Icon from './Icon.jsx';
import { t } from '../lib/i18n.js';
import { keyFromEvent, keyFromMouse, keyLabel, keyLayout, loadKeyLayout, onKeyLayout, UNBOUND } from '../lib/keys.js';
import { beginCapture, endCapture } from '../lib/inputCapture.js';

export default function KeyCapture({ value, def, conflict, onChange }) {
  const [listening, setListening] = useState(false);
  const ref = useRef(null);
  const effective = value || def;
  useSyncExternalStore(onKeyLayout, keyLayout); // its label follows the keyboard layout
  useEffect(() => {
    if (!listening) return undefined;
    beginCapture();
    loadKeyLayout();
    const stop = () => setListening(false);
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') onChange(UNBOUND);
      else {
        const k = keyFromEvent(e);
        if (!k) return;
        onChange(k);
      }
      stop();
    };
    const onMouse = (e) => {
      if (!ref.current || !ref.current.contains(e.target)) return stop();
      e.preventDefault();
      e.stopPropagation();
      onChange(keyFromMouse(e.button));
      stop();
    };
    // the release of the button that was just assigned (back/forward
    // buttons included) must not reach the page navigation
    const swallow = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const noMenu = (e) => e.preventDefault();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    window.addEventListener('mouseup', swallow, true);
    window.addEventListener('auxclick', swallow, true);
    window.addEventListener('contextmenu', noMenu, true);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
      window.removeEventListener('contextmenu', noMenu, true);
      window.removeEventListener('blur', stop);
      endCapture();
      // keep swallowing until that button comes back up
      setTimeout(() => {
        window.removeEventListener('mouseup', swallow, true);
        window.removeEventListener('auxclick', swallow, true);
      }, 450);
    };
  }, [listening, onChange]);
  return (
    <button
      ref={ref}
      type="button"
      className={`keycap-btn ${listening ? 'listening' : ''} ${conflict ? 'conflict' : ''} ${value ? 'custom' : ''}`}
      onClick={() => setListening(true)}
      data-tip={conflict && !listening ? t('Esta tecla también la usa: {list}', { list: conflict }) : undefined}
    >
      {listening ? `> ${t('Presiona una tecla o un botón del mouse…')} <` : effective ? keyLabel(effective) : t('Predeterminada')}
      {conflict && !listening ? <Icon name="alert" size={18} className="keycap-warn" /> : null}
    </button>
  );
}

