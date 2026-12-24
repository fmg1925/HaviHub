// Havi Hub's settings, the profiles' and the groups on disk: several changes at
// once, a disk that is full, a file that can't be read or came out damaged, and
// a process stopped in the middle of a save.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { AppConfig } = require('../src/main/appconfig');
const { IniFile } = require('../src/main/util/ini');
const { writeFileAtomic, writeFileAtomicSync, readJsonState, setAside, makeUniqueDir } = require('../src/main/util/fsx');
const { Instances } = require('../src/main/prism/instances');
const { PrismContext } = require('../src/main/prism/paths');
const groups = require('../src/main/prism/groups');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-settings-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const failOn = (t, name, code, match, method = 'readFile') => {
  const real = fsp[method];
  const stub = t.mock.method(fsp, method, function (p, ...a) {
    if (match(String(p))) return Promise.reject(Object.assign(new Error(code), { code }));
    return real.call(this, p, ...a);
  });
  return () => stub.mock.restore();
};

test('settings: many changes at once are all saved, and the file is always whole', async (t) => {
  const d = tmpDir(t);
  const c = new AppConfig(d);
  await c.load();
  const all = [];
  await c.update({ uiScale: 110 });
  for (let i = 0; i < 60; i++) all.push(c.update({ dataDir: 'x'.repeat((i * 37) % 300), iconRecents: Array(i % 7).fill('zz') }));
  assert.ok((await Promise.allSettled(all)).every((r) => r.status === 'fulfilled'));
  assert.deepEqual(JSON.parse(fs.readFileSync(c.file, 'utf8')), JSON.parse(JSON.stringify(c.get())));
  assert.deepEqual(fs.readdirSync(d).sort(), ['config.json', 'config.json.bak']);
});

test('settings: a damaged file is recovered and kept aside', async (t) => {
  const d = tmpDir(t);
  const c = new AppConfig(d);
  await c.load();
  await c.update({ dataDir: '/mine' });
  await c.update({ uiScale: 120 });
  const good = fs.readFileSync(c.file, 'utf8');
  for (const [damage, from] of [
    [good.slice(0, 700), 'backup'],
    [Buffer.alloc(900), 'backup'],
    ['', 'backup'],
    ['null', 'backup'],
    [good + good.slice(-300), 'file'], // the new text with the end of a longer old one
  ]) {
    fs.writeFileSync(`${c.file}.bak`, good);
    fs.writeFileSync(c.file, damage);
    const again = new AppConfig(d);
    await again.load();
    assert.equal(again.get().dataDir, '/mine');
    assert.equal(again.recovered.from, from);
    if (damage.length) assert.deepEqual(fs.readFileSync(again.recovered.aside), Buffer.from(damage));
    assert.equal(JSON.parse(fs.readFileSync(c.file, 'utf8')).dataDir, '/mine');
  }
});

test('settings: a file that stays locked is an error and is left as it is', async (t) => {
  const d = tmpDir(t);
  const c = new AppConfig(d);
  await c.load();
  await c.update({ dataDir: '/mine' });
  const before = fs.readFileSync(c.file, 'utf8');
  const back = failOn(t, 'read', 'EBUSY', (p) => p === c.file);
  await assert.rejects(new AppConfig(d).load(), { code: 'EBUSY' });
  back();
  assert.equal(fs.readFileSync(c.file, 'utf8'), before);
});

test('settings: with no room to keep the damaged file aside, nothing is written over it', async (t) => {
  const d = tmpDir(t);
  const file = path.join(d, 'config.json');
  fs.writeFileSync(file, '{"dataDir": "/mine", "cut');
  const back = failOn(t, 'copy', 'ENOSPC', (p) => p === file, 'copyFile');
  const c = new AppConfig(d);
  await c.load();
  await assert.rejects(c.update({ uiScale: 120 }), { code: 'ENOSPC' });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"dataDir": "/mine", "cut');
  back();
  await c.update({ uiScale: 130 });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).uiScale, 130);
  assert.ok(fs.readdirSync(d).some((n) => n.startsWith('config.json.damaged-')));
});

test('a write that fails leaves the file as it was, no leftovers, and the next one works', async (t) => {
  const d = tmpDir(t);
  const file = path.join(d, 'a.json');
  await writeFileAtomic(file, 'one');
  await assert.rejects(
    writeFileAtomic(file, () => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    }),
  );
  assert.equal(fs.readFileSync(file, 'utf8'), 'one');
  await writeFileAtomic(file, 'two');
  writeFileAtomicSync(path.join(d, 'b.json'), 'three');
  assert.deepEqual(fs.readdirSync(d).sort(), ['a.json', 'b.json']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
});

test('a process stopped at any moment of a save leaves whole settings', { skip: process.platform === 'win32' }, async (t) => {
  const d = tmpDir(t);
  const code = `
    const { AppConfig } = require(${JSON.stringify(path.resolve(__dirname, '../src/main/appconfig.js'))});
    (async () => {
      const c = new AppConfig(${JSON.stringify(d)});
      await c.load();
      if (c.recovered) process.exit(9);
      process.stdout.write('r');
      for (let i = 0; ; i++) await c.update({ dataDir: '/mine', iconRecents: Array(i % 400).fill('some-icon-name') });
    })();`;
  const first = new AppConfig(d);
  await first.load();
  await first.update({ dataDir: '/mine' });
  for (let i = 0; i < 12; i++) {
    const p = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    const exit = new Promise((r) => p.on('exit', (c) => r(c)));
    await Promise.race([new Promise((r) => p.stdout.once('data', r)), exit]);
    await new Promise((r) => setTimeout(r, 15 + i * 7));
    p.kill('SIGKILL');
    assert.equal(await exit, null, 'the settings of the last run were whole');
    const s = JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8'));
    assert.equal(s.dataDir, '/mine');
  }
});

test('a profile: changes at once are all kept; rubbish is copied aside before a save; async edits are refused', async (t) => {
  const d = tmpDir(t);
  const file = path.join(d, 'instance.cfg');
  await Promise.all(Array.from({ length: 20 }, (_, i) => IniFile.edit(file, (c) => c.set(`k${i}`, i))));
  assert.equal(Object.keys((await IniFile.load(file)).toObject()).filter((k) => /^k\d/.test(k)).length, 20);
  await assert.rejects(IniFile.edit(file, async () => {}));
  fs.writeFileSync(file, Buffer.alloc(300));
  await IniFile.edit(file, (c) => c.set('name', 'x'));
  assert.equal((await IniFile.load(file)).get('name'), 'x');
  assert.equal(fs.readdirSync(d).filter((n) => n.startsWith('instance.cfg.damaged-')).length, 1);
  const back = failOn(t, 'read', 'EACCES', (p) => p === file);
  await assert.rejects(IniFile.edit(file, (c) => c.set('name', 'y')), { code: 'EACCES' });
  back();
  assert.equal((await IniFile.load(file)).get('name'), 'x');
  // the last three damaged copies stay
  for (let i = 0; i < 5; i++) await setAside(file);
  assert.equal(fs.readdirSync(d).filter((n) => n.startsWith('instance.cfg.damaged-')).length, 3);
  // and the one just made always does, also with the clock back
  t.mock.method(Date.prototype, 'toISOString', () => '2001-01-01T00:00:00.000Z');
  assert.ok(fs.existsSync(await setAside(file)));
  t.mock.restoreAll();
  assert.equal((await readJsonState(path.join(file, 'x.json'))).state, 'missing');
});

async function launcher(t) {
  const d = tmpDir(t);
  fs.writeFileSync(path.join(d, 'prismlauncher.cfg'), '[General]\nInstanceDir=instances\n');
  fs.mkdirSync(path.join(d, 'instances'));
  const ctx = new PrismContext(d);
  const inst = new Instances(ctx, { get: () => ({ inGameDefaults: { enabled: false } }), update: async () => {}, replaceKey: async () => {} });
  return { d, ctx, inst };
}

test('profiles: two with one name get a folder each; settings and groups changed at once all stay', async (t) => {
  const { d, ctx, inst } = await launcher(t);
  const ids = await Promise.all(Array.from({ length: 8 }, () => inst.create({ name: 'Same', mcVersion: '1.20.1' })));
  assert.equal(new Set(ids).size, 8);
  await Promise.all(ids.map((id, i) => inst.setSettings(id, { notes: `n${i}` })));
  await Promise.all(Array.from({ length: 20 }, (_, i) => inst.setSettings(ids[0], { [`Key${i}`]: String(i) })).map((p) => p.catch(() => {})));
  const uuids = await Promise.all(Array.from({ length: 5 }, () => inst.ensureUuid(ids[0])));
  assert.equal(new Set(uuids).size, 1);
  await Promise.all(ids.map((id, i) => groups.setInstanceGroup(ctx, id, `g${i % 3}`)));
  assert.equal((await groups.loadGroups(ctx)).map.size, 8);
  assert.equal(new Set([await makeUniqueDir(d, 'q'), await makeUniqueDir(d, 'q')]).size, 2);
});

test('profiles: a loader is not put into a version file that cannot be understood', async (t) => {
  const { d, inst } = await launcher(t);
  const id = await inst.create({ name: 'A', mcVersion: '1.20.1' });
  const file = path.join(d, 'instances', id, 'mmc-pack.json');
  fs.writeFileSync(file, '{"components": [');
  await assert.rejects(inst.setVersion(id, { loader: 'fabric', loaderVersion: '0.15.0' }));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"components": [');
  await inst.setVersion(id, { mcVersion: '1.20.4', loader: 'fabric', loaderVersion: '0.15.0' });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).components.length > 1, true);
  assert.ok(fs.readdirSync(path.dirname(file)).some((n) => n.startsWith('mmc-pack.json.damaged-')));
});
