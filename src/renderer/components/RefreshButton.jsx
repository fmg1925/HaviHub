// "Recargar" that shows it did something: the arrows turn while it loads (one
// whole turn at least, so a quick reload is still seen), a tick follows, and
// a short notice says what changed ("2 capturas nuevas", "Ya estaba al día").
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { t } from '../lib/i18n.js';

const MIN_SPIN_MS = 700;

// onRefresh: () => Promise<result>; describe(result) → the notice, or nothing
export default function RefreshButton({ onRefresh, describe, title, size = 20, className = '', label, variant = 'icon' }) {
  const app = useApp();
  const [state, setState] = useState('idle'); // idle | busy | done | failed
  const alive = useRef(true);
  const doneTimer = useRef(0);
  useEffect(
    () => () => {
      alive.current = false;
      clearTimeout(doneTimer.current);
    },
    [],
  );
  const run = async () => {
    if (state === 'busy') return;
    clearTimeout(doneTimer.current);
    setState('busy');
    const started = Date.now();
    let result;
    let error = null;
    try {
      result = await onRefresh();
    } catch (e) {
      error = e;
    }
    const wait = MIN_SPIN_MS - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (!alive.current) return;
    if (error) {
      setState('failed');
      app.showError(error);
    } else {
      setState('done');
      const msg = describe ? describe(result) : t('Actualizado');
      if (msg) app.toast(msg, { type: 'success', duration: 2600 });
    }
    doneTimer.current = setTimeout(() => alive.current && setState('idle'), 1400);
  };
  const tip = title || t('Recargar');
  const icon = state === 'done' ? 'check' : state === 'failed' ? 'alert' : 'refresh';
  const cls = `refresh-btn ${state} ${className}`;
  if (variant === 'text')
    return (
      <button className={`${cls} ${className.includes('mr-') ? '' : 'refresh-text'}`} onClick={run} aria-busy={state === 'busy' || undefined} disabled={state === 'busy'}>
        <span className="refresh-ico">
          <Icon name={icon} size={size} />
        </span>
        {label || tip}
      </button>
    );
  return (
    <button className={`icon-btn ${cls}`} data-tip={state === 'busy' ? t('Recargando…') : tip} aria-label={tip} aria-busy={state === 'busy' || undefined} onClick={run}>
      <span className="refresh-ico">
        <Icon name={icon} size={size} />
      </span>
    </button>
  );
}
