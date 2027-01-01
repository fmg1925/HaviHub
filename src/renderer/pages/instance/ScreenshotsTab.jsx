// The profile's screenshots, and the videos its mods exported, with the same viewer as Capturas.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Empty, Spinner } from '../../components/ui.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { toTrash } from '../../lib/trash.js';
import { t } from '../../lib/i18n.js';
import Lightbox from '../../components/Lightbox.jsx';
import RefreshButton from '../../components/RefreshButton.jsx';
import VideoTile, { shotsLabel, countOf } from '../../components/VideoTile.jsx';
import { shotsChange, wholePicture } from '../../lib/format.js';

// (a video noted with no profile that is still there goes by its folder's name, as in Capturas)
const keyOf = (s) => s.key || s.name;
async function loadAll(instance, known) {
  const [shots, videos] = await Promise.all([call('screenshots.list', instance.id), call('videos.all').catch(() => [])]);
  const own = videos.filter((v) => (known.has(v.instanceId) ? v.instanceId === instance.id : v.folder === instance.name));
  return [...shots, ...own].sort((a, b) => b.mtime - a.mtime);
}

export default function ScreenshotsTab({ instance }) {
  const app = useApp();
  const [shots, setShots] = useState(null);
  const [view, setView] = useState(-1);

  const known = useRef(null);
  known.current = new Set(app.instances.map((i) => i.id));
  const { id, name } = instance;
  const load = useCallback(() => {
    loadAll({ id, name }, known.current)
      .then(setShots)
      .catch(() => setShots([]));
  }, [id, name]);

  useEffect(() => {
    load();
    // (one that has just been saved out of the game)
    return on('exports:saved', load);
  }, [load]);

  // what a reload found: the new ones, or that nothing changed
  const reload = async () => {
    const before = new Set((shots || []).map(keyOf));
    const list = await loadAll(instance, known.current);
    setShots(list);
    return { added: list.filter((s) => !before.has(keyOf(s))).length, gone: [...before].filter((k) => !list.some((s) => keyOf(s) === k)).length };
  };

  const remove = async (s) => {
    const ok = await app.confirm({ title: s.video ? t('Eliminar video') : t('Eliminar captura'), message: s.name, confirmLabel: t('Eliminar'), danger: true });
    if (!ok) return;
    try {
      if (!(await toTrash(app, (opts) => (s.video ? call('videos.remove', s.key) : call('screenshots.remove', instance.id, s.name, { ...opts, path: s.path }))))) return;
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
        {shots ? <span className="muted">{shotsLabel(countOf(shots))}</span> : null}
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
            <button key={keyOf(s)} className="shot" onClick={() => setView(i)} title={s.name}>
              {s.video ? <VideoTile shot={s} /> : <img src={s.thumb || s.url} alt="" loading="lazy" decoding="async" onError={wholePicture(s.url)} />}
            </button>
          ))}
        </div>
      )}
      {current ? <Lightbox items={shots} index={view} onIndex={setView} onClose={() => setView(-1)} onDelete={remove} /> : null}
    </div>
  );
}
