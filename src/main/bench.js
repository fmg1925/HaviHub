// Benchmarks: a profile's performance measured from inside its own game, to
// compare modpacks, mods, Java versions (OpenJDK, GraalVM…) and settings.
// Only statistics, kept on this computer (<userData>/benchmarks); nothing is
// sent anywhere.
//
// The measuring is done by a Java agent (build/agent, built into
// dist/bench/havihub-bench.jar) the game loads for that start only
// (JDK_JAVA_OPTIONS: Java 9 and newer). It reads, once a second, the FPS Minecraft counts
// itself, the integrated server's tick times (MSPT, TPS) in singleplayer, and
// Java's memory, garbage collection, CPU and threads. It and Havi Hub talk
// through files in <game folder>/havihub-benchmark (see the agent's header).
//
// This file: what doesn't need Electron (the run's files, the statistics, the
// comparison), so the tests can use it. app/bench.js runs it.
const crypto = require('node:crypto');

const DIR = 'havihub-benchmark';
const LENGTHS = [5, 30, 60, 120, 300];
const WARMUPS = [0, 10, 30];
// the standard test: always measured the same way
const STANDARD = { warmup: 10, length: 60 };

// The options of a run, from what the page sent: the standard test always
// measures the same way; the free one takes the person's choices (only the
// ones offered)
function runOptions(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const scenario = o.scenario === 'free' ? 'free' : 'standard';
  const label = String(o.label || '').slice(0, 80);
  if (scenario === 'standard') return { scenario, mode: 'auto', warmup: STANDARD.warmup, length: STANDARD.length, label, repeat: Number(o.repeat) === 3 ? 3 : 1 };
  return {
    scenario,
    mode: o.mode === 'manual' ? 'manual' : 'auto',
    warmup: WARMUPS.includes(Number(o.warmup)) ? Number(o.warmup) : 10,
    length: LENGTHS.includes(Number(o.length)) ? Number(o.length) : 60,
    label,
    repeat: 1,
  };
}

function newRunId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

const validRun = (id) => typeof id === 'string' && /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/.test(id);

// what the agent reads: "auto|manual <warm-up s> <length s>" (+ " start"/" stop")
// ("menu": Havi Hub's own tests, app/lab.js: the game counts once it draws)
function controlText({ mode = 'auto', warmup = 10, length = 60, start = false, stop = false } = {}) {
  const m = mode === 'manual' || mode === 'menu' ? mode : 'auto';
  const w = Math.max(0, Math.min(600, Math.round(Number(warmup) || 0)));
  const l = Math.max(5, Math.min(3600, Math.round(Number(length) || 60)));
  return `${m} ${w} ${l}${start ? ' start' : ''}${stop ? ' stop' : ''}\n`;
}

// JDK_JAVA_OPTIONS for the game: the agent, after what the person already
// had there. (Not JAVA_TOOL_OPTIONS: the engine removes that one from the
// game's environment. JDK_JAVA_OPTIONS is read by the java launcher of Java 9
// and newer, which takes a path with spaces in quotes.)
function toolOptions(jar, run, existing = '') {
  const s = String(jar);
  const opt = /\s/.test(s) ? `"-javaagent:${s}=${run}"` : `-javaagent:${s}=${run}`;
  const before = String(existing || '').trim();
  return before ? `${before} ${opt}` : opt;
}

// The agent's .jsonl: { header, samples, end }
function parseSamples(text) {
  const out = { header: null, samples: [], end: null };
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue; // a line cut by a game that ended mid-write
    }
    if (!o) continue;
    if (o.type === 'header') out.header = o;
    else if (o.type === 'end') out.end = o;
    else if (o.type === 's') out.samples.push(o);
  }
  return out;
}

const round = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
// the value below which p% of them are (nearest rank)
function percentile(a, p) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.max(0, Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1))];
}
function spread(a) {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
}

// The statistics of a run. FPS are per second (Minecraft's own counter), so
// "1% low" is the 1st percentile of those seconds, not of single frames.
function stats(samples) {
  const s = (samples || []).filter((x) => x && typeof x === 'object');
  const nums = (k, ok = (v) => Number.isFinite(v)) => s.map((x) => x[k]).filter(ok);
  const fps = nums('fps', (v) => Number.isFinite(v) && v >= 0);
  const mspt = nums('mspt', (v) => Number.isFinite(v) && v > 0);
  const tps = mspt.map((m) => Math.min(20, 1000 / m));
  const heap = nums('heap');
  const cpu = nums('cpu');
  const sysCpu = nums('sysCpu');
  const gc = nums('gc');
  const gcMs = nums('gcMs');
  const seconds = s.length;
  return {
    seconds,
    fps: fps.length ? { avg: round(mean(fps)), median: percentile(fps, 50), min: Math.min(...fps), max: Math.max(...fps), low1: percentile(fps, 1), low5: percentile(fps, 5), stddev: round(spread(fps)) } : null,
    mspt: mspt.length ? { avg: round(mean(mspt), 2), median: round(percentile(mspt, 50), 2), p95: round(percentile(mspt, 95), 2), max: round(Math.max(...mspt), 2) } : null,
    tps: tps.length ? { avg: round(mean(tps), 2), min: round(Math.min(...tps), 2) } : null,
    heap: heap.length ? { avg: Math.round(mean(heap)), max: Math.max(...heap) } : null,
    gc: gc.length ? { count: gc.reduce((a, b) => a + b, 0), ms: gcMs.reduce((a, b) => a + b, 0), perMinute: round((gc.reduce((a, b) => a + b, 0) / Math.max(1, seconds)) * 60), timePct: round((gcMs.reduce((a, b) => a + b, 0) / Math.max(1, seconds * 1000)) * 100, 2) } : null,
    cpu: cpu.length ? { avg: round(mean(cpu)), max: round(Math.max(...cpu)) } : null,
    sysCpu: sysCpu.length ? { avg: round(mean(sysCpu)) } : null,
    threads: nums('threads').length ? Math.max(...nums('threads')) : null,
  };
}

// options.txt settings that change performance (the rest don't go in a run)
const OPTION_KEYS = ['renderDistance', 'simulationDistance', 'graphicsMode', 'fancyGraphics', 'maxFps', 'enableVsync', 'inactivityFpsLimit', 'fullscreen', 'renderClouds', 'entityDistanceScaling', 'biomeBlendRadius', 'mipmapLevels', 'particles', 'ao', 'entityShadows', 'prioritizeChunkUpdates', 'guiScale', 'overrideWidth', 'overrideHeight'];
function pickOptions(lines) {
  const out = {};
  for (const k of OPTION_KEYS) if (lines.has(k)) out[k] = String(lines.get(k));
  return out;
}

// For a run Minecraft draws as fast as it can: no FPS cap (260 is
// "Unlimited"), no VSync, and not the cap for nobody touching anything (from
// 1.21.2, by default: 30 FPS after a minute, 10 after ten), which a test that
// asks not to touch anything would always hit. And the whole screen, at the
// screen's own resolution (no fullscreenResolution: a mode of its own would
// make runs on the same computer differ): a window's size depends on the
// desktop (a tiling Wayland compositor gives it a tile, half the screen…).
// Only for a run: Havi Hub puts the profile's own back afterwards
// (restoreRunOptions).
const RUN_OPTIONS = { maxFps: '260', enableVsync: 'false', inactivityFpsLimit: '"minimized"', fullscreen: 'true' };
// settings a run takes out (and puts back afterwards)
const RUN_REMOVED = ['fullscreenResolution'];

function optionsEol(text) {
  return /\r\n/.test(text) ? '\r\n' : '\n';
}

// options.txt with the run's settings: { text, changed: { key: [before,
// after] } } (before null: the file didn't have it). inactivityFpsLimit is
// added only where the game knows it (1.21.2 on; a name we can't read too:
// a snapshot, most likely newer)
function applyRunOptions(text, mcVersion) {
  const eol = optionsEol(text);
  const lines = String(text).split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const changed = {};
  const seen = new Set();
  const out = lines.map((line) => {
    const i = line.indexOf(':');
    const k = i > 0 ? line.slice(0, i) : '';
    if (RUN_REMOVED.includes(k)) {
      if (!changed[k]) changed[k] = [line.slice(i + 1), null];
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(RUN_OPTIONS, k) || seen.has(k)) return line;
    seen.add(k);
    const before = line.slice(i + 1);
    if (before === RUN_OPTIONS[k]) return line;
    changed[k] = [before, RUN_OPTIONS[k]];
    return `${k}:${RUN_OPTIONS[k]}`;
  });
  const v = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(mcVersion || ''));
  const knowsInactivity = !v || Number(v[1]) > 1 || Number(v[2]) > 21 || (Number(v[2]) === 21 && Number(v[3] || 0) >= 2);
  if (!seen.has('inactivityFpsLimit') && knowsInactivity) {
    out.push(`inactivityFpsLimit:${RUN_OPTIONS.inactivityFpsLimit}`);
    changed.inactivityFpsLimit = [null, RUN_OPTIONS.inactivityFpsLimit];
  }
  if (!seen.has('fullscreen')) {
    out.push(`fullscreen:${RUN_OPTIONS.fullscreen}`);
    changed.fullscreen = [null, RUN_OPTIONS.fullscreen];
  }
  return { text: out.filter((l) => l !== null).join(eol) + eol, changed };
}

// And back: each setting the run changed gets the profile's value again,
// unless it was changed meanwhile (in the game, during the run: that stays)
function restoreRunOptions(text, changed) {
  const eol = optionsEol(text);
  const ok = (x) => x === null || (typeof x === 'string' && !/[\r\n]/.test(x));
  const back = {};
  const removed = {};
  for (const [k, pair] of Object.entries(changed || {})) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    if (Object.prototype.hasOwnProperty.call(RUN_OPTIONS, k) && ok(pair[0]) && typeof pair[1] === 'string' && ok(pair[1])) back[k] = pair;
    else if (RUN_REMOVED.includes(k) && typeof pair[0] === 'string' && ok(pair[0]) && pair[1] === null) removed[k] = pair[0];
  }
  const lines = String(text).split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const out = [];
  for (const line of lines) {
    const i = line.indexOf(':');
    const k = i > 0 ? line.slice(0, i) : '';
    // (one chosen in the game during the run stays)
    if (removed[k] !== undefined) delete removed[k];
    if (!back[k] || line.slice(i + 1) !== back[k][1]) out.push(line);
    else if (back[k][0] !== null) out.push(`${k}:${back[k][0]}`);
  }
  for (const [k, v] of Object.entries(removed)) out.push(`${k}:${v}`);
  return out.join(eol) + eol;
}

// Mods that lower the FPS on their own when the game is in the background or
// idle: Dynamic FPS (by default 1 FPS when its window isn't the active one),
// FPS Reducer. With the game in front and in use they do nothing, so a run
// pauses them (one that asks not to touch anything would always meet them)
function fpsLimiter(m) {
  const id = String((m && m.modId) || '').toLowerCase();
  if (['dynamic_fps', 'dynamicfps', 'fpsreducer', 'fps_reducer'].includes(id)) return true;
  return !id && /^(dynamic ?fps|fps ?reducer)\b/i.test(String((m && m.name) || ''));
}

// Two lists of mods ({ name, version, file }): what is only in one, and what
// has another version
function modDiff(a = [], b = []) {
  const key = (m) => String(m.modId || m.name || m.file || '').toLowerCase();
  const A = new Map(a.map((m) => [key(m), m]));
  const B = new Map(b.map((m) => [key(m), m]));
  return {
    onlyA: [...A.keys()].filter((k) => !B.has(k)).map((k) => A.get(k)),
    onlyB: [...B.keys()].filter((k) => !A.has(k)).map((k) => B.get(k)),
    changed: [...A.keys()].filter((k) => B.has(k) && String(A.get(k).version || '') !== String(B.get(k).version || '')).map((k) => ({ a: A.get(k), b: B.get(k) })),
  };
}

// A short name for the Java of a run: "GraalVM CE 25.0.1", "OpenJDK 21.0.9"…
// The build's own name is in java.vendor.version when it has one ("Oracle
// GraalVM 25.6.5.1+4.1", "Temurin-21.0.5+11", "Zulu21.38+21-CA"…); the
// version shown is always Java's.
function javaLabel(h) {
  if (!h) return '';
  const vm = String(h['java.vm.name'] || '');
  const runtime = String(h['java.runtime.name'] || '');
  const version = String(h['java.runtime.version'] || h['java.version'] || '');
  const vendor = String(h['java.vm.vendor'] || h['java.vendor'] || '');
  const build = String(h['java.vendor.version'] || '');
  const all = `${vm} ${runtime} ${vendor} ${build}`;
  let name;
  if (/graal/i.test(all) || /jvmci/i.test(version)) name = /\bCE\b|community/i.test(all) ? 'GraalVM CE' : 'GraalVM';
  else if (/openj9|semeru/i.test(all)) name = 'OpenJ9';
  else if (/zulu/i.test(all)) name = 'Zulu';
  else if (/temurin|adoptium/i.test(all)) name = 'Temurin';
  else if (/corretto|amazon/i.test(all)) name = 'Corretto';
  else if (/microsoft/i.test(all)) name = 'Microsoft';
  else if (/jetbrains/i.test(all)) name = 'JetBrains';
  else if (/oracle/i.test(vendor) && !/openjdk/i.test(vm + runtime)) name = 'Oracle';
  else name = 'OpenJDK';
  return `${name} ${version}`.trim();
}

module.exports = { DIR, LENGTHS, WARMUPS, STANDARD, runOptions, newRunId, validRun, controlText, toolOptions, parseSamples, stats, percentile, pickOptions, OPTION_KEYS, RUN_OPTIONS, RUN_REMOVED, applyRunOptions, restoreRunOptions, fpsLimiter, modDiff, javaLabel };
