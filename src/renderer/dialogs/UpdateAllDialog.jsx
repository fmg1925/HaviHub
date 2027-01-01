// "Actualizar los mods de todos los perfiles": the mods of every profile that have a newer
// version, looked for one profile at a time and updated together. Each profile
// gets a point in its history first (without it, it isn't touched). A mod that
// is pinned is left alone, as is a profile being played.
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Checkbox, Progress, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import InstanceImage from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { showInstallResult } from '../lib/actions.js';
import { runUpdates } from '../lib/updates.js';
import { t } from '../lib/i18n.js';

export default function UpdateAllDialog({ onResolve }) {
  const app = useApp();
  const [rows, setRows] = useState([]); // { inst, entries, errors }
  const [looked, setLooked] = useState(0);
  const [picked, setPicked] = useState(new Set());
  const [open, setOpen] = useState('');
  const [progress, setProgress] = useState(null); // { name, done, total }
  const stop = useRef(false);
  // (those with a loader: the others have no mods)
  const [list] = useState(() => app.instances.filter((i) => !i.broken && i.loader && !app.running.has(i.id)).sort((a, b) => (b.lastLaunch || 0) - (a.lastLaunch || 0)));
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const [n, inst] of list.entries()) {
        if (!alive) return;
        try {
          const { items } = await call('content.list', inst.id, 'mods');
          if (items.length) {
            const { updates, errors } = await call('content.checkUpdates', inst.id, 'mods');
            const entries = items.filter((m) => updates[m.fileName] && !m.locked).map((item) => ({ item, upd: updates[item.fileName] }));
            if (!alive) return;
            if (entries.length || Object.keys(errors || {}).length) setRows((r) => [...r, { inst, entries, failed: !entries.length }]);
            // (a modpack chooses its versions to go together: left out unless asked for)
            if (entries.length && !inst.managed) setPicked((p) => new Set(p).add(inst.id));
          }
        } catch {
          if (alive) setRows((r) => [...r, { inst, entries: [], failed: true }]);
        }
        if (alive) setLooked(n + 1);
      }
    })();
    return () => {
      alive = false;
      stop.current = true;
    };
  }, [list]);

  const looking = looked < list.length;
  const chosen = rows.filter((r) => picked.has(r.inst.id) && r.entries.length);
  const none = !looking && !rows.some((r) => r.entries.length); // nothing to update
  const mods = chosen.reduce((n, r) => n + r.entries.length, 0);
  const run = async () => {
    const out = { installed: [], skipped: [], blocked: [], failed: [] };
    let before = 0;
    for (const r of chosen) {
      if (stop.current) break;
      const at = (n) => setProgress({ name: r.inst.name, done: before + n, total: mods });
      at(0);
      try {
        // (opened since it was looked at: left as it is)
        if ((await call('instances.running')).includes(r.inst.id)) throw new Error(t('El perfil está abierto: cierra el juego antes.'));
        await call('history.beforeUpdate', r.inst.id);
        const one = await runUpdates({ instance: r.inst, kind: 'mods', entries: r.entries, backup: Boolean(app.config && app.config.backupWorldsBeforeUpdate), onProgress: (p) => at(Math.max(0, p.done)) });
        for (const k of Object.keys(out)) out[k].push(...one[k].map((x) => (typeof x.title === 'string' ? { ...x, title: `${r.inst.name} · ${x.title}` } : x)));
      } catch (e) {
        out.failed.push({ title: r.inst.name, reason: e.message });
      }
      before += r.entries.length;
    }
    onResolve(true);
    if (out.installed.length || out.failed.length || out.blocked.length) await showInstallResult(app, out, t('Actualización'), { updated: true });
  };
  return (
    <Modal
      title={t('Actualizar los mods de todos los perfiles')}
      icon="download"
      width={640}
      onClose={() => !progress && onResolve(null)}
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="ghost" onClick={() => (progress ? (stop.current = true) : onResolve(null))}>
            {progress ? t('Detener') : none ? t('Cerrar') : t('Cancelar')}
          </Button>
          {none ? null : (
            <Button variant="primary" icon="download" loading={Boolean(progress)} disabled={!mods || looking} onClick={run}>
              {mods === 1 ? t('Actualizar 1 mod') : t('Actualizar {n} mods', { n: mods })}
            </Button>
          )}
        </>
      }
    >
      {progress ? (
        <div className="ua-progress">
          <span role="status">{t('{name}: {i} de {n}', { name: progress.name, i: progress.done + 1, n: progress.total })}</span>
          <Progress value={progress.done / Math.max(1, progress.total)} />
        </div>
      ) : looking ? (
        <div className="ua-progress">
          <span role="status">{t('Buscando versiones nuevas ({i} de {n})…', { i: looked + 1, n: list.length })}</span>
          <Progress value={looked / Math.max(1, list.length)} />
        </div>
      ) : (
        <p className="muted ua-note">{!none ? t('Antes de tocar un perfil se guarda un punto en su historial, para volver atrás si algo falla.') : rows.length ? '' : t('Todos tus mods están al día.')}</p>
      )}
      <div className="ua-list">
        {rows.map((r) => (
          <div key={r.inst.id} className="ua-row">
            <div className="ua-line">
              {r.failed ? <span className="ua-gap" /> : <Checkbox name={r.inst.name} checked={picked.has(r.inst.id)} disabled={Boolean(progress)} onChange={(v) => setPicked((p) => { const n = new Set(p); if (v) n.add(r.inst.id); else n.delete(r.inst.id); return n; })} />}
              <InstanceImage instance={r.inst} size={36} />
              <span className="ua-name">
                <strong>{r.inst.name}</strong>
                <small className="muted">{r.failed ? t('No se pudieron revisar sus mods.') : r.inst.managed ? t('Es un modpack: mejor actualízalo entero desde su página.') : `${r.inst.loader.name} ${r.inst.mcVersion}`}</small>
              </span>
              {r.entries.length ? (
                <button type="button" className="ua-count" aria-expanded={open === r.inst.id} onClick={() => setOpen((o) => (o === r.inst.id ? '' : r.inst.id))}>
                  {r.entries.length === 1 ? t('1 mod') : t('{n} mods', { n: r.entries.length })}
                  <Icon name={open === r.inst.id ? 'chevronUp' : 'chevronDown'} size={16} />
                </button>
              ) : null}
            </div>
            {open === r.inst.id ? (
              <ul className="ua-mods">
                {r.entries.map((e) => (
                  <li key={e.item.fileName}>
                    <span>{e.item.name}</span>
                    <small className="muted">{`${e.item.version || (e.item.meta && e.item.meta.versionNumber) || '?'} → ${e.upd.versionNumber}`}</small>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
        {looking && !rows.length ? (
          <div className="center-spinner">
            <Spinner />
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
