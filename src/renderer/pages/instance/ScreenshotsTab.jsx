// Screenshots grid with a lightbox viewer.
import { useCallback, useEffect, useState } from 'react';
import { Button, Empty, Spinner } from '../../components/ui.jsx';
import { useApp } from '../../lib/store.jsx';
import { call } from '../../lib/api.js';
import { toTrash } from '../../lib/trash.js';
import { t } from '../../lib/i18n.js';
import Lightbox from '../../components/Lightbox.jsx';
import RefreshButton from '../../components/RefreshButton.jsx';
import { shotsChange, wholePicture } from '../../lib/format.js';

export default function ScreenshotsTab({ instance }) {
  const app = useApp();
  const [shots, setShots] = useState(null);
  const [view, setView] = useState(-1);

  const load = useCallback(() => {
    call('screenshots.list', instance.id)
      .then(setShots)
      .catch(() => setShots([]));
  }, [instance.id]);

  useEffect(load, [load]);

  // what a reload found: the new ones, or that nothing changed
  const reload = async () => {
    const before = new Set((shots || []).map((s) => s.name));
    const list = await call('screenshots.list', instance.id);
    setShots(list);
    return { added: list.filter((s) => !before.has(s.name)).length, gone: [...before].filter((n) => !list.some((s) => s.name === n)).length };
  };

  const remove = async (s) => {
    const ok = await app.confirm({ title: t('Eliminar captura'), message: s.name, confirmLabel: t('Eliminar'), danger: true });
    if (!ok) return;
    try {
      if (!(await toTrash(app, (opts) => call('screenshots.remove', instance.id, s.name, { ...opts, path: s.path })))) return;
    } catch (e) {
      app.showError(e);
    }
    setView((v) => (shots.length <= 1 ? -1 : Math.min(v, shots.length - 2)));
    load();
  };

  const current = shots && view >= 0 ? shots[view] : null;

  return (
    <div className="shots-tab">
      <div className="content-toolbar">
        <Button variant="flat" icon="folder" onClick={() => call('instances.openFolder', instance.id, 'screenshots').catch(app.showError)}>
          {t('Abrir carpeta')}
        </Button>
        <span className="spacer" />
        {shots ? <span className="muted">{shots.length === 1 ? t('1 captura') : t('{n} capturas', { n: shots.length })}</span> : null}
        <RefreshButton size={22} onRefresh={reload} describe={shotsChange} />
      </div>
      {!shots ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : shots.length === 0 ? (
        <Empty icon="camera" title={t('Sin capturas')} text={t('Presiona F2 dentro del juego para sacar una.')} />
      ) : (
        <div className="shots-grid">
          {shots.map((s, i) => (
            <button key={s.name} className="shot" onClick={() => setView(i)} title={s.name}>
              <img src={s.thumb || s.url} alt="" loading="lazy" decoding="async" onError={wholePicture(s.url)} />
            </button>
          ))}
        </div>
      )}
      {current ? <Lightbox items={shots} index={view} onIndex={setView} onClose={() => setView(-1)} onDelete={remove} /> : null}
    </div>
  );
}
