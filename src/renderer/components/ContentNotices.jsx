// Over a profile's content, in both layouts: what the person did by hand and
// the game won't see (main: 'content.notices'), each with the button that
// fixes it. Nothing is moved until it is pressed. One that is closed doesn't
// come back for the same files.
import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Button } from './ui.jsx';
import { namesList } from './DepTag.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t, tm } from '../lib/i18n.js';
import { compatText } from '../lib/compatText.js';
import { profileOptions } from '../lib/actions.js';

const closedKey = (id) => `havihub.noticesClosed.${id}`;
function closedOf(id) {
  try {
    return JSON.parse(localStorage.getItem(closedKey(id))) || {};
  } catch {
    return {};
  }
}

export default function ContentNotices({ instance, layout }) {
  const app = useApp();
  const [found, setFound] = useState(null);
  const [closed, setClosed] = useState({});
  const [busy, setBusy] = useState(false);
  const loader = instance.loader ? instance.loader.id : '';
  useEffect(() => {
    setFound(null);
    setClosed(closedOf(instance.id));
  }, [instance.id]);
  useEffect(() => {
    let alive = true;
    call('content.notices', instance.id)
      .then((r) => alive && setFound(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [instance.id, loader, app.contentVersion]);
  if (!found) return null;

  const move = async () => {
    const r = await call('content.moveMisplaced', instance.id);
    if (r.moved.length) app.toast(r.moved.length === 1 ? t('{name} ya está en mods.', { name: r.moved[0] }) : t('{n} mods ya están en su carpeta.', { n: r.moved.length }), { type: 'success' });
    for (const l of r.left.slice(0, 3)) app.toast(tm(l.message, l.i18n), { type: 'error' });
    app.bumpContent();
  };
  const list = found.misplaced;
  const all = [
    found.folders && {
      id: 'folders',
      mark: found.folders.used,
      title: t('Este perfil tiene dos carpetas de juego'),
      text: t('Se usa {used}, pero tus mundos y ajustes están en {other}. Para volver a ellos, quita o renombra {used}.', found.folders),
      icon: 'folder',
      label: t('Abrir carpeta'),
      act: () => call('instances.openRoot', instance.id),
    },
    found.vanilla > 0 && {
      id: 'vanilla',
      mark: found.vanilla,
      title: t('Este perfil no carga mods'),
      text: compatText({ code: 'vanilla', type: 'mod' }),
      icon: 'loader',
      label: t('Elegir cargador'),
      act: () => profileOptions(app, instance, 'version'),
    },
    list.length > 0 && {
      id: 'misplaced',
      mark: list.map((f) => `${f.where}/${f.name}`).sort().join('|').slice(0, 2000),
      title: list.length === 1 ? t('{name} no está en la carpeta mods', { name: list[0].name }) : t('{n} mods no están en la carpeta mods', { n: list.length }),
      text: list.length === 1 ? t('El juego no lo carga desde {where}.', { where: list[0].where }) : t('El juego no los carga desde {where}.', { where: namesList([...new Set(list.map((f) => f.where))], 2) }),
      icon: 'puzzle',
      label: t('Mover a mods'),
      act: move,
    },
  ].filter((n) => n && closed[n.id] !== n.mark);
  const close = (n) => {
    const next = { ...closed, [n.id]: n.mark };
    setClosed(next);
    try {
      localStorage.setItem(closedKey(instance.id), JSON.stringify(next));
    } catch {
      // not essential
    }
  };
  const press = async (n) => {
    setBusy(true);
    try {
      await n.act();
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };
  const MR = layout === 'modrinth';
  return all.map((n) => (
    <div key={n.id} className={`pack-backup-notice content-notice ${MR ? 'mr' : ''}`} role="status">
      <Icon name="alert" size={22} />
      <div className="pack-backup-text">
        <strong>{n.title}</strong>
        <span>{n.text}</span>
      </div>
      {MR ? (
        <button className="mr-btn brand" onClick={() => press(n)} disabled={busy}>
          <Icon name={n.icon} size={18} />
          {n.label}
        </button>
      ) : (
        <Button variant="primary" icon={n.icon} onClick={() => press(n)} disabled={busy}>
          {n.label}
        </Button>
      )}
      <button className={MR ? 'mr-icon-btn quiet' : 'icon-btn'} aria-label={t('Cerrar')} onClick={() => close(n)}>
        <Icon name="x" size={18} />
      </button>
    </div>
  ));
}
