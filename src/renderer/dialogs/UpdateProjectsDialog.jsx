// "Update all": every project with a newer version, all checked. Uncheck the
// ones to keep, pick another target version if you want, open the changes.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Checkbox, Select } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { runUpdates } from '../lib/updates.js';
import { Changelog, useChangelog, VersionTypeBadge } from './SwitchVersionDialog.jsx';
import { SafeImg } from '../lib/images.jsx';

function RowChangelog({ upd }) {
  const log = useChangelog(upd.source, upd.projectId, { id: upd.versionId, changelog: upd.changelog });
  return (
    <div className="up-log">
      <Changelog log={log} />
    </div>
  );
}

function UpdateRow({ entry, checked, onCheck, target, onTarget, instance, kind, world, open, onToggleLog, single }) {
  const { item, upd, icon } = entry;
  const [versions, setVersions] = useState(null);
  const load = () => {
    if (versions) return;
    call('content.versions', instance.id, kind, item.fileName, world ? { world } : {})
      .then((r) => {
        const cur = r.versions.find((v) => String(v.id) === String(r.current));
        const newer = cur ? r.versions.filter((v) => Date.parse(v.date) > Date.parse(cur.date)) : r.versions;
        setVersions(newer.length ? newer : r.versions);
      })
      .catch(() => setVersions([]));
  };
  const options = (versions || [{ id: upd.versionId, versionNumber: upd.versionNumber, type: upd.type }]).map((v) => ({ value: String(v.id), label: v.versionNumber, type: v.type }));
  const chosen = target || { ...upd };
  return (
    <>
      <div className={`up-row ${checked ? '' : 'off'}`}>
        {single ? null : <Checkbox name={item.name} checked={checked} onChange={onCheck} />}
        <span className="up-name">
          <SafeImg loading="lazy" decoding="async" src={icon} fallback={<span className="up-icon-ph"><Icon name="box" size={20} /></span>} />
          <strong title={item.name}>{item.name}</strong>
        </span>
        <span className="up-from" title={item.fileName}>
          {item.version || (item.meta && item.meta.versionNumber) || item.baseName}
        </span>
        <Icon name="arrowRight" size={18} className="up-arrow" />
        <span className="up-to" onMouseDown={load} onFocus={load} title={(options.find((o) => o.value === String(chosen.versionId)) || {}).label}>
          <VersionTypeBadge type={(options.find((o) => o.value === String(chosen.versionId)) || {}).type || chosen.type} letter />
          <Select
            value={String(chosen.versionId)}
            options={options}
            onChange={(v) => {
              const ver = (versions || []).find((x) => String(x.id) === v);
              if (ver) onTarget({ ...upd, versionId: ver.id, versionNumber: ver.versionNumber, type: ver.type, changelog: ver.changelog });
            }}
            maxHeight={300}
          />
        </span>
        <Button size="sm" variant="ghost" className={`up-log-btn ${open ? 'on' : ''}`} icon={open ? 'chevronUp' : 'chevronDown'} aria-expanded={open} onClick={onToggleLog}>
          {t('Cambios')}
        </Button>
      </div>
      {open ? <RowChangelog upd={chosen} /> : null}
    </>
  );
}

export default function UpdateProjectsDialog({ instance, kind, world, entries, onResolve }) {
  const app = useApp();
  const [backup, setBackup] = useState(() => Boolean(app.config && app.config.backupWorldsBeforeUpdate));
  const [checked, setChecked] = useState(() => new Set(entries.map((e) => e.item.fileName)));
  const [targets, setTargets] = useState({});
  // the changes stay closed until asked for: some are pages long
  const [openLog, setOpenLog] = useState('');
  const single = entries.length === 1;
  const [progress, setProgress] = useState(null);
  const all = checked.size === entries.length;
  const list = entries.filter((e) => checked.has(e.item.fileName));
  const toggle = (f, v) =>
    setChecked((s) => {
      const n = new Set(s);
      if (v) n.add(f);
      else n.delete(f);
      return n;
    });

  const run = async () => {
    if (Boolean(app.config && app.config.backupWorldsBeforeUpdate) !== backup) app.updateConfig({ backupWorldsBeforeUpdate: backup });
    try {
      onResolve(await runUpdates({ instance, kind, world, entries: list, targets, backup, onProgress: setProgress }));
    } catch (err) {
      setProgress(null);
      app.showError(err);
    }
  };

  return (
    <Modal
      className="update-projects"
      width={880}
      title={single ? t('Actualizar {name}', { name: entries[0].item.name }) : t('Actualizar proyectos')}
      onClose={() => !progress && onResolve(null)}
      footer={
        <>
          <span className="up-backup">
            <Checkbox checked={backup} disabled={Boolean(progress)} onChange={setBackup} label={t('Hacer copia de los mundos')} />
            <span className="up-backup-tip" tabIndex={0} role="note" data-tip={t('Una actualización puede dañar tus mundos. Las 3 últimas copias quedan en la carpeta backups del perfil.')} aria-label={t('Una actualización puede dañar tus mundos. Las 3 últimas copias quedan en la carpeta backups del perfil.')}>
              <Icon name="info" size={16} />
            </span>
          </span>
          <Button variant="ghost" icon="x" disabled={Boolean(progress)} onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" icon="download" loading={Boolean(progress)} disabled={!list.length} onClick={run}>
            {progress ? (progress.done < 0 ? t('Copiando mundos…') : t('Actualizando {i} de {n}…', { i: progress.done + 1, n: progress.total })) : list.length === 1 ? t('Actualizar 1 proyecto') : t('Actualizar {n} proyectos', { n: list.length })}
          </Button>
        </>
      }
    >
      <div className={`up-table ${single ? 'single' : ''}`}>
        <div className="up-head">
          {single ? null : <Checkbox name={t('Seleccionar')} checked={all} indeterminate={!all && checked.size > 0} onChange={(v) => setChecked(new Set(v ? entries.map((e) => e.item.fileName) : []))} />}
          <span>{t('Proyecto')}</span>
          <span className="up-head-ver">{t('Versión actual → nueva')}</span>
          <span />
        </div>
        <div className="up-body">
          {entries.map((e) => (
            <UpdateRow
              key={e.item.fileName}
              entry={e}
              instance={instance}
              kind={kind}
              world={world}
              checked={checked.has(e.item.fileName)}
              onCheck={(v) => toggle(e.item.fileName, v)}
              target={targets[e.item.fileName]}
              onTarget={(tg) => setTargets((m) => ({ ...m, [e.item.fileName]: tg }))}
              open={openLog === e.item.fileName}
              onToggleLog={() => setOpenLog((o) => (o === e.item.fileName ? '' : e.item.fileName))}
              single={single}
            />
          ))}
        </div>
      </div>
    </Modal>
  );
}
