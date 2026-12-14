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
const benchworld = require('../benchworld');
const gamefs = require('../util/gamefs');
const { UserError } = require('../../shared/usertext');
const state = require('./state');
const env = require('./env');
const { emit } = require('./events');
const { osLabel } = require('./system');

// the standard test: always measured the same way
const STANDARD = { warmup: 10, length: 60 };
// how long the engine may take to tell how a game ended, and a closed game
// to be gone
const ENDED_WAIT = 6000;
const CLOSE_WAIT = 20000;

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

let active = null; // { run, id, gameDir, opts, startedAt, status, timer, context, world, repeat, deps }

function publicStatus() {
  if (!active) return null;
  const a = active;
  return {
    run: a.run,
    id: a.id,
    name: a.context.profile.name,
    scenario: a.opts.scenario,
    mode: a.opts.mode,
    warmup: a.opts.warmup,
    length: a.opts.length,
    startedAt: a.startedAt,
    // the standard world, and whether Minecraft opens it by itself
    world: a.world ? { name: benchworld.WORLD_NAME, quickPlay: benchworld.quickPlay(a.context.profile.mcVersion) } : null,
    repeat: a.repeat ? { index: a.repeat.index, total: a.repeat.total } : null,
    ...(a.status || { phase: 'starting' }),
  };
}

// The options of a run: the standard test always measures the same way
function runOptions(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const scenario = o.scenario === 'free' ? 'free' : 'standard';
  const label = String(o.label || '').slice(0, 80);
  if (scenario === 'standard') return { scenario, mode: 'auto', warmup: STANDARD.warmup, length: STANDARD.length, label, repeat: Number(o.repeat) === 3 ? 3 : 1 };
  return {
    scenario,
    mode: o.mode === 'manual' ? 'manual' : 'auto',
    warmup: bench.WARMUPS.includes(Number(o.warmup)) ? Number(o.warmup) : 10,
    length: bench.LENGTHS.includes(Number(o.length)) ? Number(o.length) : 60,
    label,
    repeat: 1,
  };
}

// launch: (id, { extraEnv, world }) => the start (api/instances.js
// launchInstance); launcher: the Launcher (what is running, and stopping the
// game at the end of a standard run)
async function start(id, opts, deps) {
  if (active) throw new UserError('Ya hay una medición en curso.');
  if (!available()) throw new UserError('Esta versión de Havi Hub no trae el medidor de rendimiento.');
  if (deps.launcher.anyEngineRunning()) throw new UserError('Cierra los juegos abiertos antes de medir: la medición necesita empezar el juego desde cero.');
  if (!state.ctx) throw new UserError('La carpeta de datos de Havi Hub no está disponible.');
  const o = runOptions(opts);
  const inst = await deps.instances.get(id);
  if (o.scenario === 'standard' && !benchworld.supported(inst.mcVersion)) throw new UserError('La prueba estándar necesita Minecraft 1.14 o más nuevo; usa el modo libre.');
  const repeat = o.repeat > 1 ? { id: null, index: 1, total: o.repeat } : null;
  return begin(id, inst, o, repeat, deps);
}

// One run (of a series, when it repeats)
async function begin(id, inst, o, repeat, deps) {
  // (the game of the run before may not have closed)
  if (deps.launcher.anyEngineRunning()) throw new UserError('Cierra los juegos abiertos antes de medir: la medición necesita empezar el juego desde cero.');
  const gameDir = inst.gameDir;
  const jar = await installAgent(state.ctx.dataDir);
  const run = bench.newRunId();
  if (repeat && !repeat.id) repeat.id = run;
  const dir = path.join(gameDir, bench.DIR);
  // what an earlier run left (Havi Hub closed while it measured; no game is
  // open now, so its world is nobody's)
  for (const e of await gamefs.readdir(gameDir, dir)) {
    const m = /^(\d{8}-\d{6}-[0-9a-f]{6})\./.exec(e.name);
    if (m && e.isFile()) await cleanup({ gameDir, run: m[1] }).catch(() => {});
  }
  for (const w of await benchworld.leftoverWorlds(gameDir).catch(() => [])) await benchworld.removeWorld(gameDir, w).catch(() => {});
  await restoreRun(gameDir).catch(() => {});
  pendingRestore.delete(id);
  await gamefs.writeFile(gameDir, path.join(dir, `${run}.control`), bench.controlText(o));
  // the run's settings (unlimited FPS...) before what was measured is read;
  // the mods that lower the FPS are paused after it (they count as the
  // profile's: they do nothing to a game in front and in use)
  const options = await runOptions(gameDir, inst.mcVersion).catch(() => null);
  const context = await gather(inst, deps).catch((e) => ({ profile: { id, name: inst.name, mcVersion: inst.mcVersion || '' }, error: String(e.message || e) }));
  const paused = await pauseMods(gameDir, (context.mods || []).filter(bench.fpsLimiter)).catch(() => []);
  if (paused.length) context.paused = paused.map((m) => ({ name: m.name, version: m.version }));
  if (options || paused.length) await gamefs.writeFile(gameDir, path.join(dir, RESTORE_FILE), JSON.stringify({ options: options || {}, mods: paused.map((m) => m.file) }));
  active = { run, id, inst, gameDir, opts: { ...o }, startedAt: Date.now(), status: { phase: 'starting' }, context, launcher: deps.launcher, deps, world: null, repeat };
  emit('bench:status', publicStatus());
  try {
    if (o.scenario === 'standard') active.world = await benchworld.writeWorld(gameDir, run, inst.mcVersion);
    const r = await deps.launch(id, { extraEnv: { JDK_JAVA_OPTIONS: bench.toolOptions(jar, run, process.env.JDK_JAVA_OPTIONS) }, world: active.world || undefined });
    // an engine that was already open took the start: without the agent
    if (r && r.already) throw new UserError('Cierra los juegos abiertos antes de medir: la medición necesita empezar el juego desde cero.');
  } catch (e) {
    const a = active;
    active = null;
    await cleanup(a).catch(() => {});
    if (a.world) await benchworld.removeWorld(gameDir, a.world).catch(() => {});
    if (!deps.launcher.isRunning(id)) await restoreRun(gameDir).catch(() => {});
    else pendingRestore.set(id, gameDir);
    emit('bench:status', null);
    throw e;
  }
  active.timer = setInterval(() => poll().catch(() => {}), 1000);
  return publicStatus();
}

// The engine tells how the game ended (launch.js): a crash is a result too
function onGameEnded(p) {
  // a run's game that stayed open after it: its settings go back now
  if (p && pendingRestore.has(p.id) && !(active && active.id === p.id)) {
    const gameDir = pendingRestore.get(p.id);
    pendingRestore.delete(p.id);
    restoreRun(gameDir).catch(() => {});
  }
  if (!active || !p || p.id !== active.id || active.ended) return;
  active.ended = { crashed: Boolean(p.crashed), crash: p.crash && p.crash.file ? path.basename(String(p.crash.file)) : '', code: p.code === undefined ? null : p.code };
  if (!active.finishing) poll().catch(() => {});
}

let polling = false;
async function poll() {
  if (!active || active.finishing || polling) return;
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
        // the agent runs, but hasn't found the game for minutes: a version
        // whose FPS it can't read (it would wait for ever)
        if (a.status.phase !== 'waiting-game') a.seenGame = true;
        else if (!a.seenGame) {
          a.waitingSince = a.waitingSince || Date.now();
          if (Date.now() - a.waitingSince > 180000 && !a.status.note) a.status.note = 'no-game';
        }
      } catch {
        /* being written */
      }
    }
    const running = a.launcher.isRunning(a.id);
    emit('bench:status', publicStatus());
    if (running) {
      if (a.status.phase === 'done' || a.status.phase === 'error') await finish(a.status.note || a.status.phase);
      return;
    }
    // the game is gone: how it ended comes a moment later (the engine reads
    // its log first)
    if (!a.goneAt) a.goneAt = Date.now();
    if (a.ended || Date.now() - a.goneAt > ENDED_WAIT) await finish(a.ended && a.ended.crashed ? 'crashed' : 'game-closed');
  } finally {
    polling = false;
  }
}

// Ask the agent to start measuring now (manual mode) or to stop
async function control(action) {
  if (!active || active.finishing) return publicStatus();
  const a = active;
  const phase = (a.status && a.status.phase) || '';
  // stopped before measuring anything: nothing to keep
  if (action === 'stop' && !['measuring', 'done'].includes(phase)) {
    await gamefs.writeFile(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.control`), bench.controlText({ ...a.opts, stop: true })).catch(() => {});
    await finish('cancelled');
    return null;
  }
  if (action === 'stop' && a.repeat) a.repeat.cancelled = true;
  await gamefs.writeFile(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.control`), bench.controlText({ ...a.opts, start: action === 'start' || a.opts.started, stop: action === 'stop' }));
  if (action === 'start') a.opts.started = true;
  return publicStatus();
}

// The result of a run (null: nothing to keep)
function makeResult(a, reason, parsed) {
  const crashed = reason === 'crashed';
  if (reason === 'cancelled' || (!parsed.samples.length && !crashed)) return null;
  return {
    version: 1,
    run: a.run,
    label: a.opts.label,
    profileId: a.id,
    startedAt: a.startedAt,
    endedAt: Date.now(),
    scenario: a.opts.scenario,
    ...(a.opts.scenario === 'standard' ? { scenarioVersion: benchworld.SCENARIO_VERSION, seed: String(benchworld.SEED) } : {}),
    ...(a.repeat ? { repeat: { id: a.repeat.id, index: a.repeat.index, total: a.repeat.total } } : {}),
    mode: a.opts.mode,
    warmup: a.opts.warmup,
    length: a.opts.length,
    end: crashed ? 'crashed' : (parsed.end && parsed.end.reason) || reason,
    ...(crashed ? { crash: a.ended || null } : {}),
    java: bench.javaLabel(parsed.header),
    header: parsed.header,
    stats: parsed.samples.length ? bench.stats(parsed.samples) : null,
    // second by second: [fps, mspt, heap MB, cpu %]
    series: parsed.samples.map((s) => [s.fps, s.mspt === undefined ? null : s.mspt, s.heap, s.cpu === undefined ? null : s.cpu]),
    context: a.context,
  };
}

// The run ends: its samples become a result (when there are any); a standard
// run closes its game and deletes its world, and the next run of a series
// starts
async function finish(reason) {
  const a = active;
  if (!a || a.finishing) return;
  a.finishing = true;
  clearInterval(a.timer);
  // whether the agent was heard from at all (it wasn't: the game closed
  // first, or went to an engine already open, or its Java is 8); before the
  // phase becomes 'closing'
  const heard = Boolean(a.status && a.status.phase && a.status.phase !== 'starting');
  let saved = null;
  let next = false;
  try {
    const text = await gamefs.readText(a.gameDir, path.join(a.gameDir, bench.DIR, `${a.run}.jsonl`), { max: 16 * 1024 * 1024 });
    const parsed = bench.parseSamples(text || '');
    // the agent's own argument isn't one of the profile's
    if (parsed.header && Array.isArray(parsed.header.jvmArgs)) parsed.header.jvmArgs = parsed.header.jvmArgs.filter((x) => !/^-javaagent:.*havihub-bench[^/\\]*\.jar=/.test(String(x)));
    const result = makeResult(a, reason, parsed);
    if (result) {
      await fsp.mkdir(resultsDir(), { recursive: true });
      await fsp.writeFile(path.join(resultsDir(), `${a.run}.json`), JSON.stringify(result));
      saved = a.run;
      emit('bench:changed', { run: saved });
    }
    if (a.world) {
      a.status = { ...a.status, phase: 'closing' };
      emit('bench:status', publicStatus());
      await closeGame(a);
      await benchworld.removeWorld(a.gameDir, a.world).catch(() => {});
    }
    // the profile's own settings back: now, or when its game closes
    if (!a.launcher.isRunning(a.id)) await restoreRun(a.gameDir).catch(() => {});
    else pendingRestore.set(a.id, a.gameDir);
    next = Boolean(a.repeat && saved && result.end === 'complete' && !a.repeat.cancelled && a.repeat.index < a.repeat.total);
  } finally {
    await cleanup(a).catch(() => {});
    active = null;
    if (!next) {
      emit('bench:status', { run: a.run, id: a.id, phase: 'finished', saved, reason, agent: heard, repeat: a.repeat ? { id: a.repeat.id, index: a.repeat.index, total: a.repeat.total } : null });
      emit('bench:changed', { run: saved });
    }
  }
  if (next) {
    const repeat = { ...a.repeat, index: a.repeat.index + 1 };
    const inst = await a.deps.instances.get(a.id).catch(() => a.inst);
    begin(a.id, inst, a.opts, repeat, a.deps).catch((e) => {
      emit('bench:status', { run: a.run, id: a.id, phase: 'finished', saved, reason: 'repeat-failed', error: String((e && e.message) || e), repeat: { id: repeat.id, index: repeat.index, total: repeat.total } });
      emit('bench:changed', { run: saved });
    });
  }
}

// The standard run's game: closed by Havi Hub (its world is thrown away, so
// nothing to save), and waited for, so that its world can go
async function closeGame(a) {
  if (!a.launcher.isRunning(a.id)) return;
  a.launcher.stop(a.id);
  const until = Date.now() + CLOSE_WAIT;
  while (a.launcher.isRunning(a.id) && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
}

// ------------------------------------------------------------ the run's settings
// What a run changed in the profile: options.txt (bench.RUN_OPTIONS) and the
// mods it paused (bench.fpsLimiter), kept in the benchmark folder until they
// go back: also after Havi Hub closed mid-run (the next run of the profile
// puts them back first)
const RESTORE_FILE = 'run-restore.json';
// profiles whose game stayed open after the run: id → game folder
const pendingRestore = new Map();
const MOD_FILE = /^[^/\\]+\.jar$/i;

// options.txt with the run's settings; what changed, or null
async function runOptions(gameDir, mcVersion) {
  const file = path.join(gameDir, 'options.txt');
  const st = await fsp.lstat(file).catch(() => null);
  if (!st || !st.isFile()) return null;
  const text = await gamefs.readText(gameDir, file, { max: 4 * 1024 * 1024 });
  if (!text) return null;
  const { text: next, changed } = bench.applyRunOptions(text, mcVersion);
  if (!Object.keys(changed).length) return null;
  await gamefs.writeFile(gameDir, file, next);
  return changed;
}

// mods/x.jar → mods/x.jar.disabled (as the Mods tab disables one); the ones
// paused
async function pauseMods(gameDir, mods) {
  const dir = path.join(gameDir, 'mods');
  if (!mods.length || !(await gamefs.safeDir(gameDir, dir))) return [];
  const done = [];
  for (const m of mods) {
    if (!MOD_FILE.test(String(m.file || ''))) continue;
    const from = path.join(dir, m.file);
    const st = await fsp.lstat(from).catch(() => null);
    if (!st || !st.isFile() || (await fsp.lstat(`${from}.disabled`).catch(() => null))) continue;
    await fsp.rename(from, `${from}.disabled`).then(() => done.push(m), () => {});
  }
  return done;
}

async function restoreRun(gameDir) {
  const dir = path.join(gameDir, bench.DIR);
  if (!(await gamefs.safeDir(gameDir, dir))) return;
  const saved = path.join(dir, RESTORE_FILE);
  const kept = await gamefs.readText(gameDir, saved, { max: 64 * 1024 });
  if (kept === null || kept === undefined) return;
  let r = null;
  try {
    r = JSON.parse(kept);
  } catch {
    /* broken: nothing to put back */
  }
  if (r && r.options && typeof r.options === 'object') {
    const file = path.join(gameDir, 'options.txt');
    const st = await fsp.lstat(file).catch(() => null);
    const text = st && st.isFile() ? await gamefs.readText(gameDir, file, { max: 4 * 1024 * 1024 }) : null;
    if (text) await gamefs.writeFile(gameDir, file, bench.restoreRunOptions(text, r.options));
  }
  // the paused mods back on (unless the user did something with them meanwhile)
  const mods = path.join(gameDir, 'mods');
  if (r && Array.isArray(r.mods) && (await gamefs.safeDir(gameDir, mods))) {
    for (const f of r.mods) {
      if (!MOD_FILE.test(String(f))) continue;
      const to = path.join(mods, f);
      const st = await fsp.lstat(`${to}.disabled`).catch(() => null);
      if (st && st.isFile() && !(await fsp.lstat(to).catch(() => null))) await fsp.rename(`${to}.disabled`, to).catch(() => {});
    }
  }
  await fsp.unlink(saved).catch(() => {});
  if (!(await fsp.readdir(dir).catch(() => ['x'])).length) await fsp.rmdir(dir).catch(() => {});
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

module.exports = { available, start, control, onGameEnded, status: publicStatus, list, get: readResult, remove, rename, resultsDir, installAgent };
