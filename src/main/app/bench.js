// Benchmark runs for this copy of Havi Hub (see ../bench.js): starting a
// profile with the measuring agent, following it, and keeping the results in
// <userData>/benchmarks/<run>.json. One run at a time, with no other game
// open (a second game goes to the engine that is already running, which
// can't be given the agent).
const { app } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const bench = require('../bench');
const gamefs = require('../util/gamefs');
const { UserError } = require('../../shared/usertext');
const state = require('./state');
const env = require('./env');
const { emit } = require('./events');
const { osLabel } = require('./system');

const resultsDir = () => path.join(app.getPath('userData'), 'benchmarks');
// the agent, built into dist/bench (next to dist/main.js, inside the app's
// archive); from the source tree (tests), the one the last build made
const agentSource = () => [path.join(__dirname, 'bench', 'havihub-bench.jar'), path.join(__dirname, '..', '..', '..', 'dist', 'bench', 'havihub-bench.jar')].find((f) => fs.existsSync(f)) || path.join(__dirname, 'bench', 'havihub-bench.jar');

function available() {
  try {
    return fs.statSync(agentSource()).size > 0;
  } catch {
    return false;
  }
}

// The agent where every game may read it (the shared libraries folder, which
// the sandbox gives read-only), copied again only when it changed
async function installAgent(dataDir) {
  const buf = await fsp.readFile(agentSource());
  const name = `havihub-bench-${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12)}.jar`;
  const dir = path.join(dataDir, 'libraries', 'havihub');
  const file = path.join(dir, name);
  const st = await fsp.stat(file).catch(() => null);
  if (!st || st.size !== buf.length) {
    await fsp.mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, file);
    // older copies of the agent
    for (const f of await fsp.readdir(dir).catch(() => [])) if (/^havihub-bench-[0-9a-f]{12}\.jar$/.test(f) && f !== name) await fsp.rm(path.join(dir, f), { force: true }).catch(() => {});
  }
  return file;
}

let active = null; // { run, id, gameDir, opts, startedAt, status, timer, context }

function publicStatus() {
  if (!active) return null;
  return { run: active.run, id: active.id, name: active.context.profile.name, mode: active.opts.mode, warmup: active.opts.warmup, length: active.opts.length, startedAt: active.startedAt, ...(active.status || { phase: 'starting' }) };
}

// launch: (id, { extraEnv }) => the start (api/instances.js launchInstance);
// launcher: the Launcher (to know what is running)
async function start(id, opts, { launch, launcher, instances, content }) {
  if (active) throw new UserError('Ya hay una medición en curso.');
  if (!available()) throw new UserError('Esta versión de Havi Hub no trae el medidor de rendimiento.');
  if (launcher.anyEngineRunning()) throw new UserError('Cierra los juegos abiertos antes de medir: la medición necesita empezar el juego desde cero.');
  const ctx = state.ctx;
  if (!ctx) throw new UserError('La carpeta de datos de Havi Hub no está disponible.');
  const o = {
    mode: opts && opts.mode === 'manual' ? 'manual' : 'auto',
    warmup: bench.WARMUPS.includes(Number(opts && opts.warmup)) ? Number(opts.warmup) : 10,
    length: bench.LENGTHS.includes(Number(opts && opts.length)) ? Number(opts.length) : 60,
    label: String((opts && opts.label) || '').slice(0, 80),
  };
  const inst = await instances.get(id);
  const gameDir = inst.gameDir;
  const jar = await installAgent(ctx.dataDir);
  const run = bench.newRunId();
  const dir = path.join(gameDir, bench.DIR);
  // what an earlier run left (Havi Hub closed while it measured)
  for (const e of await gamefs.readdir(gameDir, dir)) {
    const m = /^(\d{8}-\d{6}-[0-9a-f]{6})\./.exec(e.name);
    if (m && e.isFile()) await cleanup({ gameDir, run: m[1] }).catch(() => {});
  }
  await gamefs.writeFile(gameDir, path.join(dir, `${run}.control`), bench.controlText(o));
  const context = await gather(inst, { content }).catch((e) => ({ profile: { id, name: inst.name }, error: String(e.message || e) }));
  active = { run, id, gameDir, opts: o, startedAt: Date.now(), status: { phase: 'starting' }, context, launcher };
  emit('bench:status', publicStatus());
  try {
    const r = await launch(id, { extraEnv: { JDK_JAVA_OPTIONS: bench.toolOptions(jar, run, process.env.JDK_JAVA_OPTIONS) } });
    // an engine that was already open took the start: without the agent
    if (r && r.already) throw new UserError('Cierra los juegos abiertos antes de medir: la medición necesita empezar el juego desde cero.');
  } catch (e) {
    await cleanup(active).catch(() => {});
    active = null;
    emit('bench:status', null);
    throw e;
  }
  active.timer = setInterval(() => poll().catch(() => {}), 1000);
  return publicStatus();
}

let polling = false;
async function poll() {
  if (!active || polling) return;
  polling = true;
  try {
    const a = active;
    const text = await gamefs.readText(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.status.json`), { max: 64 * 1024 });
    // nothing from the agent yet: the game still loading, or a Java that
    // doesn't load it (Java 8 doesn't read JDK_JAVA_OPTIONS)
    if (!text && Date.now() - a.startedAt > 150000) a.status = { ...a.status, phase: 'starting', note: 'no-agent' };
    if (text) {
      try {
        const s = JSON.parse(text);
        a.status = { phase: String(s.phase || ''), left: Number(s.left) || 0, seconds: Number(s.seconds) || 0, fps: Number.isFinite(s.fps) ? s.fps : null, mspt: Number.isFinite(s.mspt) ? s.mspt : null, server: s.server === true, note: s.note ? String(s.note).slice(0, 200) : '' };
      } catch {
        /* being written */
      }
    }
    const running = a.launcher.isRunning(a.id);
    emit('bench:status', publicStatus());
    if (a.status.phase === 'done' || a.status.phase === 'error' || !running) await finish(running ? a.status.note || a.status.phase : 'game-closed');
  } finally {
    polling = false;
  }
}

// Ask the agent to start measuring now (manual mode) or to stop
async function control(action) {
  if (!active) return null;
  const a = active;
  const phase = (a.status && a.status.phase) || '';
  // stopped before measuring anything: nothing to keep
  if (action === 'stop' && !['measuring', 'done'].includes(phase)) {
    await gamefs.writeFile(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.control`), bench.controlText({ ...a.opts, stop: true })).catch(() => {});
    await finish('cancelled');
    return null;
  }
  await gamefs.writeFile(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.control`), bench.controlText({ ...a.opts, start: action === 'start' || a.opts.started, stop: action === 'stop' }));
  if (action === 'start') a.opts.started = true;
  return publicStatus();
}

// The run ends: its samples become a result (when there are any)
async function finish(reason) {
  const a = active;
  if (!a) return;
  active = null;
  clearInterval(a.timer);
  let saved = null;
  try {
    const text = await gamefs.readText(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.jsonl`), { max: 16 * 1024 * 1024 });
    const parsed = bench.parseSamples(text || '');
    // the agent's own argument isn't one of the profile's
    if (parsed.header && Array.isArray(parsed.header.jvmArgs)) parsed.header.jvmArgs = parsed.header.jvmArgs.filter((x) => !/^-javaagent:.*havihub-bench[^/\\]*\.jar=/.test(String(x)));
    if (parsed.samples.length && reason !== 'cancelled') {
      const result = {
        version: 1,
        run: a.run,
        label: a.opts.label,
        profileId: a.id,
        startedAt: a.startedAt,
        endedAt: Date.now(),
        mode: a.opts.mode,
        warmup: a.opts.warmup,
        length: a.opts.length,
        end: (parsed.end && parsed.end.reason) || reason,
        java: bench.javaLabel(parsed.header),
        header: parsed.header,
        stats: bench.stats(parsed.samples),
        // second by second: [fps, mspt, heap MB, cpu %]
        series: parsed.samples.map((s) => [s.fps, s.mspt === undefined ? null : s.mspt, s.heap, s.cpu === undefined ? null : s.cpu]),
        context: a.context,
      };
      await fsp.mkdir(resultsDir(), { recursive: true });
      await fsp.writeFile(path.join(resultsDir(), `${a.run}.json`), JSON.stringify(result));
      saved = a.run;
    }
  } finally {
    await cleanup(a).catch(() => {});
    // agent: whether the agent was heard from at all (it wasn't: the game
    // closed first, or went to an engine already open, or its Java is 8)
    emit('bench:status', { run: a.run, id: a.id, phase: 'finished', saved, reason, agent: Boolean(a.status && a.status.phase && a.status.phase !== 'starting') });
    emit('bench:changed', { run: saved });
  }
}

// the run's files in the game folder (only plain files of its own folder)
async function cleanup(a) {
  const dir = path.join(a.gameDir, bench.DIR);
  if (!(await gamefs.safeDir(a.gameDir, dir))) return;
  for (const f of [`${a.run}.control`, `${a.run}.status.json`, `${a.run}.status.tmp`, `${a.run}.jsonl`]) {
    const file = path.join(dir, f);
    if (await gamefs.stat(a.gameDir, file)) await fsp.unlink(file).catch(() => {});
  }
  if (!(await fsp.readdir(dir).catch(() => ['x'])).length) await fsp.rmdir(dir).catch(() => {});
}

// ------------------------------------------------------------ what was measured
// Everything a run is compared by, as it is when it starts: the profile, its
// mods and their versions, the shaders, the settings that matter, this computer
async function gather(inst, { content }) {
  const mods = content
    ? ((await content.list(inst.id, 'mods').catch(() => ({ items: [] }))).items || [])
        .filter((m) => m.enabled)
        .map((m) => ({ name: m.name, version: m.version || '', modId: m.modId || '', file: m.baseName }))
    : [];
  const options = new Map();
  const text = await gamefs.readText(inst.gameDir, path.join(inst.gameDir, 'options.txt'), { max: 4 * 1024 * 1024 });
  for (const line of String(text || '').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) options.set(line.slice(0, i), line.slice(i + 1));
  }
  let shaders = '';
  for (const f of ['iris.properties', 'oculus.properties']) {
    const t = await gamefs.readText(inst.gameDir, path.join(inst.gameDir, 'config', f), { max: 64 * 1024 });
    if (!t) continue;
    const on = /^enableShaders\s*=\s*true/m.test(t);
    const pack = (/^shaderPack\s*=\s*(.*)$/m.exec(t) || [])[1] || '';
    shaders = on && pack ? pack.trim().slice(0, 120) : on ? '' : '';
    break;
  }
  return {
    profile: { id: inst.id, name: inst.name, mcVersion: inst.mcVersion || '', loader: inst.loader ? { id: inst.loader.id || inst.loader, version: inst.loader.version || '' } : null },
    mods,
    shaders,
    resourcePacks: String(options.get('resourcePacks') || '').slice(0, 2000),
    options: bench.pickOptions(options),
    computer: await computer(),
    havihub: env.APP_VERSION,
    sandbox: Boolean(state.config && state.config.get().sandbox && state.config.get().sandbox.enabled !== false),
  };
}

let computerCache = null;
async function computer() {
  if (computerCache) return computerCache;
  const cpus = os.cpus() || [];
  let gpus = [];
  const VENDORS = { 4318: 'NVIDIA', 4098: 'AMD', 32902: 'Intel', 4203: 'Apple' };
  const hex = (n) => Number(n || 0).toString(16).padStart(4, '0');
  try {
    // the complete info has the OpenGL renderer's name (the basic one, on
    // Linux, only the PCI ids); it can take a moment, so not for long
    const g = await Promise.race([app.getGPUInfo('complete'), new Promise((r) => setTimeout(r, 5000))]).then((x) => x || app.getGPUInfo('basic'));
    gpus = (g.gpuDevice || [])
      .filter((x) => x.vendorId || x.deviceId)
      .map((x) => ({ name: x.deviceString ? `${x.vendorString || VENDORS[x.vendorId] || ''} ${x.deviceString}`.trim() : `${VENDORS[x.vendorId] || hex(x.vendorId)} ${hex(x.vendorId)}:${hex(x.deviceId)}`, active: Boolean(x.active), driver: x.driverVersion || '' }));
    const aux = g.auxAttributes || {};
    if (aux.glRenderer) gpus.unshift({ name: String(aux.glRenderer).slice(0, 160), active: true, driver: String(aux.glVersion || '').slice(0, 80), gl: true });
  } catch {
    gpus = [];
  }
  computerCache = {
    cpu: cpus[0] ? String(cpus[0].model).trim() : '',
    threads: cpus.length,
    ramMB: Math.round(os.totalmem() / 1048576),
    os: `${osLabel()} · ${process.platform} ${os.release()}`,
    arch: process.arch,
    gpus,
  };
  return computerCache;
}

// ------------------------------------------------------------ results
async function readResult(run) {
  if (!bench.validRun(run)) return null;
  try {
    return JSON.parse(await fsp.readFile(path.join(resultsDir(), `${run}.json`), 'utf8'));
  } catch {
    return null;
  }
}

// Every result, newest first, without their second-by-second series
async function list() {
  const names = (await fsp.readdir(resultsDir()).catch(() => [])).filter((f) => f.endsWith('.json') && bench.validRun(f.slice(0, -5)));
  const out = [];
  for (const f of names) {
    const r = await readResult(f.slice(0, -5));
    if (!r) continue;
    const { series, ...rest } = r;
    out.push(rest);
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

async function remove(run) {
  if (!bench.validRun(run)) return false;
  await fsp.rm(path.join(resultsDir(), `${run}.json`), { force: true });
  emit('bench:changed', { run: null });
  return true;
}

async function rename(run, label) {
  const r = await readResult(run);
  if (!r) return false;
  r.label = String(label || '').slice(0, 80);
  await fsp.writeFile(path.join(resultsDir(), `${run}.json`), JSON.stringify(r));
  emit('bench:changed', { run });
  return true;
}

module.exports = { available, start, control, status: publicStatus, list, get: readResult, remove, rename, resultsDir, installAgent };
