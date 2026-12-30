// On a modpack profile's page (both layouts): when an update of its pack did
// not finish and left files only in the backup (.havihub-pack-backup), a
// notice with a button that puts them back. An update that Havi Hub could
// not finish (it was closed in the middle) is undone on its own first.
import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Button } from './ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';

export default function PackBackupNotice({ instance, layout }) {
  const app = useApp();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const managed = instance && instance.managed;
  const running = app.running && app.running.has(instance.id);
  const id = instance && instance.id;
  useEffect(() => setState(null), [id, running]); // (looked at again when files change: it stays meanwhile)
  useEffect(() => {
    let alive = true;
    if (!managed || running) return undefined;
    call('modpacks.packBackup', instance.id)
      .then((r) => {
        if (!alive) return;
        setState(r);
        if (r && r.undone) {
          app.toast(t('La actualización del modpack falló: el perfil quedó como estaba.'), { type: 'success' });
          app.bumpContent();
          app.refreshInstances();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [instance && instance.id, managed && managed.versionId, running, app.contentVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- not every time the profile's data is read again
  if (!state || !state.leftovers) return null;

  const restore = async () => {
    setBusy(true);
    try {
      const r = await call('modpacks.restoreBackup', instance.id);
      app.toast(r.restored === 1 ? t('Se recuperó 1 archivo.') : t('Se recuperaron {n} archivos.', { n: r.restored }), { type: 'success', title: t('Archivos recuperados') });
      await app.refreshInstances();
      app.bumpContent();
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };
  const label = t('Recuperar archivos');
  return (
    <div className={`pack-backup-notice ${layout === 'modrinth' ? 'mr' : ''}`} role="status">
      <Icon name="alert" size={22} />
      <div className="pack-backup-text">
        <strong>{t('Faltan archivos de este perfil')}</strong>
        <span>{state.leftovers === 1 ? t('Una actualización del modpack quedó a medias y apartó 1 archivo. Puedes devolverlo a su lugar.') : t('Una actualización del modpack quedó a medias y apartó {n} archivos. Puedes devolverlos a su lugar.', { n: state.leftovers })}</span>
      </div>
      {layout === 'modrinth' ? (
        <button className="mr-btn brand" onClick={restore} disabled={busy}>
          <Icon name="undo" size={18} />
          {label}
        </button>
      ) : (
        <Button variant="primary" icon="undo" onClick={restore} disabled={busy}>
          {label}
        </Button>
      )}
    </div>
  );
}
