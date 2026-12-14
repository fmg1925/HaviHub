// Performance: measure this profile in its own game (FPS, tick time, memory,
// CPU) and compare runs: modpacks, mods, Java versions, settings. The results
// stay on this computer (src/main/app/bench.js).
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Empty, Field, IconButton, Input, Pills, Progress, Spinner } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { formatDateTime } from '../../lib/format.js';
import LabPanel from './LabPanel.jsx';
import { LaunchSettingsCard } from '../../components/LaunchSettings.jsx';

const PHASES = {
  starting: () => t('Abriendo el juego…'),
  'waiting-game': () => t('Esperando a que cargue Minecraft…'),
  'waiting-world': (s) => (!s.world ? t('Entra en un mundo de un jugador para empezar a medir.') : s.world.quickPlay ? t('Minecraft abre el mundo de prueba por sí solo. No toques nada.') : t('Abre el mundo «{name}» en Un jugador; la prueba empieza sola.', { name: s.world.name })),
  'waiting-start': () => t('Pulsa «Empezar ahora» cuando estés listo.'),
  warmup: () => t('Calentando: el juego se asienta antes de medir.'),
  measuring: () => t('Midiendo… No toques nada o haz siempre lo mismo para poder comparar.'),
  done: () => t('Guardando los resultados…'),
  closing: () => t('Cerrando el juego y borrando el mundo de prueba…'),
  error: () => t('La medición falló.'),
};

const END = {
  complete: () => t('Completa'),
  stopped: () => t('Detenida'),
  'left-world': () => t('Saliste del mundo'),
  'game-closed': () => t('Juego cerrado'),
  crashed: () => t('Se cerró por un error'),
};

// The test a result was measured with: the standard one (a fixed world) or a
// free one (whatever the player did). Results from before the standard test
// are free ones
const scenarioOf = (r) => (r.scenario === 'standard' ? `standard-${r.scenarioVersion || 1}` : 'free');
const scenarioName = (r) => (r.scenario === 'standard' ? t('Estándar') : t('Libre'));

// A repeated standard test: its complete runs, averaged, with the spread
// (sample standard deviation) of each number
const SERIES_STATS = ['fps.avg', 'fps.low1', 'fps.low5', 'fps.median', 'fps.min', 'fps.max', 'mspt.avg', 'mspt.p95', 'mspt.max', 'tps.avg', 'tps.min', 'heap.avg', 'heap.max', 'gc.timePct', 'cpu.avg', 'seconds'];
const at = (o, p) => p.split('.').reduce((v, k) => (v === null || v === undefined ? undefined : v[k]), o);
const put = (o, p, v) => {
  const ks = p.split('.');
  let x = o;
  for (const k of ks.slice(0, -1)) x = x[k] = x[k] || {};
  x[ks[ks.length - 1]] = v;
};
function seriesGroups(results) {
  const groups = new Map();
  for (const r of results || []) {
    if (!r.repeat || !r.repeat.id || r.end !== 'complete' || !r.stats) continue;
    if (!groups.has(r.repeat.id)) groups.set(r.repeat.id, []);
    groups.get(r.repeat.id).push(r);
  }
  for (const [id, l] of groups) if (l.length < 2) groups.delete(id);
  return groups;
}
function seriesResult(id, members) {
  const l = [...members].sort((a, b) => a.repeat.index - b.repeat.index);
  const stats = {};
  const spread = {};
  for (const p of SERIES_STATS) {
    const v = l.map((r) => at(r.stats, p)).filter((x) => Number.isFinite(x));
    if (!v.length) continue;
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    put(stats, p, mean);
    put(spread, p, v.length > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1)) : 0);
  }
  const first = l[0];
  return { ...first, run: `series:${id}`, synthetic: true, count: l.length, label: first.label, stats, spread, end: 'complete' };
}

const num = (v, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
const java = (r) => r.java || (r.header && r.header['java.version']) || '?';

export default function BenchTab({ instance, lab }) {
  const app = useApp();
  const [available, setAvailable] = useState(true);
  const [status, setStatus] = useState(null);
  const [results, setResults] = useState(null);
  const [scope, setScope] = useState('profile');
  const [scenario, setScenario] = useState('standard');
  const [repeat, setRepeat] = useState(false);
  const [mode, setMode] = useState('auto');
  const [warmup, setWarmup] = useState(10);
  const [length, setLength] = useState(60);
  const [label, setLabel] = useState('');
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState([]);
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    call('bench.list')
      .then(setResults)
      .catch(() => setResults([]));
  }, []);

  useEffect(() => {
    call('bench.available').then(setAvailable).catch(() => setAvailable(false));
    call('bench.status')
      .then((s) => setStatus(s && s.internal ? null : s))
      .catch(() => {});
    load();
    const off1 = on('bench:status', (s) => {
      // (Havi Hub's own tests, app/lab.js, show in their panel)
      if (s && s.internal) return setStatus(null);
      if (s && s.phase === 'finished') {
        setStatus(null);
        if (s.reason === 'repeat-failed') app.toast(t('La siguiente prueba de la serie no pudo empezar: {error}', { error: s.error || '?' }), { type: 'error' });
        else if (s.saved && s.reason === 'crashed') app.toast(t('El juego se cerró por un error. La medición se guardó con el error.'), { type: 'error' });
        else if (s.saved) app.toast(s.repeat && s.repeat.total > 1 ? t('Serie guardada.') : t('Medición guardada.'), { type: 'success' });
        else if (s.reason !== 'cancelled') app.toast(s.agent ? t('La medición terminó sin datos: el juego se cerró o saliste del mundo antes de empezar a medir.') : t('El juego se cerró antes de que el medidor arrancara. Si había otro juego abierto, ciérralo y vuelve a intentarlo. El medidor necesita Java 9 o más nuevo.'), { type: 'error' });
      } else setStatus(s);
    });
    const off2 = on('bench:changed', load);
    return () => {
      off1();
      off2();
    };
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (results || []).filter((r) => scope === 'all' || r.profileId === instance.id), [results, scope, instance.id]);
  const groups = useMemo(() => seriesGroups(results), [results]);
  const chosen = picked.map((run) => (run.startsWith('series:') ? (groups.has(run.slice(7)) ? seriesResult(run.slice(7), groups.get(run.slice(7))) : null) : (results || []).find((r) => r.run === run))).filter(Boolean);
  const toggle = (run) => (v) => setPicked((p) => (v ? [...p, run] : p.filter((x) => x !== run)));

  const start = async () => {
    setStarting(true);
    try {
      setStatus(await call('bench.start', instance.id, { scenario, mode, warmup, length, label: label.trim(), repeat: scenario === 'standard' && repeat ? 3 : 1 }));
    } catch (e) {
      app.showError(e);
    } finally {
      setStarting(false);
    }
  };

  const remove = async (r) => {
    const ok = await app.confirm({ title: t('Eliminar resultado'), message: r.label || formatDateTime(r.startedAt), confirmLabel: t('Eliminar'), danger: true });
    if (!ok) return;
    await call('bench.remove', r.run).catch(app.showError);
    setPicked((p) => p.filter((x) => x !== r.run));
  };

  // a run, or every run of a series (r.members), gets the name typed
  const rename = async (r) => {
    const name = await app.prompt({ title: t('Renombrar medición'), label: t('Nombre'), value: r.label || '', placeholder: formatDateTime(r.startedAt), maxLength: 80, confirmLabel: t('Renombrar') });
    if (name === null || name === undefined) return;
    await call('bench.rename', r.members ? r.members : r.run, name).catch(app.showError);
  };

  const mine = status && status.id === instance.id;
  const busy = Boolean(status) && !mine;

  return (
    <div className="bench-tab">
      {mine ? (
        <RunPanel status={status} />
      ) : (
        <section className="bench-card">
          <h3>
            <Icon name="zap" size={20} /> {t('Medir rendimiento')}
          </h3>
          <p className="bench-text">{t('Havi Hub abre este perfil y mide los FPS, el tiempo de tick (TPS) del mundo, la memoria y la CPU segundo a segundo. Guarda también la versión de Java, los mods y sus versiones, los ajustes de video y los datos de este PC, para comparar. Todo queda en este equipo.')}</p>
          <Field label={t('Prueba')}>
            <Pills
              value={scenario}
              onChange={setScenario}
              options={[
                { value: 'standard', label: t('Estándar') },
                { value: 'free', label: t('Libre') },
              ]}
            />
          </Field>
          {scenario === 'standard' ? (
            <>
              <p className="bench-text">{t('Havi Hub crea un mundo de prueba, siempre el mismo: la misma semilla, de día y sin lluvia. La cámara vuela en modo espectador hacia el este por la misma ruta en cada prueba, sobre tierra (bosques, llanuras y colinas) y generando terreno nuevo todo el tiempo. Arriba, fuera de la vista, un corral con 150 animales le da al servidor el mismo trabajo cada vez. Calienta 10 s y mide 60 s; después cierra el juego y borra el mundo. Así las mediciones de distintos perfiles, Javas o equipos se pueden comparar.')}</p>
              <p className="bench-note">{t('No toques el ratón ni el teclado ni cambies de ventana durante la prueba. Los mods que cambian la generación del mundo cambian también el terreno.')}</p>
              <Checkbox checked={repeat} onChange={setRepeat} label={t('Repetir 3 veces y dar la media (unos 5 minutos)')} />
            </>
          ) : (
            <>
              <p className="bench-note">{t('Mide lo que hagas tú en el juego. Solo sirve para comparar si haces siempre lo mismo.')}</p>
              <Field label={t('Empezar')} hint={t('Automático: empieza al entrar en un mundo de un jugador y para si sales. Manual: tú decides cuándo; sirve también en servidores (solo FPS).')}>
                <Pills
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'auto', label: t('Al entrar en un mundo') },
                    { value: 'manual', label: t('Cuando yo diga') },
                  ]}
                />
              </Field>
              <Field label={t('Calentamiento')} hint={t('Segundos sin medir antes de empezar: el mundo termina de cargar y Java de optimizar.')}>
                <Pills value={warmup} onChange={setWarmup} options={[0, 10, 30].map((v) => ({ value: v, label: `${v} s` }))} />
              </Field>
              <Field label={t('Duración')}>
                <Pills value={length} onChange={setLength} options={[5, 30, 60, 120, 300].map((v) => ({ value: v, label: v < 60 ? `${v} s` : `${v / 60} min` }))} />
              </Field>
            </>
          )}
          <p className="bench-note">{t('Mientras mide, el juego va sin límite de FPS ni VSync, y los mods que bajan los FPS en segundo plano (Dynamic FPS, FPS Reducer) quedan en pausa. Al terminar, todo vuelve a estar como antes.')}</p>
          <Field label={t('Nombre')} hint={t('Para reconocerla al comparar, por ejemplo «GraalVM 25» o «sin Sodium».')}>
            <Input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder={t('Opcional')} />
          </Field>
          <div className="bench-actions">
            <Button variant="primary" icon="play" loading={starting} disabled={!available || busy || starting} onClick={start}>
              {t('Medir')}
            </Button>
            <span className="bench-note">{!available ? t('Esta versión de Havi Hub no trae el medidor de rendimiento.') : busy ? t('Hay otra medición en curso ({name}).', { name: status.name }) : t('Cierra los demás juegos antes de empezar.')}</span>
          </div>
        </section>
      )}

      <LaunchSettingsCard instance={instance} disabled={mine} />

      <LabPanel instance={instance} focus={lab} />

      <section className="bench-card">
        <div className="bench-head">
          <h3>
            <Icon name="history" size={20} /> {t('Resultados')}
          </h3>
          <Pills
            value={scope}
            onChange={setScope}
            options={[
              { value: 'profile', label: t('Este perfil') },
              { value: 'all', label: t('Todos los perfiles') },
            ]}
          />
          <IconButton icon="folderOpen" title={t('Abrir carpeta')} onClick={() => call('bench.openFolder').catch(app.showError)} />
        </div>
        {results === null ? (
          <Spinner />
        ) : !shown.length ? (
          <Empty icon="zap" title={t('Sin mediciones')} text={t('Las mediciones de rendimiento aparecen aquí.')} />
        ) : (
          <table className="bench-table">
            <thead>
              <tr>
                <th />
                <th>{t('Medición')}</th>
                <th>Java</th>
                <th title={t('FPS medios')}>FPS</th>
                <th title={t('El 1% de los segundos más lentos')}>{t('1% bajo')}</th>
                <th title={t('Milisegundos por tick del mundo (50 = 20 TPS)')}>MSPT</th>
                <th>TPS</th>
                <th>{t('Mods')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => {
                const id = r.repeat && r.repeat.id;
                const head = id && groups.has(id) && !shown.slice(0, i).some((x) => x.repeat && x.repeat.id === id);
                return (
                  <Fragment key={r.run}>
                    {head ? <SeriesRow r={seriesResult(id, groups.get(id))} checked={picked.includes(`series:${id}`)} onCheck={toggle(`series:${id}`)} onRename={() => rename({ ...seriesResult(id, groups.get(id)), members: groups.get(id).map((x) => x.run) })} showProfile={scope === 'all'} /> : null}
                    <ResultRow r={r} checked={picked.includes(r.run)} onCheck={toggle(r.run)} open={open === r.run} onOpen={() => setOpen(open === r.run ? null : r.run)} onRename={() => rename(r)} onRemove={() => remove(r)} showProfile={scope === 'all'} />
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {chosen.length >= 2 ? <Compare runs={chosen} onClear={() => setPicked([])} /> : shown.length >= 2 ? <p className="bench-note">{t('Marca dos o más mediciones para compararlas.')}</p> : null}
    </div>
  );
}

function RunPanel({ status }) {
  const s = status;
  // (a status without its length, from an older Havi Hub: no "undefined")
  const length = Number.isFinite(s.length) ? s.length : null;
  const total = (s.phase === 'warmup' ? s.warmup : length) || 0;
  const value = s.phase === 'warmup' || s.phase === 'measuring' ? Math.max(0, Math.min(1, (total - (s.left || 0)) / Math.max(1, total))) : 0;
  const phase = PHASES[s.phase] ? PHASES[s.phase](s) : t('Esperando a que cargue Minecraft…');
  return (
    <section className="bench-card bench-run">
      <h3>
        <Icon name="zap" size={20} /> {t('Midiendo {name}', { name: s.name })}
        {s.scenario ? <span className="bench-tag">{scenarioName(s)}</span> : null}
        {s.repeat ? <span className="bench-tag">{t('Prueba {i} de {n}', { i: s.repeat.index, n: s.repeat.total })}</span> : null}
      </h3>
      <p className="bench-text">{phase}</p>
      {s.note === 'no-game' ? <p className="bench-note bench-warn">{t('El medidor arrancó pero no encuentra el juego. Si Minecraft ya está abierto, el medidor no sabe leer esta versión: cancela la prueba.')}</p> : null}
      {s.note === 'no-agent' ? <p className="bench-note bench-warn">{t('El medidor todavía no arrancó. Necesita Java 9 o más nuevo: si este perfil usa Java 8, elige otra Java en sus ajustes.')}</p> : null}
      <Progress value={value} indeterminate={!['warmup', 'measuring'].includes(s.phase)} />
      <div className="bench-live">
        <Stat label="FPS" value={s.fps === null || s.fps === undefined || s.fps < 0 ? '—' : s.fps} />
        <Stat label="MSPT" value={s.mspt === null || s.mspt === undefined ? '—' : num(s.mspt, 1)} />
        <Stat label={t('Medido')} value={length === null ? `${s.seconds || 0} s` : `${s.seconds || 0} / ${length} s`} />
        {s.phase === 'warmup' || s.phase === 'measuring' ? <Stat label={t('Quedan')} value={`${s.left || 0} s`} /> : null}
      </div>
      <div className="bench-actions">
        {s.mode === 'manual' && (s.phase === 'waiting-start' || s.phase === 'waiting-world') ? (
          <Button variant="primary" icon="play" onClick={() => call('bench.control', 'start')}>
            {t('Empezar ahora')}
          </Button>
        ) : null}
        {s.phase !== 'closing' ? (
          <Button icon="stop" onClick={() => call('bench.control', 'stop')}>
            {s.phase === 'measuring' ? (s.repeat && s.repeat.index < s.repeat.total ? t('Terminar y no repetir') : t('Terminar y guardar')) : t('Cancelar')}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function Stat({ label, value }) {
  return (
    <div className="bench-stat">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

function ResultRow({ r, checked, onCheck, open, onOpen, onRename, onRemove, showProfile }) {
  const s = r.stats || {};
  const name = (r.context && r.context.profile && r.context.profile.name) || '';
  return (
    <>
      <tr className={open ? 'open' : ''}>
        <td>
          <Checkbox checked={checked} onChange={onCheck} />
        </td>
        <td className="bench-name" onClick={onOpen}>
          <b>
            {r.label || formatDateTime(r.startedAt)} <span className="bench-tag">{scenarioName(r)}</span>
          </b>
          <small>
            {showProfile ? `${name} · ` : ''}
            {r.label ? `${formatDateTime(r.startedAt)} · ` : ''}
            {r.repeat ? `${t('Prueba {i} de {n}', { i: r.repeat.index, n: r.repeat.total })} · ` : ''}
            {s.seconds || 0} s{r.end && r.end !== 'complete' ? ` · ${END[r.end] ? END[r.end]() : r.end}` : ''}
          </small>
        </td>
        <td>{java(r)}</td>
        <td>{num(s.fps && s.fps.avg)}</td>
        <td>{num(s.fps && s.fps.low1)}</td>
        <td>{num(s.mspt && s.mspt.avg, 1)}</td>
        <td>{num(s.tps && s.tps.avg, 1)}</td>
        <td>{r.context && r.context.mods ? r.context.mods.length : '—'}</td>
        <td className="bench-row-actions">
          <IconButton icon={open ? 'chevronUp' : 'chevronDown'} title={t('Detalles')} onClick={onOpen} />
          <IconButton icon="edit" title={t('Renombrar')} onClick={onRename} />
          <IconButton icon="trash" title={t('Eliminar')} onClick={onRemove} />
        </td>
      </tr>
      {open ? (
        <tr className="bench-detail">
          <td colSpan={9}>
            <Detail r={r} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

// A series' average, above its runs
function SeriesRow({ r, checked, onCheck, onRename, showProfile }) {
  const s = r.stats;
  const d = r.spread;
  const pm = (p, n) => `${num(at(s, p), n)} ± ${num(at(d, p), n)}`;
  const name = (r.context && r.context.profile && r.context.profile.name) || '';
  return (
    <tr className="bench-series">
      <td>
        <Checkbox checked={checked} onChange={onCheck} />
      </td>
      <td className="bench-name">
        <b>
          {r.label || formatDateTime(r.startedAt)} <span className="bench-tag">{t('Media de {n}', { n: r.count })}</span>
        </b>
        <small>
          {showProfile ? `${name} · ` : ''}
          {t('Serie de la prueba estándar')}
        </small>
      </td>
      <td>{java(r)}</td>
      <td>{pm('fps.avg', 0)}</td>
      <td>{pm('fps.low1', 0)}</td>
      <td>{pm('mspt.avg', 1)}</td>
      <td>{pm('tps.avg', 1)}</td>
      <td>{r.context && r.context.mods ? r.context.mods.length : '—'}</td>
      <td className="bench-row-actions">
        <IconButton icon="edit" title={t('Renombrar serie')} onClick={onRename} />
      </td>
    </tr>
  );
}

function Detail({ r }) {
  const [full, setFull] = useState(null);
  useEffect(() => {
    call('bench.get', r.run).then(setFull).catch(() => {});
  }, [r.run]);
  const s = r.stats || {};
  const h = r.header || {};
  const c = r.context || {};
  const pc = c.computer || {};
  const gpu = (pc.gpus || []).filter((g) => g.name).map((g) => `${g.name}${g.driver ? ` (${g.driver})` : ''}`);
  const rows = [
    [t('FPS'), `${num(s.fps && s.fps.avg)} ${t('de media')} · ${t('mediana')} ${num(s.fps && s.fps.median)} · ${t('mín.')} ${num(s.fps && s.fps.min)} · ${t('máx.')} ${num(s.fps && s.fps.max)} · 1% ${num(s.fps && s.fps.low1)} · 5% ${num(s.fps && s.fps.low5)}`],
    [t('Tick del mundo'), s.mspt ? `${num(s.mspt.avg, 2)} ms ${t('de media')} · p95 ${num(s.mspt.p95, 2)} · ${t('máx.')} ${num(s.mspt.max, 2)} · TPS ${num(s.tps && s.tps.avg, 2)} (${t('mín.')} ${num(s.tps && s.tps.min, 2)})` : t('Sin mundo de un jugador: solo FPS')],
    [t('Memoria'), s.heap ? `${s.heap.avg} MB ${t('de media')} · ${t('máx.')} ${s.heap.max} MB · ${t('asignada')} ${h.maxHeap ? `${Math.round(h.maxHeap / 1048576)} MB` : '?'}` : '—'],
    [t('Recolector'), s.gc ? `${(h.gc || []).join(', ')} · ${s.gc.count} ${t('pasadas')} (${num(s.gc.perMinute, 1)}/min) · ${s.gc.ms} ms (${num(s.gc.timePct, 2)}%)` : '—'],
    ['CPU', s.cpu ? `${t('el juego')} ${num(s.cpu.avg)}% (${t('máx.')} ${num(s.cpu.max)}%) · ${t('todo el PC')} ${num(s.sysCpu && s.sysCpu.avg)}% · ${s.threads || '?'} ${t('hilos')}` : '—'],
    ['Java', `${java(r)} · ${h['java.vm.name'] || ''} (${h['java.vm.vendor'] || ''})`],
    [t('Argumentos de Java'), (h.jvmArgs || []).join(' ') || '—'],
    [t('Juego'), `Minecraft ${(c.profile && c.profile.mcVersion) || '?'}${c.profile && c.profile.loader ? ` · ${c.profile.loader.id} ${c.profile.loader.version || ''}` : ''} · ${(c.mods || []).length} mods${c.shaders ? ` · shaders: ${c.shaders}` : ''}`],
    ...(c.paused && c.paused.length ? [[t('En pausa durante la prueba'), c.paused.map((m) => `${m.name}${m.version ? ` ${m.version}` : ''}`).join(', ')]] : []),
    [t('Ajustes'), Object.entries(c.options || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || '—'],
    [t('Prueba'), `${scenarioName(r)}${r.scenario === 'standard' ? ` (v${r.scenarioVersion || 1}, ${t('semilla')} ${r.seed || '?'})` : ''}${r.repeat ? ` · ${t('Prueba {i} de {n}', { i: r.repeat.index, n: r.repeat.total })}` : ''}`],
    ...(r.end === 'crashed' ? [[t('Error'), `${t('Se cerró por un error')}${r.crash && r.crash.crash ? ` · ${r.crash.crash}` : ''}${r.crash && r.crash.code !== null && r.crash.code !== undefined ? ` · ${t('código')} ${r.crash.code}` : ''}`]] : []),
    [t('Este PC'), [pc.cpu, pc.threads ? `${pc.threads} ${t('hilos')}` : '', pc.ramMB ? `${Math.round(pc.ramMB / 1024)} GB RAM` : '', ...gpu, h.glDriver ? `${t('controlador')} ${h.glDriver}` : '', pc.os].filter(Boolean).join(' · ')],
  ];
  return (
    <div className="bench-detail-body">
      {full && full.series ? <Chart runs={[full]} /> : null}
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {c.mods && c.mods.length ? (
        <details>
          <summary>{t('Mods ({n})', { n: c.mods.length })}</summary>
          <ul className="bench-mods">
            {c.mods.map((m) => (
              <li key={m.file || m.name}>
                {m.name} <small>{m.version}</small>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

// FPS second by second, one line per run. The lines stretch with the card;
// the numbers are the page's own text (an SVG stretched that way would
// stretch its letters too)
const COLORS = ['var(--accent)', '#e8a33d', '#4fb3d9', '#d65db1', '#7bc96f', '#c94f4f'];
function Chart({ runs }) {
  const W = 1000;
  const H = 160;
  const series = runs.map((r) => ((r && r.series) || []).map((p) => p[0]).filter((v) => Number.isFinite(v)));
  const max = Math.max(10, ...series.flat());
  const len = Math.max(2, ...series.map((s) => s.length));
  const top = Math.ceil(max / 10) * 10;
  return (
    <div className="bench-chart">
      <div className="bench-axis-y">
        <span>{top}</span>
        <span>{Math.round(top / 2)}</span>
        <span>0</span>
      </div>
      <div className="bench-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('FPS por segundo')}>
          {[0, 0.5, 1].map((f) => (
            <line key={f} x1="0" x2={W} y1={H - f * (H - 2) - 1} y2={H - f * (H - 2) - 1} className="bench-grid" />
          ))}
          {series.map((s, i) =>
            s.length < 2 ? null : (
              <polyline key={i} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="2" vectorEffect="non-scaling-stroke" points={s.map((v, x) => `${(x / (len - 1)) * W},${H - (v / top) * (H - 2) - 1}`).join(' ')} />
            ),
          )}
        </svg>
        <div className="bench-axis-x">
          <span>0 s</span>
          <span>{t('FPS por segundo')}</span>
          <span>{len} s</span>
        </div>
      </div>
    </div>
  );
}

function Compare({ runs, onClear }) {
  const [full, setFull] = useState([]);
  useEffect(() => {
    // a series' average has no line of its own (its place stays empty, so
    // the colors still match the columns)
    Promise.all(runs.map((r) => (r.synthetic ? null : call('bench.get', r.run).catch(() => null)))).then(setFull);
  }, [runs.map((r) => r.run).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = runs[0];
  const pct = (v, b, higherBetter) => {
    if (!Number.isFinite(v) || !Number.isFinite(b) || !b || v === b) return null;
    const d = ((v - b) / b) * 100;
    const good = higherBetter ? d > 0 : d < 0;
    return <small className={good ? 'bench-better' : 'bench-worse'}>{`${d > 0 ? '+' : ''}${d.toFixed(1)}%`}</small>;
  };
  const metric = (title, p, d, higherBetter) => (
    <tr key={title}>
      <th>{title}</th>
      {runs.map((r, i) => (
        <td key={r.run}>
          {num(at(r.stats, p), d)}
          {r.spread ? <small>{` ± ${num(at(r.spread, p), d)}`}</small> : null} {i > 0 ? pct(at(r.stats, p), at(base.stats, p), higherBetter) : null}
        </td>
      ))}
    </tr>
  );
  const text = (title, get) => {
    const vals = runs.map(get);
    const differ = vals.some((v) => v !== vals[0]);
    return (
      <tr key={title} className={differ ? 'bench-differs' : ''}>
        <th>{title}</th>
        {vals.map((v, i) => (
          <td key={runs[i].run}>{v || '—'}</td>
        ))}
      </tr>
    );
  };
  const g = (r) => r.stats || {};
  const scenarios = new Set(runs.map(scenarioOf));
  const testName = (r) => `${scenarioName(r)}${r.scenario === 'standard' ? ` v${r.scenarioVersion || 1}` : ''}${r.synthetic ? ` · ${t('media de {n}', { n: r.count })}` : ''}`;
  const optionKeys = [...new Set(runs.flatMap((r) => Object.keys((r.context && r.context.options) || {})))];
  const mods = (r) => new Map(((r.context && r.context.mods) || []).map((m) => [String(m.modId || m.name).toLowerCase(), m]));
  const allMods = runs.map(mods);
  const modKeys = [...new Set(allMods.flatMap((m) => [...m.keys()]))].filter((k) => allMods.some((m) => !m.has(k) || m.get(k).version !== (allMods[0].get(k) || {}).version)).sort();
  return (
    <section className="bench-card">
      <div className="bench-head">
        <h3>
          <Icon name="columns" size={20} /> {t('Comparación')}
        </h3>
        <Button size="sm" icon="x" onClick={onClear}>
          {t('Quitar selección')}
        </Button>
      </div>
      {scenarios.size > 1 ? <p className="bench-note bench-warn">{t('Estas mediciones se hicieron con pruebas distintas: sus números no son comparables.')}</p> : scenarios.has('free') ? <p className="bench-note">{t('Mediciones libres: solo son comparables si hiciste lo mismo en cada una.')}</p> : null}
      {full.some(Boolean) ? <Chart runs={full} /> : null}
      <table className="bench-table bench-compare">
        <thead>
          <tr>
            <th />
            {runs.map((r, i) => (
              <th key={r.run}>
                <span className="bench-swatch" style={{ background: COLORS[i % COLORS.length] }} />
                {r.label || formatDateTime(r.startedAt)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metric(t('FPS medios'), 'fps.avg', 0, true)}
          {metric(t('FPS 1% bajo'), 'fps.low1', 0, true)}
          {metric(t('FPS mediana'), 'fps.median', 0, true)}
          {metric('MSPT', 'mspt.avg', 2, false)}
          {metric('MSPT p95', 'mspt.p95', 2, false)}
          {metric('TPS', 'tps.avg', 2, true)}
          {metric(t('Memoria máx. (MB)'), 'heap.max', 0, false)}
          {metric(t('Recolector (% del tiempo)'), 'gc.timePct', 2, false)}
          {metric(t('CPU del juego (%)'), 'cpu.avg', 0, false)}
          {text(t('Prueba'), testName)}
          {text(t('Perfil'), (r) => (r.context && r.context.profile && r.context.profile.name) || '')}
          {text('Java', java)}
          {text(t('Argumentos de Java'), (r) => ((r.header && r.header.jvmArgs) || []).join(' '))}
          {text(t('Juego'), (r) => (r.context && r.context.profile ? `${r.context.profile.mcVersion} ${r.context.profile.loader ? `${r.context.profile.loader.id} ${r.context.profile.loader.version || ''}` : ''}` : ''))}
          {text('Shaders', (r) => (r.context && r.context.shaders) || '')}
          {text(t('Duración'), (r) => `${num(g(r).seconds)} s`)}
          {text(t('Este PC'), (r) => (r.context && r.context.computer ? `${r.context.computer.cpu} · ${Math.round((r.context.computer.ramMB || 0) / 1024)} GB` : ''))}
          {optionKeys.map((k) => text(k, (r) => (r.context && r.context.options && r.context.options[k]) || ''))}
        </tbody>
      </table>
      {modKeys.length ? (
        <details open={modKeys.length <= 20}>
          <summary>{t('Mods distintos ({n})', { n: modKeys.length })}</summary>
          <table className="bench-table bench-compare">
            <tbody>
              {modKeys.map((k) => (
                <tr key={k}>
                  <th>{(allMods.find((m) => m.has(k)).get(k) || {}).name || k}</th>
                  {allMods.map((m, i) => (
                    <td key={runs[i].run}>{m.has(k) ? m.get(k).version || '✓' : <span className="bench-worse">{t('no está')}</span>}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </section>
  );
}
