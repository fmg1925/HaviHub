// Profiles synced between Havi Hub, CurseForge and the Modrinth App: one
// shared folder, links from every launcher, nothing lost when joining or
// leaving.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const { Importer } = require('../src/main/importer');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { TaskManager } = require('../src/main/tasks');
const { SyncManager, linkTarget, samePath } = require('../src/main/sync');

let tmp;
let sync;
let ctx;
let cfg;
let cfDir;
let mrDir;

const read = (p) => fs.readFileSync(p, 'utf8');
const write = (p, s) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, s);
};

test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-sync-test-'));
  const fx = path.join(tmp, 'fx');
  execFileSync(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts', 'make-import-fixtures.mjs'), fx]);
  const cfInstances = path.join(fx, 'curseforge', 'minecraft', 'Instances');
  // a CurseForge profile that is the same pack as the Modrinth one
  cfDir = path.join(cfInstances, 'Fabric 1.21.1');
  write(path.join(cfDir, 'minecraftinstance.json'), JSON.stringify({ name: 'Fabric 1.21.1', gameVersion: '1.21.1', baseModLoader: { name: 'fabric-0.16.5-1.21.1', minecraftVersion: '1.21.1', type: 4 }, installedAddons: [], lastPlayed: '2026-11-01T10:00:00' }));
  write(path.join(cfDir, 'mods', 'sodium-fabric-0.5.0+mc1.21.1.jar'), 'old sodium');
  write(path.join(cfDir, 'saves', 'Hardcore', 'level.dat'), 'cf hardcore');
  write(path.join(cfDir, 'saves', 'Isla', 'level.dat'), 'cf isla');
  write(path.join(cfDir, 'screenshots', 'cf.png'), 'shot');
  write(path.join(cfDir, 'options.txt'), 'fov:1');
  process.env.HAVIHUB_IMPORT_CF_DIRS = cfInstances;
  process.env.HAVIHUB_IMPORT_MR_DIRS = path.join(fx, 'ModrinthApp');
  mrDir = path.join(fx, 'ModrinthApp', 'profiles', 'Fabric 1.21.1');
  const own = path.join(tmp, 'havi');
  await fsp.mkdir(path.join(own, 'instances'), { recursive: true });
  ctx = new PrismContext(own, null);
  cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  const tasks = new TaskManager(() => {});
  const importer = new Importer({ ctxProvider: () => ctx, appConfig: cfg, tasks, emit: () => {} });
  sync = new SyncManager({ appConfig: cfg, tasks, ctxProvider: () => ctx, importer, emit: () => {} });
  sync.running = async () => [];
});
// a Havi Hub just opened: nothing in its memory, the settings on disk
function freshSync(config) {
  delete require.cache[require.resolve('../src/main/sync')];
  const { SyncManager: Fresh } = require('../src/main/sync');
  return new Fresh({ appConfig: config, tasks: new TaskManager(() => {}), ctxProvider: () => ctx, importer: null, emit: () => {} });
}
test.after(() => fsp.rm(tmp, { recursive: true, force: true }));

test('finds the same profile in two launchers', async () => {
  const s = await sync.scan();
  assert.ok(s.profiles.some((p) => p.launcher === 'curseforge' && p.name === 'All the Mods 9'));
  assert.ok(s.profiles.some((p) => p.launcher === 'modrinth' && p.name === 'Fabric 1.21.1'));
  const sug = s.suggestions.find((x) => x.name === 'Fabric 1.21.1');
  assert.ok(sug, 'suggested match');
  assert.deepEqual(sug.profiles.map((p) => p.launcher).sort(), ['curseforge', 'modrinth']);
});

test('refuses profiles of different versions', async () => {
  const atm = path.join(path.dirname(cfDir), 'All the Mods 9');
  await assert.rejects(() => sync.link({ main: { dir: mrDir }, others: [{ dir: atm }] }), /otra versión/);
});

test('joins Modrinth and CurseForge into one folder', async () => {
  const r = await sync.link({ main: { dir: mrDir }, others: [{ dir: cfDir }] });
  const store = r.group.store;
  assert.equal(r.problems.length, 0);
  assert.equal(path.resolve(await linkTarget(mrDir)), path.resolve(store));
  assert.equal(path.resolve(await linkTarget(cfDir)), path.resolve(store));
  // the main profile's mods win; the other one's go to the backup
  assert.ok(fs.existsSync(path.join(store, 'mods', 'sodium-fabric-0.6.0+mc1.21.1.jar')));
  assert.ok(!fs.existsSync(path.join(store, 'mods', 'sodium-fabric-0.5.0+mc1.21.1.jar')));
  const backups = fs.readdirSync(path.join(store, '.havihub'));
  assert.equal(backups.length, 1);
  assert.ok(fs.existsSync(path.join(store, '.havihub', backups[0], 'curseforge', 'mods', 'sodium-fabric-0.5.0+mc1.21.1.jar')));
  // worlds of both: the same name is kept twice
  assert.equal(read(path.join(store, 'saves', 'Hardcore', 'level.dat')), 'level');
  assert.ok(fs.readdirSync(path.join(store, 'saves')).some((n) => n.startsWith('Hardcore (') && n !== 'Hardcore'));
  assert.equal(read(path.join(store, 'saves', 'Isla', 'level.dat')), 'cf isla');
  assert.ok(fs.existsSync(path.join(store, 'screenshots', 'cf.png')));
  // CurseForge still finds its profile
  assert.ok(fs.existsSync(path.join(cfDir, 'minecraftinstance.json')));
  // a world saved from one launcher is there for the other
  write(path.join(cfDir, 'saves', 'Nuevo', 'level.dat'), 'nuevo');
  assert.equal(read(path.join(mrDir, 'saves', 'Nuevo', 'level.dat')), 'nuevo');
  assert.ok(!fs.existsSync(`${cfDir}.havihub-merge`));
});

test('brings a synced profile into Havi Hub', async () => {
  const r = await sync.bringToHavi({ dir: mrDir });
  const inst = new Instances(ctx, cfg);
  const list = (await inst.list()).instances;
  const mine = list.find((i) => i.id === r.id);
  assert.ok(mine);
  assert.equal(mine.mcVersion, '1.21.1');
  assert.equal(mine.loader.id, 'fabric');
  assert.equal(read(path.join(mine.gameDir, 'saves', 'Nuevo', 'level.dat')), 'nuevo');
  assert.equal(sync.groups()[0].members.length, 3);
  const s = await sync.scan();
  assert.ok(s.groups[0].members.every((m) => m.ok));
});

test('leaving the sync gives each one its own full copy', async () => {
  const g = sync.groups()[0];
  await sync.detach(g.id, cfDir);
  assert.equal(await linkTarget(cfDir), null);
  assert.equal(read(path.join(cfDir, 'saves', 'Nuevo', 'level.dat')), 'nuevo');
  assert.ok(fs.existsSync(path.join(cfDir, 'minecraftinstance.json')));
  assert.equal(sync.groups()[0].members.length, 2);
  // deleting the Havi Hub instance only removes its link
  const havi = sync.groups()[0].members.find((m) => m.launcher === 'havi');
  const inst = new Instances(ctx, cfg);
  await sync.forgetInstance(havi.instanceId, havi.dir);
  await inst.remove(havi.instanceId);
  assert.ok(fs.existsSync(path.join(g.store, 'saves', 'Nuevo', 'level.dat')));
  // the last one takes the shared folder back
  await sync.detach(g.id, mrDir);
  assert.equal(await linkTarget(mrDir), null);
  assert.equal(read(path.join(mrDir, 'saves', 'Nuevo', 'level.dat')), 'nuevo');
  assert.equal(sync.groups().length, 0);
  assert.ok(!fs.existsSync(g.store));
});

// ---------------------------------------------------------------- what stops half way
// another CurseForge profile of the same version, with three worlds
function another(name) {
  const other = path.join(path.dirname(cfDir), name);
  write(path.join(other, 'minecraftinstance.json'), JSON.stringify({ name, gameVersion: '1.21.1', baseModLoader: { name: 'fabric-0.16.5-1.21.1', minecraftVersion: '1.21.1', type: 4 }, installedAddons: [], lastPlayed: '2026-11-01T10:00:00' }));
  for (const w of ['A', 'B', 'C']) write(path.join(other, 'saves', w, 'level.dat'), w);
  return other;
}
// `fsp[fn]` replaced while `job` runs
async function withFs(fn, make, job) {
  const real = fsp[fn];
  fsp[fn] = make(real);
  try {
    return await job();
  } finally {
    fsp[fn] = real;
  }
}
const fail = (code) => Object.assign(new Error(code), { code });
const worlds = (dir) => fs.readdirSync(path.join(dir, 'saves')).sort();

test('leaving the sync with a full disk changes nothing, and works when there is room', async () => {
  const other = another('Lleno');
  const { group } = await sync.link({ main: { dir: other }, others: [{ dir: mrDir }] });
  const all = worlds(group.store);
  // the copy stops after one world
  await assert.rejects(
    withFs(
      'cp',
      (real) => async (from, to) => {
        await real(path.join(from, 'saves', 'A'), path.join(to, 'saves', 'A'), { recursive: true });
        throw fail('ENOSPC');
      },
      () => sync.detach(group.id, other),
    ),
    (e) => e.code === 'ENOSPC',
  );
  assert.ok(samePath(await linkTarget(other), group.store));
  assert.deepEqual(sync.groups().find((g) => g.id === group.id).members.length, 2);
  assert.ok(!fs.existsSync(`${other}.havihub-copy`));
  await sync.detach(group.id, other);
  assert.deepEqual(worlds(other), all);
  assert.deepEqual(worlds(mrDir), all);
  assert.equal(await linkTarget(mrDir), null);
  assert.equal(sync.groups().length, 0);
});

test('a disk with no room is said before anything is copied', async () => {
  const other = path.join(path.dirname(cfDir), 'Lleno');
  const { group } = await sync.link({ main: { dir: other }, others: [{ dir: mrDir }] });
  await assert.rejects(
    withFs('statfs', () => async () => ({ blocks: 10, bavail: 0, bsize: 4096 }), () => sync.detach(group.id, other)),
    /No hay espacio suficiente en el disco para copiar el perfil/,
  );
  assert.ok(samePath(await linkTarget(other), group.store));
  // the last member with a folder of its own: the shared one isn't forgotten
  await sync.detach(group.id, mrDir); // (both leave: the last one takes the folder back)
  assert.equal(sync.groups().length, 0);
  assert.equal(await linkTarget(other), null);
});

test('the last member with a folder of its own: the group stays, and it says where the shared one is', async () => {
  const other = path.join(path.dirname(cfDir), 'Lleno');
  const { group } = await sync.link({ main: { dir: other }, others: [] });
  fs.unlinkSync(other);
  write(path.join(other, 'saves', 'Nuevo', 'level.dat'), 'x');
  await assert.rejects(sync.detach(group.id, other), (e) => /ya tiene su propia carpeta/.test(e.message) && e.message.includes(group.store));
  assert.equal(sync.groups().length, 1);
  assert.deepEqual(worlds(other), ['Nuevo']);
  await fsp.rm(other, { recursive: true });
  await sync.detach(group.id, other);
  for (const w of ['A', 'B', 'C']) assert.ok(worlds(other).includes(w));
  assert.equal(sync.groups().length, 0);
});

test('between two disks: the folder goes whole or stays whole', async () => {
  const other = path.join(path.dirname(cfDir), 'Lleno');
  const before = worlds(other);
  const inStore = (p) => String(p).startsWith(path.join(ctx.dataDir, 'synced'));
  // (from one disk to the other rename doesn't work; `stuck`: a file is open in the original)
  const disks = (stuck) => (real) => async (a, b) => {
    if (inStore(a) !== inStore(b)) throw fail('EXDEV');
    if (stuck && String(b).endsWith('.havihub-old')) throw fail('EPERM');
    return real(a, b);
  };
  await assert.rejects(withFs('rename', disks(true), () => sync.link({ main: { dir: other }, others: [] })), (e) => e.code === 'EPERM');
  assert.equal(await linkTarget(other), null);
  assert.deepEqual(worlds(other), before);
  assert.equal(sync.groups().length, 0);
  const { group } = await withFs('rename', disks(false), () => sync.link({ main: { dir: other }, others: [] }));
  assert.ok(samePath(await linkTarget(other), group.store));
  assert.deepEqual(worlds(other), before);
  assert.deepEqual(fs.readdirSync(path.dirname(other)).filter((n) => /havihub/.test(n)), []);
  await withFs('rename', disks(false), () => sync.detach(group.id, other));
  assert.equal(await linkTarget(other), null);
  assert.deepEqual(worlds(other), before);
  assert.ok(!fs.existsSync(group.store));
});

test('Havi Hub closed while profiles were being joined: the next start finishes it', async () => {
  const main = path.join(path.dirname(cfDir), 'Lleno');
  write(path.join(mrDir, 'saves', 'SoloMr', 'level.dat'), 'mr');
  const never = new Promise(() => {}); // (from here on that Havi Hub does nothing more)
  let stopped;
  const at = new Promise((r) => (stopped = r));
  const realLink = fsp.symlink;
  fsp.symlink = (target, where, type) => {
    if (samePath(where, mrDir)) {
      stopped();
      return never;
    }
    return realLink(target, where, type);
  };
  sync.link({ main: { dir: main }, others: [{ dir: mrDir }] });
  await at;
  fsp.symlink = realLink;
  assert.ok(!fs.existsSync(mrDir));
  assert.ok(fs.existsSync(`${mrDir}.havihub-merge`));
  // another Havi Hub, with the settings as they were saved
  const saved = new AppConfig(path.join(tmp, 'ud'));
  await saved.load();
  const id = saved.get().sync.groups[0].id;
  assert.equal(saved.get().sync.groups[0].members.length, 1);
  const next = freshSync(saved);
  await next.resume();
  await next.check();
  const g = next.groups()[0];
  assert.equal(g.id, id);
  assert.deepEqual(g.members.map((m) => m.dir), [main, mrDir]);
  assert.deepEqual(g.merging, []);
  assert.ok(samePath(await linkTarget(mrDir), g.store));
  assert.ok(worlds(g.store).includes('SoloMr'));
  assert.ok(!fs.existsSync(`${mrDir}.havihub-merge`));
  // and done again, nothing changes
  const all = worlds(g.store);
  await next.resume();
  assert.deepEqual(worlds(g.store), all);
});

test('a synced profile shared with Prism Launcher keeps its folder and its place in the sync', async () => {
  const { Sharing } = require('../src/main/sharing');
  for (const otherDisk of [false, true]) {
    const name = otherDisk ? 'Otro disco' : 'Mismo disco';
    const theirs = another(name);
    const id = await new Instances(ctx, cfg).create({ name, mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.5' });
    const mine = path.join(ctx.dataDir, 'instances', id, 'minecraft');
    write(path.join(mine, 'saves', 'Mine', 'level.dat'), 'mine');
    const { group } = await sync.link({ main: { dir: mine }, others: [{ dir: theirs }] });
    const prism = path.join(tmp, `Prism ${name}`);
    write(path.join(prism, 'prismlauncher.cfg'), '');
    await fsp.mkdir(path.join(prism, 'instances'));
    const sharing = new Sharing({ dataDir: () => ctx.dataDir, appConfig: cfg, tasks: new TaskManager(() => {}) });
    const disks = (real) => async (a, b) => {
      if (otherDisk && String(a).startsWith(prism) !== String(b).startsWith(prism)) throw fail('EXDEV');
      return real(a, b);
    };
    const r = await withFs('rename', disks, () => sharing.enable({ prismDir: prism, move: [id] }));
    assert.deepEqual(r.failed, []);
    await cfg.update({ sharedInstances: { enabled: false } });
    await sync.check();
    const now = path.join(prism, 'instances', id, 'minecraft');
    assert.ok(samePath(await linkTarget(now), group.store), name);
    const g = sync.groups().find((x) => x.id === group.id);
    assert.deepEqual(g.members.map((m) => m.dir), [now, theirs]);
    // CurseForge leaves the sync: each one has all the worlds
    await sync.detach(group.id, theirs);
    assert.deepEqual(worlds(now), ['A', 'B', 'C', 'Mine']);
    assert.deepEqual(worlds(theirs), ['A', 'B', 'C', 'Mine']);
  }
});

test('a disk that is not connected one day takes nobody out of the sync, nor empties anyone', async () => {
  const folder = path.dirname(cfDir);
  const away = `${folder}.away`;
  const theirs = another('Externo');
  const make = async (name) => {
    const id = await new Instances(ctx, cfg).create({ name, mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.5' });
    return path.join(ctx.dataDir, 'instances', id, 'minecraft');
  };
  const mine = await make('Externo');
  write(path.join(mine, 'saves', 'Mine', 'level.dat'), 'mine');
  const { group } = await sync.link({ main: { dir: mine }, others: [{ dir: theirs }] });
  const all = ['A', 'B', 'C', 'Mine'];
  const members = () => (sync.groups().find((g) => g.id === group.id) || { members: [] }).members.map((m) => m.dir);
  const both = members();
  await fsp.rename(folder, away);
  await sync.check();
  assert.deepEqual(members(), both);
  // leaving meanwhile: the shared folder stays for the one that isn't there
  await sync.detach(group.id, mine);
  assert.deepEqual(worlds(mine), all);
  assert.deepEqual(members(), [theirs]);
  await fsp.rename(away, folder);
  assert.deepEqual(worlds(theirs), all);
  // one that an earlier Havi Hub took out of the list, and still leads there
  const other = await make('Otro más');
  await sync.changeGroup(group.id, (g) => ({ members: [{ ...g.members[0], dir: mine, launcher: 'havi' }] }));
  await fsp.rm(mine, { recursive: true });
  await fsp.symlink(group.store, mine, 'junction');
  await assert.rejects(sync.link({ main: { dir: other }, others: [{ dir: theirs }] }), /ya está sincronizado/);
  assert.deepEqual(worlds(mine), all);
  assert.deepEqual(members(), [mine, theirs]);
  await sync.changeGroup(group.id, (g) => ({ members: g.members.filter((m) => m.dir === mine) }));
  await sync.detach(group.id, mine);
  assert.deepEqual([worlds(mine), worlds(theirs)], [all, all]);
  // and one that was deleted does leave
  const again = await sync.link({ main: { dir: mine }, others: [{ dir: theirs }] });
  await fsp.unlink(theirs).catch(() => fsp.rmdir(theirs));
  await sync.check();
  assert.deepEqual(sync.groups().find((g) => g.id === again.group.id).members.map((m) => m.dir), [mine]);
});

// Havi Hub closed right before each thing it does on the disk, one by one:
// whatever the moment, the next start leaves the profile with its worlds
test('Havi Hub closed at any moment while a folder goes to another disk, or comes back: nothing is lost', async (t) => {
  const OPS = ['rename', 'symlink', 'unlink', 'cp', 'rm', 'mkdir'];
  const inStore = (p) => String(p).startsWith(path.join(ctx.dataDir, 'synced'));
  const real = Object.fromEntries(OPS.map((k) => [k, fsp[k]]));
  // (what it leaves in the temporary folder is not for the other tests)
  const env = ['TMPDIR', 'TEMP', 'TMP'].map((k) => [k, process.env[k]]);
  t.after(() => env.forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v))));
  const aside = path.join(tmp, 'temporary');
  await fsp.mkdir(aside);
  for (const [k] of env) process.env[k] = aside;
  // the work until the step `at`: from there on that Havi Hub does nothing more. Whether it ended before
  const until = async (at, work) => {
    let n = 0;
    let stop;
    const stopped = new Promise((r) => (stop = () => r(false)));
    for (const k of OPS)
      fsp[k] = (...a) => {
        if (++n >= at) return stop(), new Promise(() => {});
        if (k === 'rename' && inStore(a[0]) !== inStore(a[1])) return Promise.reject(fail('EXDEV'));
        return real[k](...a);
      };
    try {
      return await Promise.race([work().then(() => true), stopped]);
    } finally {
      Object.assign(fsp, real);
    }
  };
  let turn = 0;
  const start = async (ud) => {
    const config = new AppConfig(ud);
    await config.load();
    const s = freshSync(config);
    s.running = async () => [];
    await s.resume();
    await s.check();
    return s;
  };
  for (const coming of ['', 'last', 'with others']) {
    for (let at = 1, ended = false; !ended; at++) {
      const ud = path.join(tmp, `cut-${++turn}`);
      const name = `Corte ${turn}`;
      const mine = another(name);
      let s = await start(ud);
      const link = () => s.link({ main: { dir: mine }, others: [] });
      let other = null;
      if (coming) {
        const { group } = await link();
        if (coming !== 'last') {
          other = another(`Otro ${turn}`);
          await real.rm(other, { recursive: true });
          await real.symlink(group.store, other, 'junction');
          await s.changeGroup(group.id, (g) => ({ members: [...g.members, { ...g.members[0], dir: other, name: `Otro ${turn}` }] }));
        }
        ended = await until(at, () => s.detach(group.id, mine));
      } else ended = await until(at, link);
      // (the settings in another folder: what waits in this process for the other one is not the next start's)
      if (fs.existsSync(ud)) fs.cpSync(ud, `${ud}-next`, { recursive: true });
      s = await start(`${ud}-next`);
      const where = `${coming ? `coming back, ${coming}` : 'going'}, before step ${at}`;
      assert.deepEqual(worlds(mine), ['A', 'B', 'C'], where);
      // and it can leave the sync, if it is still in it
      for (const dir of [mine, other].filter(Boolean)) {
        assert.deepEqual(worlds(dir), ['A', 'B', 'C'], where);
        const [g] = s.groups();
        if (!g || !(await linkTarget(dir))) continue;
        assert.ok(g.members.some((m) => m.dir === dir), where);
        await s.detach(g.id, dir);
        assert.deepEqual([worlds(dir), await linkTarget(dir)], [['A', 'B', 'C'], null], where);
      }
      for (const dir of [mine, other].filter(Boolean)) await fsp.rm(dir, { recursive: true });
    }
  }
  assert.ok(turn > 20);
  // no copies are left behind, whole or half
  assert.deepEqual(fs.readdirSync(path.dirname(mrDir)).concat(fs.readdirSync(path.dirname(cfDir))).filter((n) => /havihub-(copy|old)/.test(n)), []);
});

test("a profile can't be played while its folder is on its way", async () => {
  const id = await new Instances(ctx, cfg).create({ name: 'Ocupado', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.5' });
  const dir = path.join(ctx.dataDir, 'instances', id, 'minecraft');
  const busy = [];
  const watch = (real) => (a, b) => (busy.push(sync.busy(id)), real(a, b));
  const { group } = await withFs('rename', watch, () => sync.link({ main: { dir }, others: [] }));
  await withFs('rename', watch, () => sync.detach(group.id, dir));
  assert.ok(busy.length && busy.every(Boolean));
  assert.equal(sync.busy(id), false);
  sync.isRunning = () => true;
  await assert.rejects(sync.link({ main: { dir }, others: [] }), /está abierto en el juego/);
  sync.isRunning = () => false;
});

test('Linux: CurseForge and the Modrinth App are seen when they are open', async () => {
  const { linuxLaunchers } = require('../src/main/sync');
  const proc = path.join(tmp, 'proc');
  const run = (pid, comm, exe) => (write(path.join(proc, pid, 'comm'), `${comm}\n`), write(path.join(proc, pid, 'cmdline'), `${exe}\0--type=x\0`));
  run('10', 'bash', '/usr/bin/bash');
  run('11', 'java', '/opt/curseforge/runtime/java');
  write(path.join(proc, 'self', 'comm'), 'curseforge\n');
  assert.deepEqual(await linuxLaunchers(proc), []);
  run('12', 'curseforge', '/tmp/.mount_x/curseforge');
  assert.deepEqual(await linuxLaunchers(proc), ['curseforge']);
  run('13', 'WebKitWebProces', '/usr/lib/webkit');
  run('14', 'ModrinthApp', '/usr/bin/ModrinthApp');
  assert.deepEqual(await linuxLaunchers(proc), ['curseforge', 'modrinth']);
  assert.deepEqual(await linuxLaunchers(path.join(tmp, 'none')), []);
});
