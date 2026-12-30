// The same game settings in every profile (src/main/sharedsettings.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const nbt = require('../src/main/util/nbt');
const { SharedSettings, familyOf, mergeServers, serverList, serverBytes, OWN_DIR } = require('../src/main/sharedsettings');

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-'));
  const profiles = {};
  const add = (id, mcVersion, options, servers) => {
    const root = path.join(base, 'instances', id);
    fs.mkdirSync(path.join(root, 'minecraft'), { recursive: true });
    fs.writeFileSync(path.join(root, 'instance.cfg'), '[General]\nname=' + id + '\n');
    if (options) fs.writeFileSync(path.join(root, 'minecraft', 'options.txt'), Object.entries(options).map(([k, v]) => `${k}:${v}`).join('\n') + '\n');
    if (servers) fs.writeFileSync(path.join(root, 'minecraft', 'servers.dat'), datOf(servers));
    profiles[id] = { root, mcVersion };
  };
  const conf = { enabled: true, options: true, servers: true };
  const s = new SharedSettings({ dir: path.join(base, 'shared'), instances: { get: async (id) => ({ id, ...profiles[id] }) }, enabled: () => conf });
  const opts = (id) => Object.fromEntries(fs.readFileSync(path.join(profiles[id].root, 'minecraft', 'options.txt'), 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
  const setOpt = (id, k, v) => {
    const o = opts(id);
    o[k] = v;
    fs.writeFileSync(path.join(profiles[id].root, 'minecraft', 'options.txt'), Object.entries(o).map(([a, b]) => `${a}:${b}`).join('\n') + '\n');
  };
  const servers = (id) => serverList(fs.readFileSync(path.join(profiles[id].root, 'minecraft', 'servers.dat'))).map((x) => x.ip);
  const setServers = (id, list) => fs.writeFileSync(path.join(profiles[id].root, 'minecraft', 'servers.dat'), datOf(list));
  return { base, add, s, conf, opts, setOpt, servers, setServers, profiles };
}
const datOf = (list) => serverBytes(list.map((ip) => ({ item: { ip: nbt.tag.string(ip), name: nbt.tag.string(ip.split('.')[0]) } })));

test('options.txt families: key names (1.13) and quoted values (1.19)', () => {
  assert.equal(familyOf('1.12.2'), 'legacy');
  assert.equal(familyOf('b1.7.3'), 'legacy');
  assert.equal(familyOf('1.16.5'), '1.13');
  assert.equal(familyOf('1.19'), 'modern');
  assert.equal(familyOf('1.21.8'), 'modern');
  assert.equal(familyOf('26.2'), 'modern');
  assert.equal(familyOf('22w06a'), '1.13');
  assert.equal(familyOf('24w14a'), 'modern');
});

test('what the player changes in one profile reaches the others; packs stay each its own', async () => {
  const e = setup();
  e.add('a', '1.21.8', { version: '4440', fov: '0.0', key_key_jump: 'key.keyboard.space', resourcePacks: '["vanilla","file/A.zip"]' });
  e.add('b', '1.21.1', { version: '3955', fov: '0.5', renderDistance: '8', resourcePacks: '["vanilla","file/B.zip"]' });
  e.add('old', '1.12.2', { fov: '0.25', key_key_jump: '57' });
  await e.s.beforeLaunch('a');
  e.setOpt('a', 'fov', '1.0'); // in the game
  e.setOpt('a', 'key_key_jump', 'key.keyboard.j');
  e.setOpt('a', 'resourcePacks', '["vanilla","file/A2.zip"]');
  const r = await e.s.afterGame('a');
  assert.deepEqual(r.options.sort(), ['fov', 'key_key_jump']);
  await e.s.beforeLaunch('b');
  const b = e.opts('b');
  assert.equal(b.fov, '1.0');
  assert.equal(b.key_key_jump, 'key.keyboard.j');
  assert.equal(b.renderDistance, '8', "b's own option, unchanged, stays (and joins the shared ones)");
  assert.equal(b.resourcePacks, '["vanilla","file/B.zip"]');
  assert.equal(b.version, '3955');
  // an older game reads its keys another way: untouched
  await e.s.beforeLaunch('old');
  assert.equal(e.opts('old').key_key_jump, '57');
  assert.equal(e.opts('old').fov, '0.25');
  // b's own renderDistance goes to a too, once it plays again
  await e.s.beforeLaunch('a');
  assert.equal(e.opts('a').renderDistance, '8');
  // copies of each profile's own files, to go back to
  assert.ok(fs.existsSync(path.join(e.profiles.b.root, '.havihub-own-settings', 'options.txt')));
});

test('a change made outside the game (Opciones del juego) is the newest one', async () => {
  const e = setup();
  e.add('a', '1.21.8', { fov: '0.0' });
  e.add('b', '1.21.8', { fov: '0.0' });
  await e.s.beforeLaunch('a');
  await e.s.afterGame('a');
  await e.s.beforeLaunch('b');
  await e.s.afterGame('b');
  e.setOpt('b', 'fov', '0.75'); // edited in Havi Hub, no game
  await e.s.beforeLaunch('b');
  assert.equal(e.opts('b').fov, '0.75');
  await e.s.beforeLaunch('a');
  assert.equal(e.opts('a').fov, '0.75');
});

test('servers: joined, then what one game added or removed', async () => {
  const e = setup();
  e.add('a', '1.21.8', { fov: '0.0' }, ['mc.one.net', 'mc.two.net']);
  e.add('b', '1.20.1', { fov: '0.0' }, ['mc.three.net']);
  await e.s.beforeLaunch('a');
  await e.s.afterGame('a');
  await e.s.beforeLaunch('b');
  assert.deepEqual(e.servers('b'), ['mc.one.net', 'mc.two.net', 'mc.three.net']);
  await e.s.afterGame('b');
  await e.s.beforeLaunch('a');
  e.setServers('a', ['mc.one.net', 'mc.three.net', 'mc.four.net']); // two removed, four added
  await e.s.beforeLaunch('b');
  await e.s.afterGame('a');
  e.setServers('b', ['mc.one.net', 'mc.two.net', 'mc.three.net', 'mc.five.net']); // b played at the same time
  await e.s.afterGame('b');
  await e.s.beforeLaunch('a');
  assert.deepEqual(e.servers('a'), ['mc.one.net', 'mc.three.net', 'mc.four.net', 'mc.five.net']);
});

const datFile = (e, id) => path.join(e.profiles[id].root, 'minecraft', 'servers.dat');
async function joined() {
  const e = setup();
  e.add('a', '1.21.8', { fov: '0.0' }, ['mc.one.net', 'mc.two.net']);
  e.add('b', '1.20.1', { fov: '0.0' }, ['mc.three.net']);
  for (const id of ['a', 'b', 'a']) {
    await e.s.beforeLaunch(id);
    await e.s.afterGame(id);
  }
  return e;
}

test('servers changed outside a game (Mis servidores) reach the others', async () => {
  const e = await joined();
  e.setServers('a', ['mc.two.net', 'mc.three.net', 'mc.new.net']); // one removed, new added
  await e.s.beforeLaunch('a');
  assert.deepEqual(e.servers('a'), ['mc.two.net', 'mc.three.net', 'mc.new.net']);
  await e.s.afterGame('a');
  await e.s.beforeLaunch('b');
  assert.deepEqual(e.servers('b').sort(), ['mc.new.net', 'mc.three.net', 'mc.two.net']);
  // the servers not shared for a while: what was added meanwhile stays
  e.conf.servers = false;
  await e.s.afterGame('b');
  await e.s.beforeLaunch('b');
  await e.s.afterGame('b');
  e.setServers('b', [...e.servers('b'), 'mc.later.net']);
  e.conf.servers = true;
  await e.s.beforeLaunch('b');
  assert.deepEqual(e.servers('b').sort(), ['mc.later.net', 'mc.new.net', 'mc.three.net', 'mc.two.net']);
});

test('a servers.dat missing, empty or damaged takes nobody\'s servers away', async () => {
  const ALL = ['mc.one.net', 'mc.three.net', 'mc.two.net'];
  for (const [what, spoil] of Object.entries({
    missing: (f) => fs.rmSync(f),
    empty: (f) => fs.writeFileSync(f, ''),
    damaged: (f) => fs.writeFileSync(f, fs.readFileSync(f).subarray(0, 25)),
  })) {
    // during a game, and between two
    let e = await joined();
    await e.s.beforeLaunch('a');
    spoil(datFile(e, 'a'));
    await e.s.afterGame('a');
    await e.s.beforeLaunch('b');
    assert.deepEqual(e.servers('b').sort(), ALL, `${what}, during a game`);
    await e.s.beforeLaunch('a');
    if (what !== 'damaged') assert.deepEqual(e.servers('a').sort(), ALL, `${what}, at the next start`);
    // the shared list itself: each profile's own seeds it again
    e = await joined();
    e.setServers('b', [...e.servers('b'), 'mc.only-b.net']);
    spoil(e.s.serversFile());
    await e.s.beforeLaunch('a');
    assert.deepEqual(e.servers('a').sort(), ALL, `${what}, the shared one`);
    await e.s.afterGame('a');
    await e.s.beforeLaunch('b');
    assert.deepEqual(e.servers('b').sort(), ['mc.one.net', 'mc.only-b.net', 'mc.three.net', 'mc.two.net'], `${what}, the shared one, for the other`);
  }
  // a damaged file isn't written over
  const e = await joined();
  fs.writeFileSync(datFile(e, 'a'), 'not a list');
  await e.s.beforeLaunch('a');
  assert.equal(fs.readFileSync(datFile(e, 'a'), 'utf8'), 'not a list');
  // taking all of them out does count
  e.setServers('b', []);
  await e.s.beforeLaunch('b');
  assert.deepEqual(e.servers('b'), []);
});

test("a profile whose folder is another one now takes nobody's servers away", async () => {
  const e = await joined();
  const { root } = e.profiles.a;
  const other = path.join(e.base, 'other-launcher');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'servers.dat'), datOf(['mc.other.net']));
  fs.rmSync(path.join(root, 'minecraft'), { recursive: true });
  fs.symlinkSync(other, path.join(root, 'minecraft'), 'junction');
  const all = ['mc.one.net', 'mc.other.net', 'mc.three.net', 'mc.two.net'];
  await e.s.beforeLaunch('a');
  assert.deepEqual(e.servers('a').sort(), all);
  await e.s.afterGame('a');
  await e.s.beforeLaunch('b');
  assert.deepEqual(e.servers('b').sort(), all);
});

test("a servers.dat that is a link is left as it is, and takes nobody's servers away", { skip: process.platform === 'win32' }, async () => {
  const e = await joined();
  const game = path.join(e.profiles.a.root, 'minecraft');
  fs.writeFileSync(path.join(game, 'mine.dat'), datOf(['mc.one.net', 'mc.mine.net']));
  fs.rmSync(datFile(e, 'a'));
  fs.symlinkSync('mine.dat', datFile(e, 'a'));
  await e.s.beforeLaunch('a');
  assert.deepEqual(e.servers('a'), ['mc.one.net', 'mc.mine.net']);
  await e.s.afterGame('a');
  await e.s.beforeLaunch('b');
  assert.deepEqual(e.servers('b').sort(), ['mc.one.net', 'mc.three.net', 'mc.two.net']);
});

test('the shared list lost during a game: what only the other profile had stays', async () => {
  const e = await joined();
  await e.s.beforeLaunch('b');
  e.setServers('b', [...e.servers('b'), 'mc.new-in-b.net']);
  await e.s.afterGame('b');
  // a's last game was before that one: its own list is older
  fs.writeFileSync(e.s.serversFile(), '');
  await e.s.beforeLaunch('a');
  await e.s.beforeLaunch('b');
  assert.ok(e.servers('b').includes('mc.new-in-b.net'));
});

test('a deleted profile is forgotten: a new one with its name joins as any other', async () => {
  const e = await joined();
  e.setOpt('b', 'fov', '0.7');
  await e.s.beforeLaunch('b');
  await e.s.forget('a');
  assert.equal((await e.s.status('a')).joined, false);
  fs.rmSync(e.profiles.a.root, { recursive: true });
  e.add('a', '1.21.8', { fov: '0.1' }, ['mc.pack.net']);
  await e.s.beforeLaunch('a');
  // what its pack brought isn't taken for the player's newest choice
  assert.equal(e.opts('a').fov, '0.7');
  assert.ok(e.servers('a').includes('mc.one.net'));
});

test('two servers with one address: taking one out takes only that one out of the others', async () => {
  const e = setup();
  const list = (...names) => serverBytes(names.map((n) => ({ item: { ip: nbt.tag.string(n === 'Otro' ? 'o.com' : n === 'Mio' ? 'b.com' : 'mc.x.com'), name: nbt.tag.string(n) } })));
  const names = (id) => nbt.simplify(nbt.parse(fs.readFileSync(datFile(e, id))).value).servers.map((s) => s.name);
  e.add('a', '1.21.8', { fov: '0.0' });
  e.add('b', '1.21.8', { fov: '0.0' });
  fs.writeFileSync(datFile(e, 'a'), list('Survival', 'Creativo', 'Otro'));
  fs.writeFileSync(datFile(e, 'b'), list('Mio'));
  const play = async (id) => (await e.s.beforeLaunch(id), await e.s.afterGame(id));
  for (const id of ['a', 'b', 'a']) await play(id);
  assert.deepEqual(names('a'), ['Survival', 'Creativo', 'Otro', 'Mio']);
  assert.deepEqual(names('b'), ['Survival', 'Creativo', 'Otro', 'Mio']);
  fs.writeFileSync(datFile(e, 'a'), list('Creativo', 'Otro', 'Mio')); // (the first of the two)
  await play('a');
  await play('b');
  assert.deepEqual(names('b'), ['Creativo', 'Otro', 'Mio']);
  fs.writeFileSync(datFile(e, 'b'), list('Creativo', 'Survival', 'Otro', 'Mio'));
  await play('b');
  await play('a');
  assert.deepEqual(names('a').sort(), ['Creativo', 'Mio', 'Otro', 'Survival']);
});

test('mergeServers keeps a lone game\'s order', () => {
  const x = (ip) => ({ ip, sig: ip, item: {} });
  const shared = [x('a'), x('b')];
  const at = { a: 'a', b: 'b' };
  assert.deepEqual(mergeServers(shared, at, [x('b'), x('a')]).map((s) => s.ip), ['b', 'a']);
});

test('a profile that keeps its own, and going back to what it had', async () => {
  const e = setup();
  e.add('a', '1.21.8', { fov: '0.0' });
  e.add('b', '1.21.8', { fov: '0.5', gamma: '0.2' }, ['mc.b.net']);
  e.add('c', '1.21.8', { fov: '0.9' });
  await e.s.beforeLaunch('a');
  e.setOpt('a', 'fov', '1.0');
  await e.s.afterGame('a');
  await e.s.setOwn('c', true);
  await e.s.beforeLaunch('c');
  assert.equal(e.opts('c').fov, '0.9');
  await e.s.beforeLaunch('b');
  assert.equal(e.opts('b').fov, '1.0');
  assert.equal((await e.s.status('b')).canRestore, true);
  await e.s.restoreOwn('b');
  assert.equal(e.opts('b').fov, '0.5');
  assert.deepEqual(e.servers('b'), ['mc.b.net']);
  const st = await e.s.status('b');
  assert.equal(st.own, true);
  assert.equal(st.canRestore, false);
  await e.s.beforeLaunch('b');
  assert.equal(e.opts('b').fov, '0.5');
});

test('off: nothing is touched', async () => {
  const e = setup();
  e.conf.enabled = false;
  e.add('a', '1.21.8', { fov: '0.0' });
  assert.equal(await e.s.beforeLaunch('a'), null);
  assert.equal(fs.existsSync(path.join(e.base, 'shared')), false);
});

// (a file can be opened through its folder, held open: util/gamefs.js)
const whereIs = (p) => {
  try {
    return path.join(fs.realpathSync(path.dirname(String(p))), path.basename(String(p)));
  } catch {
    return String(p);
  }
};
test("joining with an options.txt that can't be read waits for another start", async (t) => {
  const e = setup();
  e.add('a', '1.21.1', { version: 1, fov: 0.5 });
  e.add('b', '1.21.1', { version: 1, fov: 0.9, resourcePacks: '["file/b.zip"]' });
  await e.s.beforeLaunch('a');
  const file = path.join(e.profiles.b.root, 'minecraft', 'options.txt');
  const before = fs.readFileSync(file, 'utf8');
  const open = fsp.open;
  const m = t.mock.method(fsp, 'open', (p, ...a) => (whereIs(p) === whereIs(file) ? Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' })) : open(p, ...a)));
  await assert.rejects(e.s.beforeLaunch('b'), /No se pudo leer/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  m.mock.restore();
  await e.s.beforeLaunch('b');
  assert.equal(e.opts('b').fov, '0.5');
  assert.equal(fs.readFileSync(path.join(e.profiles.b.root, OWN_DIR, 'options.txt'), 'utf8'), before);
});

test("another profile in the place of one with its name: its options aren't the player's newest choice", async () => {
  const e = setup();
  e.add('a', '1.21.1', { version: 1, fov: 0.5 });
  e.add('Vida', '1.21.1', { version: 1, fov: 0.5 });
  await e.s.beforeLaunch('a');
  await e.s.beforeLaunch('Vida');
  // now Prism Launcher's Vida (profiles shared with it)
  const mine = e.profiles.Vida;
  e.add('theirs', '1.21.1', { version: 1, fov: 0.9, renderDistance: 32 });
  e.profiles.Vida = e.profiles.theirs;
  await e.s.beforeLaunch('Vida');
  assert.equal(e.opts('Vida').fov, '0.5');
  assert.match(fs.readFileSync(path.join(e.profiles.theirs.root, OWN_DIR, 'options.txt'), 'utf8'), /fov:0\.9/, 'its own, kept aside');
  e.profiles.Vida = mine;
  await e.s.beforeLaunch('a');
  assert.equal(e.opts('a').fov, '0.5');
});
