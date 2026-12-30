// Joining a friend's game (a world opened to LAN nearby, or one that came
// through Discord's "Unirse"): which profile to play it with. The ones with
// the same Minecraft and loader first; with none like it, a new one.
import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import InstanceImage, { LoaderIcon, loaderLabel } from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { profileLike } from '../lib/actions.js';
import { t } from '../lib/i18n.js';

const loaderId = (i) => (i.loader && i.loader.id) || 'vanilla';
const LOADER_NAMES = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', 'legacy-fabric': 'Legacy Fabric' };

// to: { title, mc, loader, server: { host, port } } or { title, mc, loader, port, addresses }
export default function JoinGameDialog({ to, onResolve }) {
  const app = useApp();
  const usable = useMemo(() => app.instances.filter((i) => !i.broken), [app.instances]);
  // in a server the version is what counts, unless it can be one with Forge's mods
  const anyLoader = Boolean(to.server) && !['forge', 'neoforge'].includes(to.loader);
  const fits = useMemo(() => {
    const exact = (i) => !to.loader || loaderId(i) === to.loader;
    return usable.filter((i) => (!to.mc || i.mcVersion === to.mc) && (anyLoader || exact(i))).sort((a, b) => Number(exact(b)) - Number(exact(a)) || (b.lastPlayed || 0) - (a.lastPlayed || 0));
  }, [usable, to.mc, to.loader, anyLoader]);
  const others = usable.filter((i) => !fits.includes(i));
  const canMake = Boolean(to.mc) && !fits.length;
  const [pick, setPick] = useState(fits.length ? fits[0].id : canMake ? '__new' : '');
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try {
      let address = '';
      if (to.server) address = `${to.server.host}:${to.server.port}`;
      else {
        // the friend's world: on whichever of their networks answers from here
        const host = await call('game.reachable', to.addresses, to.port).catch(() => '');
        // (said now, not after downloading a Minecraft and starting it)
        const go =
          host ||
          (await app.confirm({
            title: t('Ese mundo no responde'),
            message: t('Tienen que estar en la misma red o en la misma VPN (Radmin VPN, Hamachi, ZeroTier o Tailscale), y el firewall de tu amigo tiene que dejar pasar a Minecraft.'),
            confirmLabel: t('Probar igual'),
          }));
        if (!go) {
          setBusy(false);
          return;
        }
        address = `${host || to.addresses[0]}:${to.port}`;
      }
      const id = pick === '__new' ? await profileLike(app, to) : pick;
      onResolve({ id, server: address, open: app.running.has(id) });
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
        {to.server ? `${t('Servidor: {server}', { server: `${to.server.host}${to.server.port === 25565 ? '' : `:${to.server.port}`}` })}. ` : ''}
        {!to.server && to.addresses && to.addresses.length ? `${t('Servidor: {server}', { server: `${to.addresses[0]}:${to.port}` })}. ` : ''}
        {wanted ? t('Tu amigo juega en Minecraft {v}. Elige un perfil igual.', { v: anyLoader ? to.mc : wanted }) : t('Elige un perfil con la misma versión y los mismos mods.')}
      </p>
      <div className="sid-list" role="radiogroup">
        {fits.map((i) => row(i, false))}
        {canMake ? (
          <button className={`sid-row ${pick === '__new' ? 'on' : ''}`} onClick={() => setPick('__new')} role="radio" aria-checked={pick === '__new'}>
            <span className="radio-dot" />
            <span className="sid-new">
              <Icon name="plus" size={22} />
            </span>
            <span className="sid-text">
              <strong>{t('Crear un perfil nuevo')}</strong>
              <span className="muted">{to.loader && to.loader !== 'vanilla' ? wanted : `Vanilla ${to.mc}`}</span>
            </span>
          </button>
        ) : null}
        {(fits.length || canMake) && others.length ? <div className="sid-sep">{t('Otros perfiles (puede que no sean compatibles)')}</div> : null}
        {others.map((i) => row(i, Boolean(to.mc) && i.mcVersion !== to.mc))}
      </div>
    </Modal>
  );
}
