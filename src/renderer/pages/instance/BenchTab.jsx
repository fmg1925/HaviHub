// Performance: measure this profile in its own game (FPS, tick time, memory,
// CPU) and compare runs: modpacks, mods, Java versions, settings. The results
// stay on this computer (src/main/app/bench.js).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Empty, Field, IconButton, Input, Pills, Progress, Spinner } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { formatDateTime } from '../../lib/format.js';

const PHASES = {
  starting: () => t('Abriendo el juego…'),
  'waiting-world': () => t('Entra en un mundo de un jugador para empezar a medir.'),
  'waiting-start': () => t('Pulsa «Empezar ahora» cuando estés listo.'),
  warmup: () => t('Calentando: el juego se asienta antes de medir.'),
  measuring: () => t('Midiendo… No toques nada o haz siempre lo mismo para poder comparar.'),
  done: () => t('Guardando los resultados…'),
  error: () => t('La medición falló.'),
};

const END = {
  complete: () => t('Completa'),
  stopped: () => t('Detenida'),
  'left-world': () => t('Saliste del mundo'),
  'game-closed': () => t('Juego cerrado'),
};

const num = (v, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
const java = (r) => r.java || (r.header && r.header['java.version']) || '?';

export default function BenchTab({ instance }) {
  const app = useApp();
  const [available, setAvailable] = useState(true);
  const [status, setStatus] = useState(null);
  const [results, setResults] = useState(null);
  const [scope, setScope] = useState('profile');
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
    call('bench.status').then(setStatus).catch(() => {});
    load();
    const off1 = on('bench:status', (s) => {
      if (s && s.phase === 'finished') {
        setStatus(null);
        if (s.saved) app.toast(t('Medición guardada.'), { type: 'success' });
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
  const chosen = picked.map((run) => (results || []).find((r) => r.run === run)).filter(Boolean);

  const start = async () => {
    setStarting(true);
    try {
      setStatus(await call('bench.start', instance.id, { mode, warmup, length, label: label.trim() }));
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
              {shown.map((r) => (
                <ResultRow
                  key={r.run}
                  r={r}
                  checked={picked.includes(r.run)}
                  onCheck={(v) => setPicked((p) => (v ? [...p, r.run] : p.filter((x) => x !== r.run)))}
                  open={open === r.run}
                  onOpen={() => setOpen(open === r.run ? null : r.run)}
                  onRemove={() => remove(r)}
                  showProfile={scope === 'all'}
                />
              ))}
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
  const total = s.phase === 'warmup' ? s.warmup : s.length;
  const value = s.phase === 'warmup' || s.phase === 'measuring' ? (total - (s.left || 0)) / Math.max(1, total) : 0;
  const phase = PHASES[s.phase] ? PHASES[s.phase]() : t('Esperando a que cargue Minecraft…');
  return (
    <section className="bench-card bench-run">
      <h3>
        <Icon name="zap" size={20} /> {t('Midiendo {name}', { name: s.name })}
      </h3>
      <p className="bench-text">{phase}</p>
      {s.note === 'no-agent' ? <p className="bench-note bench-warn">{t('El medidor todavía no arrancó. Necesita Java 9 o más nuevo: si este perfil usa Java 8, elige otra Java en sus ajustes.')}</p> : null}
      <Progress value={value} indeterminate={!['warmup', 'measuring'].includes(s.phase)} />
      <div className="bench-live">
        <Stat label="FPS" value={s.fps === null || s.fps === undefined || s.fps < 0 ? '—' : s.fps} />
        <Stat label="MSPT" value={s.mspt === null || s.mspt === undefined ? '—' : num(s.mspt, 1)} />
        <Stat label={t('Medido')} value={`${s.seconds || 0} / ${s.length} s`} />
        {s.phase === 'warmup' || s.phase === 'measuring' ? <Stat label={t('Quedan')} value={`${s.left || 0} s`} /> : null}
      </div>
      <div className="bench-actions">
        {s.mode === 'manual' && (s.phase === 'waiting-start' || s.phase === 'waiting-world') ? (
          <Button variant="primary" icon="play" onClick={() => call('bench.control', 'start')}>
            {t('Empezar ahora')}
          </Button>
        ) : null}
        <Button icon="stop" onClick={() => call('bench.control', 'stop')}>
          {s.phase === 'measuring' ? t('Terminar y guardar') : t('Cancelar')}
        </Button>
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

function ResultRow({ r, checked, onCheck, open, onOpen, onRemove, showProfile }) {
  const s = r.stats || {};
  const name = (r.context && r.context.profile && r.context.profile.name) || '';
  return (
    <>
      <tr className={open ? 'open' : ''}>
        <td>
          <Checkbox checked={checked} onChange={onCheck} />
        </td>
        <td className="bench-name" onClick={onOpen}>
          <b>{r.label || formatDateTime(r.startedAt)}</b>
          <small>
            {showProfile ? `${name} · ` : ''}
            {r.label ? `${formatDateTime(r.startedAt)} · ` : ''}
            {s.seconds} s{r.end && r.end !== 'complete' ? ` · ${END[r.end] ? END[r.end]() : r.end}` : ''}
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
    [t('Ajustes'), Object.entries(c.options || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || '—'],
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
  const series = runs.map((r) => (r.series || []).map((p) => p[0]).filter((v) => Number.isFinite(v)));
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
          {series.map((s, i) => (
            <polyline key={i} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="2" vectorEffect="non-scaling-stroke" points={s.map((v, x) => `${(x / (len - 1)) * W},${H - (v / top) * (H - 2) - 1}`).join(' ')} />
          ))}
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
    Promise.all(runs.map((r) => call('bench.get', r.run).catch(() => null))).then((l) => setFull(l.filter(Boolean)));
  }, [runs.map((r) => r.run).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = runs[0];
  const pct = (v, b, higherBetter) => {
    if (!Number.isFinite(v) || !Number.isFinite(b) || !b || v === b) return null;
    const d = ((v - b) / b) * 100;
    const good = higherBetter ? d > 0 : d < 0;
    return <small className={good ? 'bench-better' : 'bench-worse'}>{`${d > 0 ? '+' : ''}${d.toFixed(1)}%`}</small>;
  };
  const metric = (title, get, d, higherBetter) => (
    <tr key={title}>
      <th>{title}</th>
      {runs.map((r, i) => (
        <td key={r.run}>
          {num(get(r), d)} {i > 0 ? pct(get(r), get(base), higherBetter) : null}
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
      {full.length ? <Chart runs={full} /> : null}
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
          {metric(t('FPS medios'), (r) => g(r).fps && g(r).fps.avg, 0, true)}
          {metric(t('FPS 1% bajo'), (r) => g(r).fps && g(r).fps.low1, 0, true)}
          {metric(t('FPS mediana'), (r) => g(r).fps && g(r).fps.median, 0, true)}
          {metric('MSPT', (r) => g(r).mspt && g(r).mspt.avg, 2, false)}
          {metric('MSPT p95', (r) => g(r).mspt && g(r).mspt.p95, 2, false)}
          {metric('TPS', (r) => g(r).tps && g(r).tps.avg, 2, true)}
          {metric(t('Memoria máx. (MB)'), (r) => g(r).heap && g(r).heap.max, 0, false)}
          {metric(t('Recolector (% del tiempo)'), (r) => g(r).gc && g(r).gc.timePct, 2, false)}
          {metric(t('CPU del juego (%)'), (r) => g(r).cpu && g(r).cpu.avg, 0, false)}
          {text(t('Perfil'), (r) => (r.context && r.context.profile && r.context.profile.name) || '')}
          {text('Java', java)}
          {text(t('Argumentos de Java'), (r) => ((r.header && r.header.jvmArgs) || []).join(' '))}
          {text(t('Juego'), (r) => (r.context && r.context.profile ? `${r.context.profile.mcVersion} ${r.context.profile.loader ? `${r.context.profile.loader.id} ${r.context.profile.loader.version || ''}` : ''}` : ''))}
          {text('Shaders', (r) => (r.context && r.context.shaders) || '')}
          {text(t('Duración'), (r) => `${g(r).seconds} s`)}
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
