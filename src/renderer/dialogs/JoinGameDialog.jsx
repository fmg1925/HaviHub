// Joining a friend's game (a world opened to LAN nearby, or one that came
// through Discord's "Unirse"): which profile to play it with. The ones with
// the same Minecraft and loader first.
import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import InstanceImage, { LoaderIcon, loaderLabel } from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';

const loaderId = (i) => (i.loader && i.loader.id) || 'vanilla';
const LOADER_NAMES = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', 'legacy-fabric': 'Legacy Fabric' };

// to: { title, mc, loader, server: { host, port } } or { title, mc, loader, port, addresses }
export default function JoinGameDialog({ to, onResolve }) {
  const app = useApp();
  const usable = useMemo(() => app.instances.filter((i) => !i.broken), [app.instances]);
  const fits = useMemo(() => usable.filter((i) => (!to.mc || i.mcVersion === to.mc) && (!to.loader || loaderId(i) === to.loader)), [usable, to.mc, to.loader]);
  const others = usable.filter((i) => !fits.includes(i));
  const last = [...fits].sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))[0];
  const [pick, setPick] = useState(last ? last.id : '');
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try {
      let address = '';
      if (to.server) address = `${to.server.host}:${to.server.port}`;
      else {
        // the friend's world: on whichever of their networks answers from here
        const host = (await call('game.reachable', to.addresses, to.port).catch(() => '')) || to.addresses[0];
        address = `${host}:${to.port}`;
      }
      onResolve({ id: pick, server: address });
    } catch (e) {
      app.showError(e);
      setBusy(false);
    }
  };
  const row = (i, warn) => (
    <button key={i.id} className={`sid-row ${pick === i.id ? 'on' : ''}`} onClick={() => setPick(i.id)} role="radio" aria-checked={pick === i.id}>
      <span className="radio-dot" />
      <InstanceImage instance={i} size={40} />
      <span className="sid-text">
        <strong>{i.name}</strong>
        <span className="muted sid-meta">
          <LoaderIcon loader={i.loader} size={15} />
          {loaderLabel(i.loader)} {i.mcVersion}
          {warn ? <span className="sid-warn">{t('Otra versión')}</span> : null}
        </span>
      </span>
    </button>
  );
  const wanted = [to.loader && to.loader !== 'vanilla' ? LOADER_NAMES[to.loader] || to.loader : '', to.mc].filter(Boolean).join(' ');
  return (
    <Modal
      title={to.title || t('Unirse a la partida')}
      icon="users"
      onClose={() => onResolve(null)}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" icon="play" loading={busy} disabled={!pick} onClick={join}>
            {t('Jugar')}
          </Button>
        </>
      }
    >
      <p className="sid-note">
        {wanted ? t('La partida es de Minecraft {v}. Elige un perfil igual para entrar sin problemas.', { v: wanted }) : t('Elige el perfil con el que entras. Tiene que ser de la misma versión de Minecraft y con los mismos mods.')}
      </p>
      <div className="sid-list" role="radiogroup">
        {fits.map((i) => row(i, false))}
        {fits.length && others.length ? <div className="sid-sep">{t('Otros perfiles (puede que no sean compatibles)')}</div> : null}
        {others.map((i) => row(i, Boolean(to.mc)))}
      </div>
    </Modal>
  );
}
