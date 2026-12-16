// The network of a profile's game: the general one (Ajustes → Privacidad)
// or its own. Applies from the next game started. In Opciones del perfil →
// Al iniciar and in the profile's Seguridad tab.
import { useState } from 'react';
import { Select } from './ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call, platform } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { NET_LABEL, globalNetMode, profileNetMode } from '../lib/sandbox.js';

export default function NetworkSelect({ id, sb, className = '' }) {
  const app = useApp();
  const general = globalNetMode(sb);
  const own = profileNetMode(sb, id);
  const [busy, setBusy] = useState(false);
  const modes = ['all', ...(platform === 'linux' || platform === 'win32' || own === 'games' ? ['games'] : []), 'none'];
  const change = async (v) => {
    setBusy(true);
    try {
      await call('sandbox.setNetwork', id, v === 'general' ? null : v);
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Select
      className={className}
      value={own || 'general'}
      disabled={busy}
      onChange={change}
      options={[{ value: 'general', label: t('Como en Ajustes ({mode})', { mode: NET_LABEL[general]() }) }, ...modes.map((v) => ({ value: v, label: NET_LABEL[v]() }))]}
    />
  );
}
