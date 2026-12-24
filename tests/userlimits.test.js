// What a person can do by mistake (an empty picture, a program renamed to
// .png, a mod dragged onto itself, impossible names and numbers) and files
// made on purpose to break the app (run with: npm test)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { Content } = require('../src/main/prism/content');
const { Worlds } = require('../src/main/prism/worlds');
const { Skins } = require('../src/main/prism/skins');
const groups = require('../src/main/prism/groups');
const nbt = require('../src/main/util/nbt');
const zip = require('../src/main/util/zip');
const { IniFile } = require('../src/main/util/ini');
const { readImage, safeToDecode, sizeOf } = require('../src/main/util/image');
const { safeName, isChildName } = require('../src/main/util/fsx');
const { getBuffer } = require('../src/main/util/http');
const { inRange } = require('../src/shared/limits');
const { resolvePalette, themeColors, hasPreset, PRESETS } = require('../src/shared/themes');

let tmp;
let data;
let ctx;
let instances;
let content;
let worlds;
let icons;

test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-limits-'));
  data = path.join(tmp, 'data');
  await fsp.mkdir(data);
  await fsp.writeFile(path.join(data, 'prismlauncher.cfg'), '[General]\nConfigVersion=1.3\n');
  ctx = new PrismContext(data, null);
  const cfg = new AppConfig(tmp);
  await cfg.load();
  instances = new Instances(ctx, cfg);
  content = new Content(instances, path.join(tmp, 'cache'));
  worlds = new Worlds(instances);
  icons = (await ctx.dirs()).iconsDir;
});
test.after(() => fsp.rm(tmp, { recursive: true, force: true }));

const create = (name) => instances.create({ name, mcVersion: '1.21.1' });
const gameDir = (id) => path.join(data, 'instances', id, 'minecraft');

// ---------- pictures ----------
function chunk(type, body) {
  const b = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const out = Buffer.alloc(b.length + 8);
  out.writeUInt32BE(body.length, 0);
  b.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(b), b.length + 4);
  return out;
}
function png(w, h, extra = []) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6], 8);
  const pixels = w * h > 1e6 ? Buffer.alloc(8) : Buffer.alloc((w * 4 + 1) * h);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), ...extra, chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
const EXE = Buffer.concat([Buffer.from('MZ\x90\0', 'latin1'), Buffer.alloc(400, 1)]);
const EMPTY = /vacía/;
const BAD = /no es una imagen o está dañado/;

test('a picture is told by its bytes, whole and without anything carried along', () => {
  assert.equal(readImage(png(2, 3)).ext, 'png');
  assert.equal(readImage(GIF).ext, 'gif');
  assert.equal(readImage(WEBP).ext, 'webp');
  assert.throws(() => readImage(null), EMPTY);
  assert.throws(() => readImage(Buffer.alloc(0)), EMPTY);
  assert.throws(() => readImage(EXE), BAD);
  assert.throws(() => readImage(Buffer.from('<svg onload="alert(1)"/>')), BAD);
  assert.throws(() => readImage(png(8, 8).subarray(0, 60)), BAD, 'cut half way');
  assert.throws(() => readImage(png(8, 8).subarray(0, 8)), BAD, 'only its first bytes');
  const loaded = Buffer.concat([png(2, 2, [chunk('tEXt', Buffer.from('Comment\0HIDDEN'))]), Buffer.from('MZ PAYLOAD')]);
  const clean = readImage(loaded).data;
  assert.ok(!clean.includes('HIDDEN') && !clean.includes('PAYLOAD'));
  assert.deepEqual(clean, png(2, 2));
});

test('a small file that says it is a gigantic picture is refused', async () => {
  const bomb = png(30000, 30000);
  assert.ok(bomb.length < 1000);
  assert.throws(() => readImage(bomb), /demasiado grande/);
  const file = path.join(tmp, 'bomb.png');
  await fsp.writeFile(file, bomb);
  assert.equal(safeToDecode(await sizeOf(file)), false);
  await fsp.writeFile(file, png(64, 64));
  assert.equal(safeToDecode(await sizeOf(file)), true);
});

test('an empty or false picture leaves the one that was there', async () => {
  const id = await create('Con foto');
  await instances.setImage(id, png(4, 4));
  await instances.setGroupImage('Con foto', png(4, 4));
  const before = (await fsp.readdir(icons)).sort();
  for (const bad of [null, undefined, Buffer.alloc(0), EXE, 'texto']) {
    await assert.rejects(instances.setImage(id, bad), /imagen/);
    await assert.rejects(instances.setGroupImage('Con foto', bad), /imagen/);
  }
  assert.deepEqual((await fsp.readdir(icons)).sort(), before);
  assert.ok((await instances.groupImages(['Con foto']))['Con foto']);
  // a new one in another format takes its place
  await instances.setImage(id, GIF);
  assert.equal((await fsp.readdir(icons)).length, before.length);
});

test('two profiles never share a picture file', async () => {
  const pairs = [['Mi Pack', 'Mi_Pack'], ['x'.repeat(64), 'x'.repeat(64)]];
  for (const [a, b] of pairs) {
    const one = await create(a);
    const two = await create(b);
    assert.notEqual(one, two);
    assert.notEqual(await instances.setImage(one, png(3, 3)), await instances.setImage(two, png(5, 5)));
  }
});

test('a skin has to have its pixels', async () => {
  const skins = new Skins(ctx);
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47, 0);
  header.writeUInt32BE(64, 16);
  header.writeUInt32BE(64, 20);
  for (const bad of [header, Buffer.alloc(0), EXE, png(65, 64)]) await assert.rejects(skins.add(bad, { name: 'x' }));
  assert.ok(await skins.add(png(64, 64), { name: 'Buena' }));
});

// ---------- names ----------
test('groups with names JavaScript already uses', async () => {
  const id = await create('En grupos');
  for (const g of ['constructor', 'toString', 'hasOwnProperty']) {
    await instances.setGroup(id, g);
    assert.equal((await groups.loadGroups(ctx)).map.get(id), g);
    await instances.setGroupImage(g, png(2, 2));
    assert.ok(Object.hasOwn(await instances.groupImages([g]), g));
  }
  await instances.setGroup(id, 'Normal');
  assert.equal((await groups.loadGroups(ctx)).map.get(id), 'Normal');
});

test('names Windows or the engine keep for themselves', async () => {
  assert.match(safeName('con.txt'), /^_/);
  assert.match(safeName('NUL.png'), /^_/);
  assert.doesNotMatch(safeName('a'.repeat(63) + '.'.repeat(5)), /[. ]$/);
  assert.ok(safeName('😀'.repeat(200)).isWellFormed(), 'no emoji cut in half');
  for (const bad of ['', '.', '..', 'a/b', '../x', ...(process.platform === 'win32' ? ['a\\b', 'C:x'] : []), 'a\0b', null, 5]) assert.equal(isChildName(bad), false, String(bad));
  const id = await create('instgroups.json');
  assert.notEqual(id.toLowerCase(), 'instgroups.json');
  await instances.setGroup(id, 'Normal');
  assert.equal((await groups.loadGroups(ctx)).map.get(id), 'Normal');
});

test('a profile is always inside the profiles folder', async () => {
  await fsp.mkdir(path.join(tmp, 'fuera'));
  await fsp.writeFile(path.join(tmp, 'fuera', 'instance.cfg'), '');
  for (const id of ['../../fuera', '..', '', '.', path.join(tmp, 'fuera')]) await assert.rejects(instances.locate(id));
});

// ---------- mods ----------
const jar = (file, meta) => zip.writeZip(file, [{ name: 'fabric.mod.json', buffer: Buffer.from(JSON.stringify(meta)) }]);

test('a mod dragged from its own folder stays where it is', async () => {
  const id = await create('Arrastrado');
  const mods = path.join(gameDir(id), 'mods');
  await fsp.mkdir(mods, { recursive: true });
  const file = path.join(mods, 'ok.jar');
  await jar(file, { id: 'ok', name: 'Ok', version: '1' });
  const before = await fsp.readFile(file);
  await content.addFiles(id, 'mods', [file]).catch(() => {});
  assert.deepEqual(await fsp.readFile(file), before);
});

test('only real mods are added, and a bad one does not stop the rest', async () => {
  const id = await create('Agregados');
  const mods = path.join(gameDir(id), 'mods');
  const src = path.join(tmp, 'src');
  await fsp.mkdir(path.join(src, 'carpeta.jar'), { recursive: true });
  const at = (n) => path.join(src, n);
  await fsp.writeFile(at('virus.exe'), EXE);
  await fsp.writeFile(at('virus.jar'), EXE);
  await fsp.writeFile(at('vacio.jar'), '');
  await jar(at('bien.jar'), { id: 'bien', name: 'Bien', version: '1' });
  for (const n of ['virus.exe', 'virus.jar', 'vacio.jar', 'carpeta.jar', 'no-esta.jar']) {
    await assert.rejects(content.addFiles(id, 'mods', [at(n)]), (e) => !/EISDIR|ENOENT/.test(e.message), n);
  }
  await content.addFiles(id, 'mods', ['virus.exe', 'vacio.jar', 'bien.jar'].map(at));
  assert.deepEqual(await fsp.readdir(mods), ['bien.jar']);
});

test('a mod with odd information does not empty the list', async () => {
  const id = await create('Raros');
  const mods = path.join(gameDir(id), 'mods');
  await fsp.mkdir(mods, { recursive: true });
  await jar(path.join(mods, 'ok.jar'), { id: 'ok', name: 'Ok', version: '1' });
  await jar(path.join(mods, 'raro.jar'), { id: 7, name: 5, version: { a: 1 }, description: { x: 1 }, authors: [{ name: { z: 1 } }, null] });
  const { items } = await content.list(id, 'mods');
  assert.equal(items.length, 2);
  for (const i of items) for (const k of ['name', 'version', 'description']) assert.ok(i[k] === undefined || i[k] === null || typeof i[k] === 'string', `${i.name}.${k}`);
});

test('a zip that grows to fill the disk is not opened', async () => {
  const file = path.join(tmp, 'zipbomb.zip');
  await zip.writeZip(file, [{ name: 'a.txt', buffer: Buffer.alloc(1000) }]);
  const buf = await fsp.readFile(file);
  // its directory says 3 GB come out of a few bytes
  const cd = buf.indexOf(Buffer.from('504b0102', 'hex'));
  buf.writeUInt32LE(3 * 1024 ** 3, cd + 24);
  await fsp.writeFile(file, buf);
  await assert.rejects(zip.extractPrefix(file, '', path.join(tmp, 'salida')), /no es seguro|espacio/);
  assert.ok(!fs.existsSync(path.join(tmp, 'salida', 'a.txt')));
});

// ---------- worlds and servers ----------
test('worlds: only one of the list is removed, never the whole folder', async () => {
  const id = await create('Mundos');
  const saves = path.join(gameDir(id), 'saves');
  await fsp.mkdir(path.join(saves, 'm1'), { recursive: true });
  await fsp.writeFile(path.join(saves, 'm1', 'level.dat'), 'x');
  for (const bad of ['', '.', '..', '../mods', null, undefined]) {
    await assert.rejects(worlds.remove(id, bad));
    await assert.rejects(worlds.duplicate(id, bad));
  }
  assert.ok(fs.existsSync(path.join(saves, 'm1', 'level.dat')));
  assert.equal((await worlds.list(id)).length, 1, 'a damaged level.dat is still listed');
});

test('servers need an address, and their names fit', async () => {
  const id = await create('Servidores');
  await fsp.mkdir(gameDir(id), { recursive: true });
  for (const bad of [{}, null, { name: 'x', ip: '' }, { name: 'x', ip: '   ' }]) await assert.rejects(worlds.addServer(id, bad), /dirección/);
  await worlds.addServer(id, { name: 'x'.repeat(70000), ip: 'mc.example.com' });
  const [s] = await worlds.listServers(id);
  assert.equal(s.ip, 'mc.example.com');
  assert.ok(s.name.length <= 64);
  await assert.rejects(worlds.removeServer(id, 9));
  assert.equal((await worlds.listServers(id)).length, 1);
});

test('a level.dat made to hang or to fill the memory is refused at once', () => {
  // in its own process: before, the first one never came back
  const code = `
    const nbt = require(${JSON.stringify(require.resolve('../src/main/util/nbt'))});
    const zlib = require('node:zlib');
    const len = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
    const head = Buffer.from([10, 0, 0]);
    const bad = {
      negative: Buffer.concat([head, Buffer.from([7, 0, 1, 97]), len(-9), Buffer.alloc(20)]),
      hugeList: Buffer.concat([head, Buffer.from([9, 0, 1, 97, 0]), len(0x7fffffff)]),
      deep: Buffer.concat([head, Buffer.from([9, 0, 1, 97]), Buffer.concat(Array(100000).fill(Buffer.from([9, 0, 0, 0, 1])))]),
      bomb: zlib.gzipSync(Buffer.alloc(200 * 1024 * 1024)),
    };
    for (const [k, b] of Object.entries(bad)) { let ok = false; try { nbt.parse(b); } catch (e) { ok = !(e instanceof RangeError && /call stack/.test(e.message)); } if (!ok) { console.error(k); process.exit(1); } }
  `;
  const r = spawnSync(process.execPath, ['--max-old-space-size=256', '-e', code], { timeout: 30000, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || String(r.error || r.signal));
  assert.equal(typeof nbt.parse, 'function');
});

// ---------- numbers, texts and themes ----------
test('numbers a person types stay between what works', () => {
  assert.equal(inRange('MinecraftWinWidth', '-5'), 100);
  assert.equal(inRange('MinecraftWinWidth', '99999999999'), 16384);
  assert.equal(inRange('MinecraftWinHeight', ''), undefined);
  assert.equal(inRange('MinecraftWinHeight', 'abc'), undefined);
  assert.equal(inRange('MinecraftWinHeight', '1080'), 1080);
  assert.equal(inRange('ProxyPort', 99999), 65535);
  assert.equal(inRange('ProxyPort', 0), undefined);
  assert.equal(inRange('MaxMemAlloc', Infinity), 1048576);
  assert.equal(inRange('JvmArgs', '-Xss1M'), '-Xss1M', 'the rest stays as it is');
  assert.equal(inRange('constructor', 'x'), 'x');
});

test('a damaged settings file is still read', () => {
  const ini = new IniFile('[General]\nname=a\\x110000z\nother=1\n');
  assert.equal(ini.get('other'), '1');
  assert.equal(typeof ini.get('name'), 'string');
});

test('a theme file cannot leave the app without colors', () => {
  for (const p of ['constructor', '__proto__', 'toString', 'nope', null, {}]) {
    assert.equal(hasPreset(p), false);
    assert.deepEqual(resolvePalette(p, {}), PRESETS.forge.colors);
  }
  assert.equal(themeColors(null), null);
  assert.equal(themeColors([]), null);
  assert.equal(themeColors({ accent: 'red; background: url(https://x)', constructor: '#ffffff' }), null);
  assert.deepEqual(themeColors({ accent: '#123456', other: '#123456' }), { accent: '#123456' });
});

test('a picture from the network has a limit', async (t) => {
  const server = http.createServer((req, res) => {
    const total = 300000;
    if (req.url === '/said') res.setHeader('Content-Length', total);
    res.end(Buffer.alloc(total));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(getBuffer(`${url}/said`, { max: 1000 }), /demasiado grande/);
  await assert.rejects(getBuffer(`${url}/unsaid`, { max: 1000 }), /demasiado grande/);
  assert.equal((await getBuffer(`${url}/said`, { max: 400000 })).length, 300000);
});
