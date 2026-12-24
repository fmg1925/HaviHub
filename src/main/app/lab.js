// Havi Hub tries things in a profile by itself, starting its game several
// times (one test at a time, with the measuring agent: app/bench.js runOnce):
//   - bisect: which mod makes the game crash. Half the mods are turned off
//     (with the mods that need them), the game is started, and what it does
//     says which half has it, until one mod is left.
//   - fpsCost: how many FPS each of some mods costs, in the standard test
//     world: the profile as it is, then without each of them.
//   - javaTune: which Java and which garbage collector run this profile best,
//     in the standard test world, with the profile's own settings first.
// The profile goes back to how it was after each test (bench.js puts its
// mods and Java settings back), and its history keeps a point from before
// (history.js). One at a time; nothing else may be playing meanwhile.
const path = require('node:path');
const fsp = require('node:fs/promises');
const { UserError } = require('../../shared/usertext');
const { hashFile } = require('../util/hash');
const jarinfo = require('../jarinfo');
const { LIMITS } = require('../../shared/limits');

// ------------------------------------------------------------ the searches
// Which mod breaks the game, by halves. files: the profile's mods (enabled);
// dependents: file → the files that can't run without it (jarinfo.dependents).
// next() → { disable: [files] } (the test to run) or { done, culprit | why };
// report(failed) tells how that test went.
class Bisect {
  constructor(files, dependents) {
    this.all = [...files];
    this.deps = dependents;
    this.suspects = new Set(files);
    this.off = new Set(); // turned off for good: the crash happens without them
    this.pending = null;
    this.reproduced = false;
    // a test passed: the culprit is among the mods turned off then (without
    // one, the last suspect is tested off too: the game may crash without mods)
    this.passed = false;
    this.verifying = false;
    this.steps = 0;
  }

  closure(set) {
    const out = new Set(set);
    for (const f of set) for (const d of this.deps.get(f) || []) out.add(d);
    return out;
  }

  // the half to turn off: mods nobody needs first; smaller when needing
  // takes the whole lot with it
  split() {
    const list = [...this.suspects].sort((a, b) => (this.deps.get(a) || new Set()).size - (this.deps.get(b) || new Set()).size || a.localeCompare(b));
    for (let size = Math.ceil(list.length / 2); size >= 1; size = size > 1 ? Math.ceil(size / 2) : 0) {
      const half = this.closure(list.slice(0, size));
      if ([...this.suspects].some((f) => !half.has(f))) return half;
      if (size === 1) break;
    }
    // each mod takes all the others with it: one at a time
    for (const f of list) {
      const one = this.closure([f]);
      if ([...this.suspects].some((x) => !one.has(x))) return one;
    }
    return null;
  }

  next() {
    if (!this.reproduced) {
      this.pending = new Set();
      return { disable: [], reproduce: true };
    }
    if (this.suspects.size === 0) return { done: true, why: 'no-mod' };
    if (this.suspects.size === 1) {
      if (this.passed) return { done: true, culprit: [...this.suspects][0] };
      this.verifying = true;
      this.pending = this.closure(this.suspects);
      return { disable: [...new Set([...this.off, ...this.pending])] };
    }
    const half = this.split();
    if (!half) return { done: true, why: 'together', suspects: [...this.suspects] };
    this.pending = half;
    return { disable: [...new Set([...this.off, ...half])] };
  }

  // failed: the game crashed (or never started) in the test
  report(failed) {
    this.steps++;
    const half = this.pending;
    this.pending = null;
    if (!this.reproduced) {
      if (!failed) return { done: true, why: 'not-reproduced' };
      this.reproduced = true;
      return null;
    }
    if (!failed) this.passed = true;
    if (this.verifying) {
      this.verifying = false;
      // crashes with every mod off: no mod is to blame
      if (failed) {
        for (const f of half) this.suspects.delete(f);
        return { done: true, why: 'no-mod' };
      }
      return null;
    }
    if (failed) {
      // it isn't in what was off: that stays off
      for (const f of half) {
        this.off.add(f);
        this.suspects.delete(f);
      }
    } else {
      for (const f of [...this.suspects]) if (!half.has(f)) this.suspects.delete(f);
    }
    return null;
  }
}

// The mods worth measuring when the person doesn't pick: the biggest that no
// other mod needs (content mods, not libraries), at most `max`
function fpsCandidates(items, dependents, max = 8) {
  return items
    .filter((m) => !(dependents.get(m.file) || new Set()).size)
    .sort((a, b) => b.size - a.size)
    .slice(0, max)
    .map((m) => m.file);
}

// The garbage collector options a test sets (and the profile's own ones taken
// out, so two never meet: Java refuses to start with two)
const GC_FLAG = /^-XX:[+-](Use\w*GC|ZGenerational|UseLargePages|UseTransparentHugePages|ParallelRefProcEnabled|AlwaysPreTouch|DisableExplicitGC|PerfDisableSharedMem|G1\w+|Max(GC|Tenuring)\w*|InitiatingHeapOccupancyPercent|SurvivorRatio)|^-XX:(G1\w+|MaxGCPauseMillis|InitiatingHeapOccupancyPercent|SurvivorRatio|MaxTenuringThreshold|ConcGCThreads|ParallelGCThreads)=/;
function splitArgs(s) {
  return String(s || '')
    .split(/\s+/)
    .filter(Boolean);
}
const G1_TUNED = ['-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200', '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:+AlwaysPreTouch', '-XX:G1NewSizePercent=30', '-XX:G1MaxNewSizePercent=40', '-XX:G1HeapRegionSize=8M', '-XX:G1ReservePercent=20', '-XX:G1HeapWastePercent=5', '-XX:G1MixedGCCountTarget=4', '-XX:InitiatingHeapOccupancyPercent=15', '-XX:G1MixedGCLiveThresholdPercent=90', '-XX:G1RSetUpdatingPauseTimePercent=5', '-XX:SurvivorRatio=32', '-XX:+PerfDisableSharedMem', '-XX:MaxTenuringThreshold=1'];

function gcOptions(major) {
  const out = [{ key: 'g1', label: 'G1 (el de Java)', args: [] }, { key: 'g1-tuned', label: 'G1 afinado', args: G1_TUNED }];
  // generational ZGC: a flag from 21 to 22, the only one from 23
  if (major >= 21) out.push({ key: 'zgc', label: 'ZGC generacional', args: major >= 23 ? ['-XX:+UseZGC'] : ['-XX:+UseZGC', '-XX:+ZGenerational'] });
  if (major >= 17) out.push({ key: 'shenandoah', label: 'Shenandoah', args: ['-XX:+UseShenandoahGC'] });
  return out;
}

// The tests of javaTune: the profile as it is first, then each Java the game
// accepts with each collector. javas: [{ path, major, vendor, version }];
// accepted: the Java majors the game accepts (empty: any); current: its
// JvmArgs. At most `max`.
function javaVariants(javas, accepted, current, max = 8) {
  const own = splitArgs(current).filter((a) => !GC_FLAG.test(a));
  const ok = javas.filter((j) => j && j.path && Number.isInteger(j.major) && (!accepted.length || accepted.includes(j.major)));
  // one of each (vendor, major): the newest version
  const byKind = new Map();
  for (const j of ok) {
    const k = `${String(j.vendor || '').toLowerCase()}|${j.major}`;
    if (!byKind.has(k) || String(j.version).localeCompare(String(byKind.get(k).version), undefined, { numeric: true }) > 0) byKind.set(k, j);
  }
  const list = [...byKind.values()].sort((a, b) => b.major - a.major);
  const out = [{ key: 'current', label: 'Como está ahora', cfg: null }];
  for (const j of list) {
    for (const gc of gcOptions(j.major)) {
      if (out.length >= max) break;
      out.push({
        key: `${j.major}-${String(j.vendor || '').slice(0, 20)}-${gc.key}`,
        label: `Java ${j.major}${j.vendor ? ` (${j.vendor})` : ''} · ${gc.label}`,
        java: { path: j.path, major: j.major, vendor: j.vendor || '', version: j.version || '' },
        gc: gc.key,
        cfg: { OverrideJavaLocation: 'true', AutomaticJava: 'false', JavaPath: j.path, OverrideJavaArgs: 'true', JvmArgs: [...own, ...gc.args].join(' ') },
      });
    }
  }
  return out;
}

// ------------------------------------------------------------ running them
let session = null; // { kind, id, cancelled, status }

function publicStatus() {
  if (!session) return null;
  const { kind, id, name, status, log, result, startedAt } = session;
  return { kind, id, name, startedAt, ...status, log: log.slice(-50), result: result || null };
}

class Lab {
  // deps: { runTest(id, opts) → { result, reason } (bench.runOnce), launcher,
  //         instances, content, history, cache (jarinfo), findJavas, accepted(id), emit }
  constructor(deps) {
    this.d = deps;
  }

  status() {
    return publicStatus();
  }

  emit() {
    this.d.emit('lab:status', publicStatus());
  }

  async start(kind, id, opts = {}) {
    if (session && !session.finished) throw new UserError('Ya hay una prueba en curso en un perfil. Espera a que termine o detenla.');
    if (this.d.launcher.anyEngineRunning()) throw new UserError('Cierra los juegos abiertos antes de probar.');
    if (!['bisect', 'fpsCost', 'javaTune'].includes(kind)) throw new Error('unknown test');
    const inst = await this.d.instances.get(id);
    // the meter needs Java 9 (with 8 every test would look like a crash);
    // one that isn't known goes on
    const major = this.d.javaMajor ? await this.d.javaMajor(id).catch(() => 0) : 0;
    if (major && major < 9) throw new UserError('Este perfil usa Java {major} y las pruebas necesitan Java 9 o más nueva. Elige otra en sus opciones.', { major });
    session = { kind, id, name: inst.name, startedAt: Date.now(), status: { phase: 'preparing' }, log: [], result: null, cancelled: false, finished: false };
    this.emit();
    // a point to come back to, whatever happens
    if (this.d.history) await this.d.history.snapshot(id, { reason: 'lab' }).catch(() => {});
    const run = kind === 'bisect' ? this.bisect(id, opts) : kind === 'fpsCost' ? this.fpsCost(id, opts) : this.javaTune(id, opts);
    run
      .then((result) => {
        if (session) session.result = result;
      })
      .catch((e) => {
        if (session) session.result = { error: String((e && e.message) || e), i18n: e && e.i18n };
      })
      .finally(() => {
        if (!session) return;
        session.finished = true;
        session.status = { phase: session.cancelled ? 'cancelled' : 'done' };
        this.emit();
      });
    return publicStatus();
  }

  async cancel() {
    if (!session || session.finished) return publicStatus();
    session.cancelled = true;
    session.status = { ...session.status, phase: 'cancelling' };
    this.emit();
    // the test running now ends with its game
    if (this.d.launcher.isRunning(session.id)) await Promise.resolve(this.d.launcher.stop(session.id)).catch((e) => console.error('lab stop', e.message));
    return publicStatus();
  }

  dismiss() {
    if (session && session.finished) session = null;
    this.emit();
  }

  step(status, line) {
    session.status = { ...status };
    if (line) session.log.push({ at: Date.now(), ...line });
    this.emit();
  }

  // the profile's enabled mods, with what is in them
  async mods(id) {
    const { items } = await this.d.content.list(id, 'mods');
    const list = [];
    for (const it of items) {
      if (it.isDir || !it.enabled || !/\.jar$/i.test(it.baseName)) continue;
      const sha1 = await hashFile(it.path, 'sha1').catch(() => null);
      const info = sha1 && this.d.cache ? await this.d.cache.get(it.path, sha1).catch(() => null) : null;
      list.push({ file: it.baseName, name: it.name || it.baseName, size: it.size, info: info || { mods: [], nested: [] } });
    }
    return list;
  }

  async test(id, opts) {
    if (session.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
    const r = await this.d.runTest(id, opts);
    if (session.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
    return r;
  }

  // ---------------------------------------------------- which mod crashes
  async bisect(id, opts) {
    const mods = await this.mods(id);
    if (!mods.length) throw new UserError('Este perfil no tiene mods activados.');
    const { dependents } = jarinfo.dependents(mods.map((m) => ({ file: m.file, info: m.info })));
    const world = opts.test === 'world';
    const search = new Bisect(mods.map((m) => m.file), dependents);
    const nameOf = (f) => (mods.find((m) => m.file === f) || {}).name || f;
    // log2 of the mods, and the first test
    const expected = Math.ceil(Math.log2(Math.max(2, mods.length))) + 1;
    for (;;) {
      const n = search.ended || search.next();
      if (n.done) {
        const culprit = n.culprit ? { file: n.culprit, name: nameOf(n.culprit), needed: [...(dependents.get(n.culprit) || [])].map((f) => ({ file: f, name: nameOf(f) })) } : null;
        return { kind: 'bisect', culprit, why: n.why || null, suspects: (n.suspects || []).map((f) => ({ file: f, name: nameOf(f) })), tests: search.steps, mods: mods.length };
      }
      this.step({ phase: 'testing', step: search.steps + 1, total: Math.max(expected, search.steps + 1), suspects: search.suspects.size, off: n.disable.length });
      const r = await this.test(id, { scenario: world ? 'standard' : 'free', mode: 'menu', warmup: world ? 5 : 0, length: world ? 30 : 20, variant: { disable: n.disable } });
      const outcome = outcomeOf(r);
      if (outcome === 'error') throw new UserError('No se pudo hacer una prueba: {why}', { why: r.reason || '?' });
      session.log.push({ at: Date.now(), step: search.steps + 1, off: n.disable.length, suspects: search.suspects.size, crashed: outcome === 'failed', reproduce: Boolean(n.reproduce) });
      const end = search.report(outcome === 'failed');
      if (end && end.done) search.ended = end;
    }
  }

  // ---------------------------------------------------- FPS of each mod
  async fpsCost(id, opts) {
    const mods = await this.mods(id);
    const { dependents } = jarinfo.dependents(mods.map((m) => ({ file: m.file, info: m.info })));
    const wanted = Array.isArray(opts.files) && opts.files.length ? opts.files.filter((f) => mods.some((m) => m.file === f)).slice(0, 12) : fpsCandidates(mods, dependents);
    if (!wanted.length) throw new UserError('No hay mods para medir en este perfil.');
    const total = wanted.length + 1;
    this.step({ phase: 'testing', step: 1, total, current: '' });
    const base = statsOf(await this.test(id, { scenario: 'standard', warmup: 10, length: 40 }));
    if (!base) throw new UserError('No se pudo medir el juego con todos sus mods. Prueba primero una medición normal.');
    const out = [];
    for (let i = 0; i < wanted.length; i++) {
      const f = wanted[i];
      const off = [f, ...(dependents.get(f) || [])];
      const name = (mods.find((m) => m.file === f) || {}).name || f;
      this.step({ phase: 'testing', step: i + 2, total, current: name });
      const s = statsOf(await this.test(id, { scenario: 'standard', warmup: 10, length: 40, variant: { disable: off } }));
      out.push({ file: f, name, off: off.length - 1, stats: s, cost: s ? { avg: s.avg - base.avg, p1: s.p1 - base.p1 } : null });
    }
    out.sort((a, b) => (b.cost ? b.cost.avg : -Infinity) - (a.cost ? a.cost.avg : -Infinity));
    return { kind: 'fpsCost', base, mods: out };
  }

  // ---------------------------------------------------- the best Java
  async javaTune(id) {
    const settings = await this.d.instances.getSettings(id);
    // the arguments the game gets now: the profile's own, or the general ones
    const own = String(settings.OverrideJavaArgs) === 'true' ? settings.JvmArgs || '' : this.d.globalJvmArgs ? await this.d.globalJvmArgs().catch(() => '') : '';
    const variants = javaVariants(await this.d.findJavas(), await this.d.accepted(id), own);
    if (variants.length < 2) throw new UserError('No tienes otra Java compatible con este Minecraft. Instala una (por ejemplo GraalVM) y prueba otra vez.');
    const out = [];
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      this.step({ phase: 'testing', step: i + 1, total: variants.length, current: v.label });
      const r = await this.test(id, { scenario: 'standard', warmup: 15, length: 45, variant: v.cfg ? { cfg: v.cfg } : null });
      out.push({ key: v.key, label: v.label, java: v.java || null, gc: v.gc || null, cfg: v.cfg, stats: statsOf(r), ended: r.reason });
    }
    const scored = out.filter((x) => x.stats);
    // the 1% lows first (stutter is what is felt), then the average
    scored.sort((a, b) => b.stats.p1 - a.stats.p1 || b.stats.avg - a.stats.avg);
    return { kind: 'javaTune', variants: out, best: scored[0] ? scored[0].key : null };
  }

  // a javaTune result made the profile's settings
  async applyJava(id, cfg) {
    const keys = ['OverrideJavaLocation', 'AutomaticJava', 'JavaPath', 'OverrideJavaArgs', 'JvmArgs'];
    const patch = {};
    for (const k of keys) if (cfg && typeof cfg[k] === 'string') patch[k] = cfg[k];
    // (never cut in the middle of an argument)
    if ((patch.JvmArgs || '').length > LIMITS.javaArgs || (patch.JavaPath || '').length > LIMITS.path) return false;
    if (!patch.JavaPath) return false;
    const st = await fsp.stat(patch.JavaPath).catch(() => null);
    if (!st || !st.isFile() || !path.isAbsolute(patch.JavaPath)) return false;
    await this.d.instances.setSettings(id, patch);
    return true;
  }
}

// how a test went: passed (the game ran its seconds), failed (it crashed,
// closed or never started) or error (the test itself couldn't run)
function outcomeOf(r) {
  const reason = r && r.reason;
  // the time ran out and the meter was never heard from: nothing is known of the game
  if (reason === 'timeout' && r.heard === false) return 'error';
  if (reason === 'complete') return 'passed';
  if (['crashed', 'game-closed', 'timeout', 'left-world'].includes(reason)) return 'failed';
  if (r && r.result && r.result.end === 'crashed') return 'failed';
  return 'error';
}

function statsOf(r) {
  const s = r && r.result && r.result.stats;
  if (!s || r.reason !== 'complete') return null;
  const fps = s.fps || s;
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return { avg: n(fps.avg), p1: n(fps.p1 !== undefined ? fps.p1 : fps.low1), p5: n(fps.p5 !== undefined ? fps.p5 : fps.low5), median: n(fps.median) };
}

module.exports = { Lab, Bisect, fpsCandidates, javaVariants, gcOptions, outcomeOf, statsOf, GC_FLAG };
