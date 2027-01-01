// Import profiles from other launchers: CurseForge, Modrinth, Prism Launcher
// (also PolyMC / MultiMC), ATLauncher, the FTB App and Technic. First pick
// where from (one, two or all), then tick the profiles. The last three, used
// by fewer people, wait folded under "Otros launchers": what was found of
// them, and where to look for them, shows only once that is opened.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import Icon from '../components/Icon.jsx';
import { Button, Checkbox, Spinner, Progress } from '../components/ui.jsx';
import InstanceImage, { LoaderIcon } from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t, tm, getLocale } from '../lib/i18n.js';
import { formatSize, shownName } from '../lib/format.js';
import LaunchSettingsDialog from './LaunchSettingsDialog.jsx';
import BrandLogo, { BRAND_NAMES } from '../components/BrandLogo.jsx';

const KINDS = [
  { source: 'curseforge', name: 'CurseForge', icon: 'fire' },
  { source: 'modrinth', name: 'Modrinth', icon: 'package' },
  { source: 'prism', name: 'Prism Launcher', icon: 'prism' },
  { source: 'atlauncher', name: 'ATLauncher', icon: 'box', more: true },
  { source: 'ftb', name: 'FTB App', icon: 'anvil', more: true },
  { source: 'technic', name: 'Technic', icon: 'wrench', more: true },
];
const FOLDER_TITLE = {
  curseforge: () => t('Carpeta "Instances" de CurseForge'),
  modrinth: () => t('Carpeta de la app de Modrinth'),
  prism: () => t('Carpeta de datos de Prism Launcher'),
  atlauncher: () => t('Carpeta de ATLauncher'),
  ftb: () => t('Carpeta .ftba de la FTB App'),
  technic: () => t('Carpeta .technic de Technic'),
};
const keyOf = (s) => `${s.source}|${s.dir}`;
const isMore = (source) => Boolean((KINDS.find((k) => k.source === source) || {}).more);
const join = (list) => new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(list);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// One thing that can come along with the profiles: what it is, what exactly
// (names, how many), and whether it comes. tone 'warn': it changes the other
// launcher (moving the profiles out of it)
function OptionTile({ icon, title, detail, on, onChange, tone = '' }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className={`import-tile ${on ? 'on' : ''} ${tone}`} onClick={() => onChange(!on)} title={detail}>
      <span className="import-tile-icon">
        <Icon name={tone === 'warn' && on ? 'alert' : icon} size={20} />
      </span>
      <span className="import-tile-text">
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <span className={`checkbox-box ${on ? 'checked' : ''}`} aria-hidden="true">
        {on ? <Icon name="check" size={14} stroke={3} /> : null}
      </span>
    </button>
  );
}

function SourceCard({ s, on, onToggle, onPick, compact = false }) {
  const kind = KINDS.find((k) => k.source === s.source);
  const usable = Boolean(s.dir) && !s.shared && !s.error;
  return (
    <div className={`src-card src-${s.source} ${compact ? 'compact' : ''} ${on ? 'on' : ''} ${usable ? '' : 'off'}`} onClick={() => (usable ? onToggle(!on) : onPick())}>
      <span className="src-card-logo">{BRAND_NAMES[s.source] ? <BrandLogo brand={s.source} size={compact ? 24 : 32} /> : <Icon name={kind.icon} size={compact ? 20 : 26} />}</span>
      <span className="src-card-main">
        <strong>{s.label || kind.name}</strong>
        <small>
          {s.shared
            ? t('Ya compartes sus perfiles con Havi Hub')
            : s.error
              ? tm(s.error)
              : !s.dir
                ? t('No se encontró en este equipo')
                : s.count == null
                  ? t('Carpeta elegida')
                  : s.count === 1
                    ? t('1 perfil')
                    : t('{n} perfiles', { n: s.count })}
        </small>
        {s.dir ? (
          <small className="src-card-path" title={s.dir}>
            {s.dir}
          </small>
        ) : null}
      </span>
      {usable ? (
        <span className="src-card-check" onClick={(e) => e.stopPropagation()}>
          <Checkbox name={s.label || kind.name} checked={on} onChange={onToggle} />
        </span>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          icon="folder"
          onClick={(e) => {
            e.stopPropagation();
            onPick();
          }}
        >
          {t('Buscar carpeta…')}
        </Button>
      )}
    </div>
  );
}

// ATLauncher, the FTB App and Technic, folded: their logos and, when some of
// their profiles were found, how many. Opened, each one as a smaller card.
function OtherLaunchers({ kinds, sources, picked, setPicked, pickFolder, open, setOpen }) {
  const found = sources.filter((s) => s.dir && !s.error && s.count).reduce((n, s) => n + s.count, 0);
  const chosen = sources.filter((s) => picked.has(keyOf(s))).length;
  const box = useRef(null);
  // opened: brought into view (the dialog scrolls when it is taller than the window)
  useEffect(() => {
    if (open && box.current) box.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);
  if (!kinds.length) return null;
  return (
    <div ref={box} className={`src-others ${open ? 'open' : ''}`}>
      <button type="button" className="src-others-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="src-others-logos" aria-hidden="true">
          {kinds.map((k) => (
            <span key={k.source} className={`src-mini src-${k.source}`}>
              <BrandLogo brand={k.source} size={15} title="" />
            </span>
          ))}
        </span>
        <span className="src-others-text">
          <strong>{t('Otros launchers')}</strong>
          <small>{join(kinds.map((k) => k.name))}</small>
        </span>
        {chosen ? (
          <span className="src-others-badge on">{chosen === 1 ? t('1 elegido') : t('{n} elegidos', { n: chosen })}</span>
        ) : found ? (
          <span className="src-others-badge">{found === 1 ? t('1 perfil encontrado') : t('{n} perfiles encontrados', { n: found })}</span>
        ) : null}
        <Icon name="chevronDown" size={18} className="src-others-chev" />
      </button>
      {open ? (
        <div className="src-others-body">
          {sources.map((s) => (
            <SourceCard
              key={keyOf(s) || s.source}
              s={s}
              compact
              on={picked.has(keyOf(s))}
              onPick={() => pickFolder(s.source)}
              onToggle={(v) =>
                setPicked((ps) => {
                  const n = new Set(ps);
                  if (v) n.add(keyOf(s));
                  else n.delete(keyOf(s));
                  return n;
                })
              }
            />
          ))}
          <div className="src-more quiet">
            {kinds
              .filter((k) => sources.some((s) => s.source === k.source && s.dir))
              .map((k) => (
                <button key={k.source} className="link-btn" onClick={() => pickFolder(k.source)}>
                  {t('¿Tu {name} está en otra carpeta?', { name: k.name })}
                </button>
              ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function ImportLaunchersDialog({ onResolve, only = null }) {
  const app = useApp();
  const [sources, setSources] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [step, setStep] = useState('pick');
  const [lists, setLists] = useState({});
  const [selected, setSelected] = useState({});
  const [sizes, setSizes] = useState({});
  const [opts, setOpts] = useState({ groups: true, accounts: true, skins: true, globals: true, shared: true, move: false });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [othersOpen, setOthersOpen] = useState(false);
  const task = app.tasks.find((x) => x.kind === 'import' && x.status === 'running');
  const kinds = only ? KINDS.filter((k) => only.includes(k.source)) : KINDS;

  useEffect(() => {
    call('import.detectAll')
      .then((d) => {
        const list = [];
        for (const k of kinds) {
          const found = k.source === 'prism' ? (d.prism || []).map((p) => ({ source: 'prism', dir: p.dataDir, label: p.label, count: p.count, shared: p.shared })) : (d[k.source] || []).map((x) => ({ source: k.source, dir: x.dir, label: k.name, count: x.count, error: x.error }));
          const legacy = k.source === 'prism' && app.config && app.config.legacyPrismDir;
          if (legacy && !found.some((f) => f.dir.toLowerCase() === legacy.toLowerCase())) found.unshift({ source: 'prism', dir: legacy, label: 'Prism Launcher', count: null });
          list.push(...(found.length ? found : [{ source: k.source, dir: '', label: k.name }]));
        }
        setSources(list);
        // (what is folded under "Otros launchers" is ticked by the person)
        setPicked(new Set(list.filter((s) => s.dir && !s.shared && !s.error && s.count && !isMore(s.source)).map(keyOf)));
      })
      .catch((e) => {
        setSources(kinds.map((k) => ({ source: k.source, dir: '', label: k.name })));
        setError(e.message);
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per dialog: what the person ticked stays

  // how much each profile takes, asked apart: it can take a while
  const sizesFor = (s, d) =>
    call('import.sizesFrom', s.source, s.dir, d.instances.map((i) => i.id))
      .catch(() => ({}))
      .then((z) => setSizes((m) => ({ ...m, [keyOf(s)]: z || {} })));

  const pickFolder = async (source) => {
    const p = await call('app.pickFolder', { title: FOLDER_TITLE[source]() });
    if (!p) return;
    try {
      const d = await call('import.listFrom', source, p);
      const s = { source, dir: d.dataDir, label: KINDS.find((k) => k.source === source).name, count: d.instances.length };
      setSources((l) => [...l.filter((x) => !(x.source === source && !x.dir) && keyOf(x) !== keyOf(s)), s]);
      setPicked((ps) => new Set(ps).add(keyOf(s)));
      if (isMore(source)) setOthersOpen(true);
      setLists((m) => ({ ...m, [keyOf(s)]: d }));
      setSelected((m) => ({ ...m, [keyOf(s)]: new Set(d.instances.filter((i) => !i.exists).map((i) => i.id)) }));
      sizesFor(s, d);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  };

  const chosen = useMemo(() => (sources || []).filter((s) => picked.has(keyOf(s))), [sources, picked]);

  const goList = () => {
    setStep('list');
    for (const s of chosen) {
      const k = keyOf(s);
      if (lists[k]) continue;
      call('import.listFrom', s.source, s.dir)
        .then((d) => {
          setLists((m) => ({ ...m, [k]: d }));
          setSelected((m) => ({ ...m, [k]: new Set(d.instances.filter((i) => !i.exists).map((i) => i.id)) }));
          sizesFor(s, d);
        })
        .catch((e) => setLists((m) => ({ ...m, [k]: { error: e.message, instances: [] } })));
    }
  };

  const setOne = (k, id, v) =>
    setSelected((m) => {
      const n = new Set(m[k] || []);
      if (v) n.add(id);
      else n.delete(id);
      return { ...m, [k]: n };
    });

  const count = chosen.reduce((n, s) => n + ((selected[keyOf(s)] && selected[keyOf(s)].size) || 0), 0);
  const total = chosen.reduce((n, s) => n + [...(selected[keyOf(s)] || [])].reduce((a, id) => a + ((sizes[keyOf(s)] || {})[id] || 0), 0), 0);
  const hasPrism = chosen.some((s) => s.source === 'prism');
  const prismData = chosen.filter((s) => s.source === 'prism').map((s) => lists[keyOf(s)]).filter(Boolean);
  const prismAccounts = prismData.flatMap((d) => d.accounts || []);
  const prismSkins = prismData.reduce((n, d) => n + (d.skins || 0), 0);
  // the settings that would change, named as the person knows them
  const prismSettings = [...new Set(prismData.flatMap((d) => d.settings || []))];
  const settingNames = { java: t('Java'), memory: t('memoria'), args: t('argumentos'), env: t('variables de entorno'), commands: t('comandos'), other: t('otros ajustes') };
  // the groups of the ticked profiles: none, no option to keep them
  const groupNames = [...new Set(chosen.flatMap((s) => ((lists[keyOf(s)] || {}).instances || []).filter((i) => i.group && (selected[keyOf(s)] || new Set()).has(i.id)).map((i) => i.group)))];
  const loading = step === 'list' && chosen.some((s) => !lists[keyOf(s)]);

  const run = async () => {
    setRunning(true);
    const done = [];
    const failed = [];
    try {
      for (const s of chosen) {
        const ids = [...(selected[keyOf(s)] || [])];
        if (!ids.length) continue;
        // an option that wasn't shown brings nothing
        const d = lists[keyOf(s)] || {};
        const what = { source: s.source, srcDir: s.dir, ids, ...opts, accounts: opts.accounts && Boolean((d.accounts || []).length), skins: opts.skins && Boolean(d.skins), globals: opts.globals && Boolean((d.settings || []).length), move: s.source === 'prism' && opts.move };
        let r = await call('import.runFrom', what);
        // its own commands and the like: the person sees them and chooses
        if (r && r.confirm === 'launchSettings') {
          const choice = await app.openDialog(LaunchSettingsDialog, { file: s.label, settings: r.settings });
          if (!choice) continue;
          r = await call('import.runFrom', { ...what, launchSettings: choice });
        }
        done.push(...r.imported);
        failed.push(...(r.failed || []));
      }
      if (!done.length && !failed.length) return setRunning(false); // (the person said no: back to the list)
      await Promise.all([app.refreshInstances(), app.refreshAccounts()]);
      if (failed.length) {
        const list = failed.map((f) => (f.error ? `${f.id}: ${tm(f.error)}` : f.id)).join(', ');
        app.toast(failed.length === 1 ? t('1 perfil no se pudo importar: {list}', { list }) : t('{n} perfiles no se pudieron importar: {list}', { n: failed.length, list }), { type: 'error', duration: 12000 });
      }
      if (done.length) app.toast(done.length === 1 ? t('Listo: 1 perfil importado') : t('Listo: {n} perfiles importados', { n: done.length }), { type: 'success' });
      onResolve({ imported: done, failed });
    } catch (e) {
      app.showError(e);
      setRunning(false);
    }
  };

  const close = () => {
    if (running) return;
    onResolve(null);
  };

  const footer =
    step === 'pick' ? (
      <>
        <span className="muted import-total">{!chosen.length ? '' : chosen.length === 1 ? t('1 launcher elegido') : t('{n} launchers elegidos', { n: chosen.length })}</span>
        <span className="spacer" />
        <Button variant="ghost" onClick={close}>
          {t('Cancelar')}
        </Button>
        <Button variant="primary" iconRight="chevronRight" disabled={!chosen.length} onClick={goList}>
          {t('Elegir perfiles')}
        </Button>
      </>
    ) : (
      <>
        <span className="muted import-total">
          {count === 1 ? t('1 perfil seleccionado') : t('{n} perfiles seleccionados', { n: count })}
          {total ? ` · ${formatSize(total)}` : ''}
        </span>
        <span className="spacer" />
        <Button variant="ghost" onClick={() => setStep('pick')} disabled={running}>
          {t('Atrás')}
        </Button>
        <Button variant="primary" icon="import" disabled={!count || running || loading} loading={running} onClick={run}>
          {count === 1 ? (opts.move && hasPrism ? t('Mover 1 perfil') : t('Importar 1 perfil')) : opts.move && hasPrism ? t('Mover {n} perfiles', { n: count }) : t('Importar {n} perfiles', { n: count })}
        </Button>
      </>
    );

  return (
    <Modal title={t('Importar desde otro launcher')} icon="import" onClose={close} closeOnBackdrop={false} width={800} className="import-dialog launchers-dialog" footer={footer}>
      {step === 'pick' ? (
        <>
          <p className="import-intro">{t('Puedes marcar varios.')}</p>
          {sources === null ? (
            <div className="center-spinner">
              <Spinner />
            </div>
          ) : (
            <div className="src-cards">
              {sources
                .filter((s) => !isMore(s.source))
                .map((s) => (
                  <SourceCard
                    key={keyOf(s) || s.source}
                    s={s}
                    on={picked.has(keyOf(s))}
                    onPick={() => pickFolder(s.source)}
                    onToggle={(v) =>
                      setPicked((ps) => {
                        const n = new Set(ps);
                        if (v) n.add(keyOf(s));
                        else n.delete(keyOf(s));
                        return n;
                      })
                    }
                  />
                ))}
            </div>
          )}
          {error ? <div className="form-error">{error}</div> : null}
          <div className="src-more">
            {kinds
              .filter((k) => !k.more && (sources || []).some((s) => s.source === k.source && s.dir)) // (one not found has its own button)
              .map((k) => (
                <button key={k.source} className="link-btn" onClick={() => pickFolder(k.source)}>
                  {t('¿Tu {name} está en otra carpeta?', { name: k.name })}
                </button>
              ))}
          </div>
          {sources ? <OtherLaunchers kinds={kinds.filter((k) => k.more)} sources={sources.filter((s) => isMore(s.source))} picked={picked} setPicked={setPicked} pickFolder={pickFolder} open={othersOpen} setOpen={setOthersOpen} /> : null}
        </>
      ) : (
        <>
          <div className="import-list launchers-list">
            {chosen.map((s) => {
              const k = keyOf(s);
              const d = lists[k];
              const sel = selected[k] || new Set();
              const ids = d ? d.instances.map((i) => i.id) : [];
              const all = ids.length > 0 && ids.every((id) => sel.has(id));
              return (
                <div key={k} className="import-group">
                  <div className={`import-source-head src-${s.source}`}>
                    <span className="src-card-logo small">
                      <BrandLogo brand={s.source} size={20} />
                    </span>
                    <strong>{s.label}</strong>
                    {d && !d.error ? <Checkbox checked={all} indeterminate={!all && sel.size > 0} onChange={(v) => setSelected((m) => ({ ...m, [k]: new Set(v ? ids : []) }))} label={t('Todos ({n})', { n: ids.length })} /> : null}
                  </div>
                  {!d ? (
                    <div className="center-spinner">
                      <Spinner size={22} />
                    </div>
                  ) : d.error ? (
                    <div className="form-error">{tm(d.error)}</div>
                  ) : !d.instances.length ? (
                    <div className="muted import-empty">{t('No hay perfiles aquí.')}</div>
                  ) : (
                    d.instances.map((i) => (
                      <div key={i.id} className={`import-row ${sel.has(i.id) ? 'on' : ''}`} onClick={() => setOne(k, i.id, !sel.has(i.id))}>
                        <Checkbox name={i.name} checked={sel.has(i.id)} onChange={(v) => setOne(k, i.id, v)} />
                        <InstanceImage instance={i} size={40} />
                        <span className="import-row-main">
                          <strong>{i.name}</strong>
                          <small className="muted">
                            <LoaderIcon loader={i.loader} size={13} /> {i.loader ? i.loader.name : 'Vanilla'} · {i.mcVersion || '?'}
                            {i.group ? ` · ${i.group}` : ''}
                            {i.incomplete ? ` · ${t('la instalación no terminó en ese launcher')}` : ''}
                            {i.exists ? ` · ${t('ya tienes uno con ese nombre: se importará como copia')}` : ''}
                          </small>
                        </span>
                        <span className="muted import-size">{!sizes[k] ? <Spinner size={14} /> : sizes[k][i.id] != null ? formatSize(sizes[k][i.id]) : '—'}</span>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
          {/* what else comes along, one tile each; only what there is to bring */}
          <div className="import-options" role="group" aria-label={t('Qué más traer')}>
            <span className="import-options-title">{t('Qué más traer')}</span>
            <div className="import-tiles">
              {groupNames.length ? <OptionTile icon="groupGrid" title={t('Grupos')} detail={join(groupNames)} on={opts.groups} onChange={(v) => setOpts((o) => ({ ...o, groups: v }))} /> : null}
              {prismAccounts.length ? <OptionTile icon="users" title={t('Cuentas')} detail={join(prismAccounts.map((a) => shownName(a, app.config)))} on={opts.accounts} onChange={(v) => setOpts((o) => ({ ...o, accounts: v }))} /> : null}
              {prismSkins ? <OptionTile icon="shirt" title={t('Skins')} detail={prismSkins === 1 ? t('1 skin') : t('{n} skins', { n: prismSkins })} on={opts.skins} onChange={(v) => setOpts((o) => ({ ...o, skins: v }))} /> : null}
              {prismSettings.length ? <OptionTile icon="sliders" title={t('Ajustes')} detail={capital(join(prismSettings.map((g) => settingNames[g])))} on={opts.globals} onChange={(v) => setOpts((o) => ({ ...o, globals: v }))} /> : null}
              <OptionTile icon="zap" title={t('Archivos del juego')} detail={t('Reusa lo descargado: abre más rápido')} on={opts.shared} onChange={(v) => setOpts((o) => ({ ...o, shared: v }))} />
              {hasPrism ? <OptionTile icon="swap" tone="warn" title={t('Mover en vez de copiar')} detail={t('Más rápido; salen de Prism Launcher')} on={opts.move} onChange={(v) => setOpts((o) => ({ ...o, move: v }))} /> : null}
            </div>
          </div>
        </>
      )}
      {running && task ? (
        <div className="import-progress">
          <Progress value={task.progress} indeterminate={!task.progress} />
          <small className="muted">
            {tm(task.title, task.titleText)} · {tm(task.detail, task.detailText)}
          </small>
        </div>
      ) : null}
    </Modal>
  );
}
