// Choose what a modpack brings before installing it: every mod, resource pack
// and shader, checked; what the person unchecks is not downloaded. Resolves
// { exclude: [keys] } or null (cancelled).
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Checkbox, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatSize } from '../lib/format.js';
import { SafeImg } from '../lib/images.jsx';
import ModNotes, { ModsNotesSummary } from '../components/ModNotes.jsx';

const FOLDERS = () => [
  { id: 'mods', label: t('Mods'), icon: 'puzzle' },
  { id: 'resourcepacks', label: t('Resource Packs'), icon: 'layers' },
  { id: 'shaderpacks', label: t('Shaders'), icon: 'sun' },
  { id: '', label: t('Otros archivos'), icon: 'file' },
];

export default function ModpackContentDialog({ project, versionId, onResolve }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [off, setOff] = useState(() => new Set());
  const [query, setQuery] = useState('');
  useEffect(() => {
    let alive = true;
    call('platforms.modpackContents', { source: project.source, projectId: project.id, versionId })
      .then((r) => {
        if (!alive) return;
        setData(r);
      })
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [project.source, project.id, versionId]);

  const groups = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const known = new Set(['mods', 'resourcepacks', 'shaderpacks']);
    return FOLDERS()
      .map((g) => ({ ...g, all: data.entries.filter((e) => (g.id ? e.folder === g.id : !known.has(e.folder))) }))
      .map((g) => ({ ...g, list: q ? g.all.filter((e) => e.name.toLowerCase().includes(q) || (e.file || '').toLowerCase().includes(q)) : g.all }))
      .filter((g) => g.all.length);
  }, [data, query]);

  const total = data ? data.entries.length : 0;
  const kept = total - off.size;
  const set = (keys, on) =>
    setOff((s) => {
      const n = new Set(s);
      for (const k of keys) {
        if (on) n.delete(k);
        else n.add(k);
      }
      return n;
    });

  return (
    <Modal
      title={t('Elegir el contenido de {name}', { name: project.title })}
      icon="package"
      width={680}
      className="mp-content-modal"
      onClose={() => onResolve(null)}
      footer={
        <>
          {data && off.size ? <span className="mp-content-warn muted small">{t('Si otro mod necesita lo que quitas, el modpack puede no abrir.')}</span> : <span className="spacer" />}
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" icon="download" disabled={!data || kept === 0} onClick={() => onResolve({ exclude: [...off] })}>
            {off.size ? t('Instalar {n} de {total}', { n: kept, total }) : t('Instalar todo')}
          </Button>
        </>
      }
    >
      {error ? (
        <div className="mp-content-state">
          <Icon name="alert" size={30} />
          <p>{error.message || String(error)}</p>
        </div>
      ) : !data ? (
        <div className="mp-content-state">
          <Spinner />
          <p className="muted">{t('Leyendo el contenido del modpack…')}</p>
        </div>
      ) : !total ? (
        <div className="mp-content-state">
          <Icon name="package" size={30} />
          <p className="muted">{t('Este modpack no trae mods ni otros archivos que se puedan quitar.')}</p>
        </div>
      ) : (
        <div className="mp-content">
          <div className="mp-content-bar">
            <div className="mp-content-search">
              <Icon name="search" size={16} />
              <input value={query} maxLength={120} placeholder={t('Buscar en el modpack…')} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <span className="muted small">{t('{n} de {total} elegidos', { n: kept, total })}</span>
          </div>
          <ModsNotesSummary items={data.entries} title={t('Avisos de los mods de {name}', { name: project.title })} className="mp-content-notes" />
          <div className="mp-content-list">
            {groups.map((g) => {
              const allOn = g.all.every((e) => !off.has(e.key));
              const someOn = g.all.some((e) => !off.has(e.key));
              return (
                <section key={g.id || 'other'} className="mp-group">
                  <div className="mp-group-head">
                    <Checkbox name={g.label} checked={allOn} indeterminate={!allOn && someOn} onChange={(v) => set(g.all.map((e) => e.key), v)} />
                    <Icon name={g.icon} size={18} />
                    <strong>{g.label}</strong>
                    <span className="mp-count">{g.all.filter((e) => !off.has(e.key)).length}/{g.all.length}</span>
                  </div>
                  {g.list.map((e) => (
                    <label key={e.key} className={`mp-row ${off.has(e.key) ? 'off' : ''}`}>
                      <Checkbox name={e.name} checked={!off.has(e.key)} onChange={(v) => set([e.key], v)} />
                      <SafeImg className="mp-icon" src={e.icon} loading="lazy" fallback={<span className="mp-icon ph"><Icon name={g.icon} size={16} /></span>} />
                      <span className="mp-text">
                        <strong title={e.name}>{e.name}</strong>
                        <small title={e.file}>{e.file}</small>
                      </span>
                      <ModNotes item={e} title={e.name} compact />
                      {e.optional ? <span className="mp-badge">{t('Opcional')}</span> : null}
                      {e.size ? <span className="mp-size muted small">{formatSize(e.size)}</span> : null}
                    </label>
                  ))}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
