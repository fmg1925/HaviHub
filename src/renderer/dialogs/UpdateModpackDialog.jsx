// "Actualizar modpack": the versions of a modpack profile's pack (CurseForge
// or Modrinth) on the left, newest first, with the installed one marked; the
// selected one's changelog on the right. Nothing changes until the person
// presses Update (main/platforms/packupdate.js does the work). Same dialog in
// both layouts.
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import BrandLogo from '../components/BrandLogo.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatDate } from '../lib/format.js';
import { VersionTypeBadge, useChangelog, Changelog } from './SwitchVersionDialog.jsx';

export default function UpdateModpackDialog({ instance, onResolve }) {
  const managed = instance.managed || {};
  const source = managed.type === 'flame' ? 'curseforge' : 'modrinth';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);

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
              {t('Lo que agregaste tú, los mods fijados, tus mundos y tus opciones se mantienen. Lo que se reemplace queda en una copia dentro del perfil.')}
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
                  <span className="sv-meta-item">
                    <Icon name="file" size={16} />
                    {t('Notas de cambios')}
                  </span>
                  {(version.mcVersions || []).length ? <span className="sv-meta-item">Minecraft {version.mcVersions.join(', ')}</span> : null}
                  {data && data.current && version.mcVersions && data.current.mcVersions && version.mcVersions.join() !== data.current.mcVersions.join() ? (
                    <span className="sv-chip warn">{t('Cambia la versión de Minecraft del perfil')}</span>
                  ) : null}
                </div>
                <div className="sv-log">
                  <Changelog log={log} />
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
