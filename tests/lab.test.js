// Havi Hub's own tests of a profile (src/main/app/lab.js): the search for the
// mod that crashes the game, the mods worth measuring, and the Javas tried
const test = require('node:test');
const assert = require('node:assert/strict');
const { Lab, Bisect, fpsCandidates, javaVariants, outcomeOf, statsOf, GC_FLAG } = require('../src/main/app/lab');

// runs the search against a game that crashes when `bad` (a set of files
// that must all be on) is on; returns what it found and how many tests it took
function run(files, deps, crashes) {
  const b = new Bisect(files, deps);
  for (let i = 0; i < 200; i++) {
    const n = b.next();
    if (n.done) return { ...n, steps: b.steps };
    const on = new Set(files.filter((f) => !n.disable.includes(f)));
    const r = b.report(crashes(on));
    if (r && r.done) return { ...r, steps: b.steps };
  }
  throw new Error('no end');
}

const mods = (n) => Array.from({ length: n }, (_, i) => `mod${String(i).padStart(3, '0')}.jar`);

test('the mod that crashes the game is found in about log2(n) tests', () => {
  const files = mods(200);
  for (const bad of ['mod000.jar', 'mod137.jar', 'mod199.jar']) {
    const r = run(files, new Map(), (on) => on.has(bad));
    assert.equal(r.culprit, bad);
    assert.ok(r.steps <= 10, `${r.steps} tests`);
  }
});

test('a library is never turned off without the mods that need it', () => {
  const files = ['lib.jar', 'a.jar', 'b.jar', 'c.jar', 'd.jar'];
  // a and b need lib: turning lib off takes them too
  const deps = new Map([['lib.jar', new Set(['a.jar', 'b.jar'])]]);
  const seen = [];
  const r = run(files, deps, (on) => {
    seen.push(on);
    // a game without lib but with a or b would crash for the wrong reason
    if (!on.has('lib.jar') && (on.has('a.jar') || on.has('b.jar'))) throw new Error('broken set tested');
    return on.has('c.jar');
  });
  assert.equal(r.culprit, 'c.jar');
  // and the culprit can be the library itself
  const r2 = run(files, deps, (on) => on.has('lib.jar'));
  assert.equal(r2.culprit, 'lib.jar');
});

test('a game that does not crash with all its mods, or crashes without any', () => {
  assert.equal(run(mods(10), new Map(), () => false).why, 'not-reproduced');
  assert.equal(run(mods(10), new Map(), () => true).why, 'no-mod');
});

test('a crash that needs two mods together ends with them as suspects or one of them', () => {
  const files = mods(16);
  const r = run(files, new Map(), (on) => on.has('mod003.jar') && on.has('mod012.jar'));
  // halving finds one of the pair (the other one is still on when it is tested)
  assert.ok(r.culprit === 'mod003.jar' || r.culprit === 'mod012.jar' || (r.suspects || []).length, JSON.stringify(r));
});

test('mods worth measuring: the biggest that nothing needs', () => {
  const items = [
    { file: 'lib.jar', size: 9e6 },
    { file: 'big.jar', size: 8e6 },
    { file: 'small.jar', size: 1e5 },
    { file: 'mid.jar', size: 2e6 },
  ];
  const deps = new Map([['lib.jar', new Set(['big.jar'])]]);
  assert.deepEqual(fpsCandidates(items, deps, 2), ['big.jar', 'mid.jar']);
});

test('the Javas tried: the profile as it is first, only Javas the game accepts, no two collectors', () => {
  const javas = [
    { path: '/j/25/bin/java', major: 25, vendor: 'Oracle Corporation', version: '25.0.1' },
    { path: '/j/21a/bin/java', major: 21, vendor: 'Arch Linux', version: '21.0.2' },
    { path: '/j/21b/bin/java', major: 21, vendor: 'Arch Linux', version: '21.0.13' },
    { path: '/j/8/bin/java', major: 8, vendor: 'Arch Linux', version: '1.8.0' },
  ];
  const v = javaVariants(javas, [21, 25], '-Xss2m -XX:+UseZGC -XX:MaxGCPauseMillis=50 -Dfoo=bar', 20);
  assert.equal(v[0].key, 'current');
  assert.equal(v[0].cfg, null);
  assert.ok(!v.some((x) => x.java && x.java.major === 8));
  // the newest of each kind of Java
  assert.ok(!v.some((x) => x.java && x.java.path === '/j/21a/bin/java'));
  for (const x of v.slice(1)) {
    const args = x.cfg.JvmArgs.split(' ');
    assert.ok(args.includes('-Xss2m') && args.includes('-Dfoo=bar'), x.cfg.JvmArgs);
    assert.ok(args.filter((a) => /^-XX:\+Use\w+GC$/.test(a)).length <= 1, x.cfg.JvmArgs);
    assert.ok(!args.includes('-XX:MaxGCPauseMillis=50'));
  }
  // what lets the profile's own options work isn't one of the collector's
  const own = '-XX:+UnlockExperimentalVMOptions -XX:+UseJVMCICompiler -XX:+UseG1GC';
  for (const x of javaVariants(javas, [21], own, 20).slice(1)) assert.ok(x.cfg.JvmArgs.startsWith('-XX:+UnlockExperimentalVMOptions -XX:+UseJVMCICompiler'), x.cfg.JvmArgs);
  // generational ZGC: its own flag on 21, the default from 23
  assert.ok(v.find((x) => x.key.startsWith('21-') && x.gc === 'zgc').cfg.JvmArgs.includes('-XX:+ZGenerational'));
  assert.ok(!v.find((x) => x.key.startsWith('25-') && x.gc === 'zgc').cfg.JvmArgs.includes('ZGenerational'));
  assert.ok(GC_FLAG.test('-XX:+UseG1GC') && !GC_FLAG.test('-Xmx4G'));
});

test('the best Java is looked for with the arguments the game gets: the general ones when it has none of its own', async () => {
  const variants = [];
  const settings = { OverrideJavaArgs: 'false', JvmArgs: '-Dold=1' };
  const lab = new Lab({
    launcher: { anyEngineRunning: () => false, isRunning: () => false },
    instances: { get: async () => ({ name: 'P' }), getSettings: async () => settings, setSettings: async (id, p) => Object.assign(settings, p) },
    findJavas: async () => [{ path: process.execPath, major: 21, vendor: 'X', version: '21' }],
    accepted: async () => [21],
    globalJvmArgs: async () => '-Dgeneral=1',
    runTest: async (id, o) => (variants.push(o.variant), { reason: 'timeout' }),
    emit: () => {},
  });
  await lab.start('javaTune', 'P');
  for (let i = 0; i < 100 && !lab.status().result; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(variants.length > 2);
  assert.equal(variants[0], null);
  for (const v of variants.slice(1)) assert.match(v.cfg.JvmArgs, /^-Dgeneral=1 ?/);
  // and what is applied is never cut
  const long = `-Da=${'x'.repeat(5000)}`;
  assert.equal(await lab.applyJava('P', { JavaPath: process.execPath, JvmArgs: long }), true);
  assert.equal(settings.JvmArgs, long);
  assert.equal(await lab.applyJava('P', { JavaPath: process.execPath, JvmArgs: 'x'.repeat(1e6) }), false);
  assert.equal(settings.JvmArgs, long);
});

test('how a test went, and its numbers', () => {
  assert.equal(outcomeOf({ reason: 'complete' }), 'passed');
  assert.equal(outcomeOf({ reason: 'crashed' }), 'failed');
  assert.equal(outcomeOf({ reason: 'timeout' }), 'failed');
  assert.equal(outcomeOf({ reason: 'stopped' }), 'error');
  assert.deepEqual(statsOf({ reason: 'complete', result: { stats: { fps: { avg: 100, low1: 40, low5: 60, median: 98 } } } }), { avg: 100, p1: 40, p5: 60, median: 98 });
  assert.equal(statsOf({ reason: 'crashed', result: { stats: { fps: { avg: 1 } } } }), null);
});

test('a test the meter was never heard from says nothing of the game; with Java 8 none starts', async () => {
  assert.equal(outcomeOf({ reason: 'timeout', heard: false }), 'error');
  assert.equal(outcomeOf({ reason: 'timeout', heard: true }), 'failed');
  let major = 8;
  const lab = new Lab({ emit() {}, launcher: { anyEngineRunning: () => false }, instances: { get: async () => ({ name: 'A' }) }, javaMajor: async () => major });
  const before = lab.status();
  await assert.rejects(lab.start('bisect', 'a'), /Java 9/);
  assert.deepEqual(lab.status(), before);
  // a Java that isn't known doesn't stop it
  major = 0;
  lab.bisect = async () => ({});
  await lab.start('bisect', 'a');
  await new Promise((r) => setTimeout(r, 10));
});
