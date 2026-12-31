// Windows' processes, asked to Havi Hub's own program (prism/winprocs.js), and
// the engine without windows there (prism/offscreen.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { WinProcs } = require('../src/main/prism/winprocs');
const offscreen = require('../src/main/prism/offscreen');
const { TESTED_VERSION } = require('../src/main/engine');

// a stand-in for the program: node, with these answers
function procs(answers, opts) {
  let opened = 0;
  const p = new WinProcs(() => 'x', {
    start: (_exe, args, o) => {
      assert.deepEqual(args, ['--procs']);
      opened++;
      return spawn(process.execPath, ['-e', `const a = ${JSON.stringify(answers)}; require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => l in a && console.log(a[l]))`], o);
    },
    ...opts,
  });
  return { p, opened: () => opened };
}

test('a process: what it did, and what is under it', async () => {
  const { p, opened } = procs({ 's 12': 's 12 100 900 42 20:javaw.exe,21:havihub-sandbox.exe', 's 13': 's 13 0 0 0 ', 's 14': 's 14 gone', j: 'j 2', 'e C:\\e': 'e 5,6', 'e C:\\f': 'e' });
  const all = await Promise.all([p.sample(12), p.sample(13), p.sample(14), p.javas(), p.hiddenEngines('C:\\e'), p.hiddenEngines('C:\\f')]);
  assert.deepEqual(all, [{ written: 100, io: 900, cpu: 42, children: [{ pid: 20, comm: 'java' }, { pid: 21, comm: 'havihub-sandbox' }] }, { written: 0, io: 0, cpu: 0, children: [] }, null, 2, [5, 6], []]);
  assert.equal(opened(), 1);
  p.close();
});

test('no program, or one that does not answer: not known, and asked again to a new one', async () => {
  assert.equal(await new WinProcs().sample(1), null);
  assert.equal(await new WinProcs().javas(), null);
  assert.equal(await new WinProcs(() => path.join(os.tmpdir(), 'nothing-here.exe')).javas(), null);
  const { p, opened } = procs({ j: 'j 1' }, { answer: 1500 });
  const [a, b] = await Promise.all([p.sample(1), p.javas()]);
  assert.deepEqual([a, b], [null, null]);
  assert.equal(await p.javas(), 1);
  assert.equal(opened(), 2);
  p.close();
});

test('the plugin goes only into an engine with the very same Qt', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-offscreen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plugin = path.join(dir, 'qoffscreen.dll');
  fs.writeFileSync(plugin, 'plugin');
  const engine = (name, qt) => {
    fs.mkdirSync(path.join(dir, name, 'platforms'), { recursive: true });
    fs.writeFileSync(path.join(dir, name, 'Qt6Core.dll'), Buffer.concat([Buffer.alloc(100), Buffer.from(qt), Buffer.alloc(100)]));
    return path.join(dir, name, 'prismlauncher.exe');
  };
  const good = engine('good', offscreen.BUILD);
  assert.equal(await offscreen.ready(good, plugin), true);
  assert.equal(fs.readFileSync(path.join(dir, 'good', 'platforms', 'qoffscreen.dll'), 'utf8'), 'plugin');
  for (const [name, qt] of [['old', offscreen.BUILD.toString().replace(offscreen.QT, '6.8.1')], ['mingw', `Qt ${offscreen.QT} (x86_64-little_endian-llp64 shared (dynamic) release build; by Clang`]]) {
    assert.equal(await offscreen.ready(engine(name, qt), plugin), false);
    assert.equal(fs.existsSync(path.join(dir, name, 'platforms', 'qoffscreen.dll')), false);
  }
  assert.equal(await offscreen.ready(good, null), false);
});

// a newer engine can bring another Qt: this says to look (scripts/engine-hidden-test.mjs)
test('the plugin is of the Qt of the engine Havi Hub installs', () => {
  assert.deepEqual([TESTED_VERSION, offscreen.QT], ['12.0.0', '6.11.2']);
});

test("Windows' two builds of the engine: the one without windows, where Microsoft's runtime is", async (t) => {
  const { buildsFor } = require('../src/main/engine');
  const { hasVcRuntime, versionOf } = require('../src/main/util/vcruntime');
  const names = (o) => buildsFor('12.0.0', { platform: 'win32', arch: 'x64', ...o }).then((l) => l.map((n) => (/MSVC/.test(n) ? 'MSVC' : 'MinGW')));
  assert.deepEqual(await names({ runtime: async () => true }), ['MSVC', 'MinGW']);
  assert.deepEqual(await names({ runtime: async () => false }), ['MinGW']);
  // it didn't start here: not that one again
  assert.deepEqual(await names({ runtime: async () => true, noMsvc: true }), ['MinGW']);
  assert.equal((await buildsFor('12.0.0', { platform: 'linux', arch: 'x64', runtime: async () => false })).length, 1);

  const dll = (major, minor) => {
    const b = Buffer.alloc(300);
    Buffer.from([0xbd, 0x04, 0xef, 0xfe]).copy(b, 100);
    b.writeUInt32LE(((major << 16) | minor) >>> 0, 108);
    return b;
  };
  assert.deepEqual(versionOf(dll(14, 44)), [14, 44]);
  assert.equal(versionOf(Buffer.from('nothing')), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-vc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (v) => ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'].forEach((f) => fs.writeFileSync(path.join(dir, f), dll(...v)));
  assert.equal(await hasVcRuntime(dir), false);
  put([14, 44]);
  assert.equal(await hasVcRuntime(dir), true);
  put([14, 29]);
  assert.equal(await hasVcRuntime(dir), false);
});

test("the program that hides the engine's windows: opened first, and waited for", async () => {
  const { coverWindows } = require('../src/main/winhelper');
  const run = (code) => (_exe, args, o) => {
    assert.deepEqual(args.slice(0, 4), ['--dir', 'E', '--hide', '1']);
    return spawn(process.execPath, ['-e', code], o);
  };
  const stop = await coverWindows({ engineDir: 'E', helper: 'x', start: run("console.log('ready'); setInterval(() => {}, 1000)") });
  assert.equal(typeof stop, 'function');
  stop();
  assert.equal(await coverWindows({ engineDir: 'E', helper: 'x', start: run('process.exit(0)') }), null);
  assert.equal(await coverWindows({ engineDir: 'E', helper: 'x', wait: 300, start: run('setInterval(() => {}, 1000)') }), null);
  assert.equal(await coverWindows({ engineDir: 'E', helper: null }), null);
});
