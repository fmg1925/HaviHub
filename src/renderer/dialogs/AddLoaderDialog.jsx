// "Poner mods": a profile with no loader gets one, so mods work in it. Which
// one, with what each is for; its recommended version is taken. Only the
// loader is added: the worlds and everything else stay as they are.
import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { LoaderIcon } from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { bestLoader } from '../lib/actions.js';

const LOADERS = [
  { id: 'fabric', name: 'Fabric', about: () => t('Liviano, y el primero en llegar a cada versión nueva.') },
  { id: 'forge', name: 'Forge', about: () => t('El clásico, con muchos mods grandes para versiones antiguas.') },
  { id: 'neoforge', name: 'NeoForge', about: () => t('El sucesor de Forge para las versiones nuevas.') },
  { id: 'quilt', name: 'Quilt', about: () => t('Parecido a Fabric. Abre casi todos sus mods.') },
];

export default function AddLoaderDialog({ instance, onResolve }) {
  const app = useApp();
  const mc = instance.mcVersion;
  const [found, setFound] = useState(null); // loader -> its version for this Minecraft, '' if it has none
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setFound(null);
    setFailed(false);
    Promise.allSettled(LOADERS.map((l) => call('meta.loaderVersions', l.id, mc))).then((all) => {
      if (!alive) return;
      const out = Object.fromEntries(all.map((r, i) => [LOADERS[i].id, r.status === 'fulfilled' ? (bestLoader(r.value) || { version: '' }).version : '']));
      const first = LOADERS.find((l) => out[l.id]);
      setFailed(!first && all.some((r) => r.status === 'rejected'));
      setFound(out);
      setPick(first ? first.id : '');
    });
    return () => {
      alive = false;
    };
  }, [mc, again]);

  const add = async () => {
    if (app.running.has(instance.id)) return app.toast(t('Cierra el juego antes de cambiar de versión'), { type: 'error' });
    setBusy(true);
    try {
      await call('instances.setVersion', instance.id, { mcVersion: mc, loader: pick, loaderVersion: found[pick] });
      await app.refreshInstances();
      const { name } = LOADERS.find((l) => l.id === pick);
      app.toast(t('{name} ya puede usar mods de {loader}.', { name: instance.name, loader: name }), { type: 'success' });
      onResolve(pick);
    } catch (e) {
      app.showError(e);
      setBusy(false);
    }
  };
  const chosen = LOADERS.find((l) => l.id === pick);

  return (
    <Modal
      title={t('Poner mods en {name}', { name: instance.name })}
      icon="puzzle"
      width={560}
      onClose={() => !busy && onResolve(null)}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!pick} onClick={add}>
            {chosen ? t('Poner {loader}', { loader: chosen.name }) : t('Poner mods')}
          </Button>
        </>
      }
    >
      <p className="sid-note">{t('Los mods funcionan con un cargador, y cada mod dice con cuál. Si vas a jugar con amigos, usa el mismo que ellos.')}</p>
      {found === null ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : failed ? (
        <div className="banner err">
          <Icon name="xCircle" size={20} />
          <span>{t('No se pudieron cargar las versiones del cargador.')}</span>
          <Button size="sm" variant="secondary" onClick={() => setAgain((n) => n + 1)}>
            {t('Reintentar')}
          </Button>
        </div>
      ) : (
        <div className="sid-list" role="radiogroup" aria-label={t('Cargador de mods')}>
          {LOADERS.map((l) => (
            <button key={l.id} className={`sid-row ${pick === l.id ? 'on' : ''}`} disabled={!found[l.id]} onClick={() => setPick(l.id)} role="radio" aria-checked={pick === l.id}>
              <span className="radio-dot" />
              <span className="sid-new">
                <LoaderIcon loader={l.id} size={22} />
              </span>
              <span className="sid-text">
                <strong>{l.name}</strong>
                <span className="muted sid-meta">{found[l.id] ? l.about() : t('No está para Minecraft {v}', { v: mc })}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="muted reach-foot">
        <Icon name="info" size={16} />
        {t('Tus mundos quedan como están. Se cambia o se quita en Opciones del perfil.')}
      </p>
    </Modal>
  );
}
