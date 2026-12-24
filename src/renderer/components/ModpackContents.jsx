// What a modpack of the catalog brings, on its page: its mods, resource packs
// and shaders, each with Havi Hub's notes about it (ModNotes). Read from the
// server without downloading the pack when it can be (platforms/modpacks.js
// packView); otherwise only when asked, since the pack is then downloaded.
import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import ModNotes, { ModsNotesSummary } from './ModNotes.jsx';
import { Button, Spinner } from './ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatSize } from '../lib/format.js';
import { SafeImg } from '../lib/images.jsx';

const FOLDERS = () => [
  { id: 'mods', label: t('Mods'), icon: 'puzzle' },
  { id: 'resourcepacks', label: t('Resource Packs'), icon: 'layers' },
  { id: 'shaderpacks', label: t('Shaders'), icon: 'sun' },
  { id: '', label: t('Otros archivos'), icon: 'file' },
];

// The pack's contents: { state: 'loading' | 'ready' | 'download' | 'error',
// entries, error, load(full) }. A quick look first; full: download the pack
export function usePackContents(project) {
  const [s, setS] = useState({ state: 'loading', entries: null, error: null });
  const ask = (full) => {
    if (!project || project.type !== 'modpack') return () => {};
    let alive = true;
    setS({ state: 'loading', entries: null, error: null });
    call('platforms.modpackContents', { source: project.source, projectId: project.id, light: !full })
      .then((r) => alive && setS({ state: 'ready', entries: r.entries || [], error: null }))
      .catch((e) => alive && setS({ state: e && e.code === 'NEEDS_DOWNLOAD' ? 'download' : 'error', entries: null, error: e }));
    return () => {
      alive = false;
    };
  };
  useEffect(() => ask(false), [project && project.source, project && project.id]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another project
  return { ...s, load: () => ask(true) };
}

// The notes of its mods, as tags, where the page shows the modpack's own
export function PackModsNotes({ project, contents }) {
  if (contents.state === 'loading') {
    return (
      <span className="muted small pack-notes-loading">
        <Spinner size={14} /> {t('Leyendo sus mods…')}
      </span>
    );
  }
  if (contents.state !== 'ready') return null;
  return <ModsNotesSummary items={contents.entries} title={t('Avisos de los mods de {name}', { name: project.title })} />;
}

export default function ModpackContents({ project, contents }) {
  const app = useApp();
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    if (!contents.entries) return [];
    const q = query.trim().toLowerCase();
    const known = new Set(['mods', 'resourcepacks', 'shaderpacks']);
    return FOLDERS()
      .map((g) => ({ ...g, all: contents.entries.filter((e) => (g.id ? e.folder === g.id : !known.has(e.folder))) }))
      .map((g) => ({ ...g, list: q ? g.all.filter((e) => e.name.toLowerCase().includes(q) || (e.file || '').toLowerCase().includes(q)) : g.all }))
      .filter((g) => g.all.length);
  }, [contents.entries, query]);

  if (contents.state === 'loading') {
    return (
      <div className="mp-content-state">
        <Spinner />
        <p className="muted">{t('Leyendo el contenido del modpack…')}</p>
      </div>
    );
  }
  if (contents.state === 'download') {
    return (
      <div className="mp-content-state">
        <Icon name="package" size={32} />
        <p className="muted">{t('Para ver el contenido hay que descargar el modpack entero.')}</p>
        <Button variant="primary" icon="download" onClick={contents.load}>
          {t('Descargarlo y ver el contenido')}
        </Button>
      </div>
    );
  }
  if (contents.state === 'error') {
    return (
      <div className="mp-content-state">
        <Icon name="alert" size={32} />
        <p className="muted">{(contents.error && contents.error.message) || String(contents.error)}</p>
        <Button onClick={contents.load}>{t('Reintentar')}</Button>
      </div>
    );
  }
  const open = (e) => e.source && e.id && app.navigate({ page: 'project', source: e.source, id: e.id });
  return (
    <div className="mp-content pack-contents">
      <div className="mp-content-bar">
        <div className="mp-content-search">
          <Icon name="search" size={16} />
          <input value={query} maxLength={120} placeholder={t('Buscar en el modpack…')} aria-label={t('Buscar en el modpack…')} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      <ModsNotesSummary items={contents.entries} title={t('Avisos de los mods de {name}', { name: project.title })} className="mp-content-notes" />
      <div className="pack-contents-list">
        {groups.map((g) => (
          <section key={g.id || 'other'} className="mp-group">
            <div className="mp-group-head">
              <Icon name={g.icon} size={18} />
              <strong>{g.label}</strong>
              <span className="mp-count">{g.all.length}</span>
            </div>
            {g.list.map((e) => (
              <div key={e.key} className={`mp-row ${e.source && e.id ? '' : 'plain'}`} role={e.source && e.id ? 'link' : undefined} tabIndex={e.source && e.id ? 0 : undefined} onClick={() => open(e)} onKeyDown={(ev) => ev.key === 'Enter' && ev.target === ev.currentTarget && open(e)}>
                <SafeImg className="mp-icon" src={e.icon} loading="lazy" fallback={<span className="mp-icon ph"><Icon name={g.icon} size={16} /></span>} />
                <span className="mp-text">
                  <strong title={e.name}>{e.name}</strong>
                  <small title={e.file}>{e.file}</small>
                </span>
                <ModNotes item={e} title={e.name} compact />
                {e.optional ? <span className="mp-badge">{t('Opcional')}</span> : null}
                {e.size ? <span className="mp-size muted small">{formatSize(e.size)}</span> : null}
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
