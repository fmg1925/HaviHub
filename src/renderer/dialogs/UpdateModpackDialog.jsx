// "Actualizar modpack": the versions of a modpack profile's pack (CurseForge
// or Modrinth) on the left, newest first, with the installed one marked; the
// selected one's changes on the right: "Qué cambia" (which mods come new, get
// another version or go, and that the person's own stay) and its changelog.
// Nothing changes until the person presses Update
// (main/platforms/packupdate.js does the work). Same dialog in both layouts.
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import BrandLogo from '../components/BrandLogo.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatDate } from '../lib/format.js';
import { VersionTypeBadge, useChangelog, Changelog } from './SwitchVersionDialog.jsx';

const FOLDER_ICON = { mods: 'puzzle', resourcepacks: 'palette', shaderpacks: 'sun', datapacks: 'box' };

// what a version changes, looked up once per version
function usePreview(instanceId, version) {
  const [cache, setCache] = useState({});
  const id = version && !version.current ? version.id : null;
  useEffect(() => {
    if (!id || cache[id]) return;
    setCache((c) => ({ ...c, [id]: { loading: true } }));
    call('modpacks.preview', instanceId, id).then(
      (r) => setCache((c) => ({ ...c, [id]: { data: r } })),
      (e) => setCache((c) => ({ ...c, [id]: { error: e.message } })),
    );
  }, [id, instanceId]); // eslint-disable-line react-hooks/exhaustive-deps
  return id ? cache[id] || { loading: true } : null;
}

function ChangeGroup({ tone, icon, title, items, from }) {
  if (!items.length) return null;
  return (
    <section className={`pc-group ${tone}`}>
      <h4>
        <Icon name={icon} size={16} />
        {title}
        <span className="pc-count">{items.length}</span>
      </h4>
      <ul>
        {items.map((e) => (
          <li key={`${e.folder}|${e.file}`} title={from && e.from ? `${e.from} → ${e.file}` : e.file}>
            {e.icon ? <img src={e.icon} alt="" loading="lazy" /> : <Icon name={FOLDER_ICON[e.folder] || 'file'} size={16} className="pc-ph" />}
            <span className="pc-name">{e.name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PackChanges({ preview }) {
  if (!preview || preview.loading) {
    return (
      <div className="pc-loading">
        <Spinner size={18} />
        {t('Comparando con tu versión…')}
      </div>
    );
  }
  if (preview.error) {
    return (
      <div className="pc-loading">
        <Icon name="info" size={18} />
        {t('No se pudo ver qué cambia. Puedes actualizar igual: lo que se quite queda en una copia.')}
      </div>
    );
  }
  const d = preview.data;
  const nothing = !d.added.length && !d.updated.length && !d.removed.length && !d.kept.length;
  return (
    <div className="pack-changes">
      <div className="pc-summary">
        {d.added.length ? <span className="pc-pill add">{(d.added.length === 1 ? t('1 nuevo') : t('{n} nuevos', { n: d.added.length }))}</span> : null}
        {d.updated.length ? <span className="pc-pill upd">{(d.updated.length === 1 ? t('1 se actualiza') : t('{n} se actualizan', { n: d.updated.length }))}</span> : null}
        {d.removed.length ? <span className="pc-pill del">{(d.removed.length === 1 ? t('1 se quita') : t('{n} se quitan', { n: d.removed.length }))}</span> : null}
        {d.same ? <span className="pc-pill">{t('{n} sin cambios', { n: d.same })}</span> : null}
        {d.yours ? (
          <span className="pc-pill yours" data-tip={d.yoursNames.join(', ')}>
            <Icon name="checkCircle" size={14} />
            {d.yours === 1 ? t('1 agregado por ti') : t('{n} agregados por ti', { n: d.yours })}
          </span>
        ) : null}
      </div>
      {nothing ? <p className="muted pc-none">{d.known ? t('No cambia ningún mod: solo su configuración.') : t('No se sabe qué versión tienes, así que no se puede comparar.')}</p> : null}
      <ChangeGroup tone="add" icon="plus" title={t('Llegan')} items={d.added} />
      <ChangeGroup tone="upd" icon="refresh" title={t('Versión nueva')} items={d.updated} from />
      <ChangeGroup tone="del" icon="minus" title={t('Se quitan')} items={d.removed} />
      <ChangeGroup tone="keep" icon="lock" title={t('Fijados: se quedan como están')} items={d.kept} />
    </div>
  );
}

export default function UpdateModpackDialog({ instance, onResolve }) {
  const managed = instance.managed || {};
  const source = managed.type === 'flame' ? 'curseforge' : managed.type === 'packwiz' ? 'packwiz' : 'modrinth';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [view, setView] = useState('changes');

  useEffect(() => {
    let alive = true;
    call('modpacks.checkUpdate', instance.id)
      .then((r) => {
        if (!alive) return;
        if (!r || !r.versions.length) {
          setError(t('No se encontraron versiones de este modpack.'));
          return;
        }
        setData(r);
        setSelected((r.latest || r.current || r.versions[0]).id);
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [instance.id]);

  const list = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return q ? data.versions.filter((v) => String(v.name).toLowerCase().includes(q)) : data.versions;
  }, [data, query]);
  const version = data ? data.versions.find((v) => v.id === selected) : null;
  // names that several versions share (one per Minecraft): each shows its Minecraft
  const repeated = useMemo(() => {
    const seen = new Map();
    for (const v of (data && data.versions) || []) seen.set(v.name, (seen.get(v.name) || 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
  }, [data]);
  const log = useChangelog(source, managed.id, version);
  const preview = usePreview(instance.id, version);
  const showChanges = view === 'changes' && version && !version.current;
  const currentIndex = data ? data.versions.findIndex((v) => v.current) : -1;
  const older = version && currentIndex >= 0 && data.versions.indexOf(version) > currentIndex;

  return (
    <Modal
      className="switch-version update-modpack"
      width={1000}
      onClose={() => onResolve(null)}
      title={
        <span className="sv-title">
          <BrandLogo brand={source} size={22} />
          {t('Actualizar modpack')}
          <span className="muted sv-title-name">{managed.name || instance.name}</span>
        </span>
      }
      footer={
        error ? (
          <Button variant="secondary" onClick={() => onResolve(null)}>
            {t('Cerrar')}
          </Button>
        ) : (
          <>
            <span className="sv-warning">
              <Icon name="info" size={18} />
              {t('Lo que agregaste tú, los mods fijados, tus mundos y tus opciones se mantienen. Lo que se reemplace o se quite queda en una copia dentro del perfil.')}
            </span>
            <Button variant="ghost" icon="x" onClick={() => onResolve(null)}>
              {t('Cancelar')}
            </Button>
            <Button variant="primary" icon="download" disabled={!version} onClick={() => onResolve(version.id)}>
              {!version ? t('Actualizar') : version.current ? t('Reinstalar {v}', { v: version.name }) : older ? t('Volver a {v}', { v: version.name }) : t('Actualizar a {v}', { v: version.name })}
            </Button>
          </>
        )
      }
    >
      {error ? (
        <div className="sv-error">
          <Icon name="info" size={20} />
          <span>{error}</span>
        </div>
      ) : (
        <div className="sv-grid">
          <div className="sv-list">
            <div className="sv-search">
              <Icon name="search" size={17} />
              <input value={query} maxLength={60} placeholder={t('Buscar versión…')} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <div className="sv-items">
              {!data ? (
                <div className="center-spinner">
                  <Spinner />
                </div>
              ) : list.length === 0 ? (
                <p className="muted sv-empty">{t('Sin versiones con ese nombre.')}</p>
              ) : (
                list.map((v) => (
                  <button key={v.id} className={`sv-item ${v.id === selected ? 'on' : ''}`} onClick={() => setSelected(v.id)}>
                    <VersionTypeBadge type={v.type} letter />
                    <span className="sv-item-name" title={`${v.name}${v.mcVersions && v.mcVersions.length ? ` · Minecraft ${v.mcVersions.join(', ')}` : ''}`}>
                      {v.name}
                      {repeated.has(v.name) && v.mcVersions && v.mcVersions.length ? <span className="muted"> · {v.mcVersions[0]}</span> : null}
                    </span>
                    {v.current ? <span className="sv-chip current">{t('Actual')}</span> : data.latest && v.id === data.latest.id ? <span className="sv-chip previous">{t('Nueva')}</span> : null}
                  </button>
                ))
              )}
            </div>
          </div>
          <div className="sv-detail">
            {version ? (
              <>
                <div className="sv-detail-head">
                  <h3>{version.name}</h3>
                  <VersionTypeBadge type={version.type} />
                  <span className="spacer" />
                  <span className="muted">{version.date ? formatDate(Date.parse(version.date)) : ''}</span>
                </div>
                <div className="sv-meta">
                  {version.current ? (
                    <span className="sv-meta-item">
                      <Icon name="file" size={16} />
                      {t('Notas de cambios')}
                    </span>
                  ) : (
                    <span className="pc-views" role="tablist">
                      <button type="button" role="tab" aria-selected={view === 'changes'} className={`pc-view ${view === 'changes' ? 'on' : ''}`} onClick={() => setView('changes')}>
                        <Icon name="swap" size={15} />
                        {t('Qué cambia')}
                      </button>
                      <button type="button" role="tab" aria-selected={view === 'log'} className={`pc-view ${view === 'log' ? 'on' : ''}`} onClick={() => setView('log')}>
                        <Icon name="file" size={15} />
                        {t('Notas de cambios')}
                      </button>
                    </span>
                  )}
                  {(version.mcVersions || []).length ? <span className="sv-meta-item">Minecraft {version.mcVersions.join(', ')}</span> : null}
                  {data && data.current && version.mcVersions && data.current.mcVersions && version.mcVersions.join() !== data.current.mcVersions.join() ? (
                    <span className="sv-chip warn">{t('Cambia la versión de Minecraft del perfil')}</span>
                  ) : null}
                </div>
                <div className="sv-log">{showChanges ? <PackChanges preview={preview} /> : <Changelog log={log} />}</div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
