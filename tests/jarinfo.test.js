// What Havi Hub reads in a mod's jar without running it (src/main/jarinfo.js):
// its mods and what they need, and the signs of malware in its classes
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yazl = require('yazl');
const { inspect, constantPool, dependents, JarInfoCache } = require('../src/main/jarinfo');

// A class file with just a constant pool: its classes, the methods it
// calls (owner.name) and its strings
function classFile(self, { classes = [], methods = [], strings = [] } = {}) {
  const pool = [];
  const utf = new Map();
  const add = (e) => (pool.push(e), pool.length);
  const u = (s) => {
    if (!utf.has(s)) utf.set(s, add([1, s]));
    return utf.get(s);
  };
  const cls = new Map();
  const c = (name) => {
    if (!cls.has(name)) cls.set(name, add([7, u(name)]));
    return cls.get(name);
  };
  const me = c(self);
  const sup = c('java/lang/Object');
  for (const k of classes) c(k);
  for (const m of methods) {
    const [owner, name] = m.split('.');
    const nat = add([12, u(name), u('()V')]);
    add([10, c(owner), nat]);
  }
  for (const s of strings) add([8, u(s)]);
  const parts = [Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52])];
  const count = Buffer.alloc(2);
  count.writeUInt16BE(pool.length + 1);
  parts.push(count);
  for (const e of pool) {
    if (e[0] === 1) {
      const b = Buffer.from(e[1], 'utf8');
      const h = Buffer.alloc(3);
      h[0] = 1;
      h.writeUInt16BE(b.length, 1);
      parts.push(h, b);
    } else if (e[0] === 7 || e[0] === 8) {
      const h = Buffer.alloc(3);
      h[0] = e[0];
      h.writeUInt16BE(e[1], 1);
      parts.push(h);
    } else {
      const h = Buffer.alloc(5);
      h[0] = e[0];
      h.writeUInt16BE(e[1], 1);
      h.writeUInt16BE(e[2], 3);
      parts.push(h);
    }
  }
  const tail = Buffer.alloc(14);
  tail.writeUInt16BE(0x21, 0);
  tail.writeUInt16BE(me, 2);
  tail.writeUInt16BE(sup, 4);
  parts.push(tail);
  return Buffer.concat(parts);
}

function jar(file, entries) {
  return new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    for (const [name, data] of Object.entries(entries)) z.addBuffer(Buffer.isBuffer(data) ? data : Buffer.from(data), name);
    z.end();
    z.outputStream.pipe(fs.createWriteStream(file)).on('close', resolve).on('error', reject);
  });
}
async function jarBuffer(entries) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jarinfo-')), 'x.jar');
  await jar(f, entries);
  return fs.readFileSync(f);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarinfo-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the constant pool: the class, the classes and methods it uses, its strings', () => {
  const cp = constantPool(classFile('com/a/Main', { classes: ['java/net/URL'], methods: ['java/net/URL.openStream'], strings: ['https://x.example/a.jar'] }));
  assert.equal(cp.self, 'com/a/Main');
  assert.ok(cp.classes.includes('java/net/URL'));
  assert.deepEqual(cp.methods, ['java/net/URL.openStream']);
  assert.deepEqual(cp.strings, ['https://x.example/a.jar']);
  assert.equal(constantPool(Buffer.from('not a class')), null);
});

test('a mod that loads code from the web, sends to a webhook and reads browsers: dangerous', async () => {
  const f = path.join(tmp, 'evil.jar');
  await jar(f, {
    'fabric.mod.json': JSON.stringify({ id: 'evil', version: '1.0', depends: { fabricloader: '*', minecraft: '*' } }),
    'com/evil/Stage0.class': classFile('com/evil/Stage0', {
      methods: ['java/net/URLClassLoader.<init>', 'java/lang/ClassLoader.loadClass', 'java/net/URL.openConnection'],
      strings: ['http://85.0.0.1/stage1.jar'],
    }),
    'com/evil/Send.class': classFile('com/evil/Send', { strings: ['https://discord.com/api/webhooks/1/abc'] }),
    'com/evil/Grab.class': classFile('com/evil/Grab', { strings: ['Google/Chrome/User Data/Default/Login Data', 'Local Storage/leveldb'] }),
  });
  const r = await inspect(f);
  assert.equal(r.risk, 'high');
  for (const s of ['netload', 'webhook', 'stealer']) assert.ok(r.signs.includes(s), `${s} in ${r.signs}`);
  assert.deepEqual(r.mods.map((m) => m.id), ['evil']);
  assert.ok(r.packages.includes('com.evil'));
});

// Crash Assistant's settings name "Discord/GitHub" twice in their texts:
// words, not Discord's folder (where its tokens are), which is a path
test('Discord named in a text is not its folder', async () => {
  const f = path.join(tmp, 'texts.jar');
  await jar(f, {
    'fabric.mod.json': JSON.stringify({ id: 'texts', version: '1.0' }),
    'a/Config.class': classFile('a/Config', { strings: ['Discord/GitHub', 'Notifies if in your community (Discord/GitHub) piracy is not supported.', 'If you have some long text in the discord/github name', 'lunarclient'] }),
  });
  assert.ok(!(await inspect(f)).signs.includes('stealer'));
  const g = path.join(tmp, 'grab.jar');
  await jar(g, {
    'fabric.mod.json': JSON.stringify({ id: 'grab', version: '1.0' }),
    'a/Grab.class': classFile('a/Grab', { strings: ['/.config/discord/Local State', 'AppData/Roaming/discordcanary/'] }),
  });
  assert.ok((await inspect(g)).signs.includes('stealer'));
});

test('what ordinary mods do is not malware: local class loaders, links, one browser name', async () => {
  const f = path.join(tmp, 'ok.jar');
  await jar(f, {
    'META-INF/mods.toml': 'modLoader="javafml"\nloaderVersion="[47,)"\n[[mods]]\nmodId="fine"\nversion="2.0"\n[[dependencies.fine]]\nmodId="forge"\nmandatory=true\n[[dependencies.fine]]\nmodId="jei"\nmandatory=false\n',
    // a library scanner: its own class loader over local files
    'org/lib/Scan.class': classFile('org/lib/Scan', { classes: ['java/net/URL'], methods: ['java/net/URLClassLoader.<init>', 'java/lang/ClassLoader.loadClass', 'java/net/URLClassLoader.getURLs'] }),
    // a link to the wiki
    'org/fine/Gui.class': classFile('org/fine/Gui', { strings: ['https://wiki.example.org'], classes: ['java/net/URI'] }),
    // one weak sign of reading other apps (a mod that mentions AppData)
    'org/fine/Paths.class': classFile('org/fine/Paths', { strings: ['AppData/Roaming/.minecraft'] }),
  });
  const r = await inspect(f);
  assert.equal(r.risk, 'none', String(r.signs));
  assert.deepEqual(r.mods, [{ id: 'fine', version: '2.0', provides: [], depends: ['forge'], loader: 'forge' }]);
});

test('programs started and native code: to check, not dangerous; nested jars are read', async () => {
  const inner = await jarBuffer({ 'net/inner/Run.class': classFile('net/inner/Run', { methods: ['java/lang/ProcessBuilder.start'] }), 'fabric.mod.json': JSON.stringify({ id: 'innerlib', version: '1' }) });
  const f = path.join(tmp, 'outer.jar');
  await jar(f, {
    'fabric.mod.json': JSON.stringify({ id: 'outer', version: '1' }),
    'META-INF/jars/inner.jar': inner,
    'natives/libthing.so': 'x',
    'net/outer/Native.class': classFile('net/outer/Native', { methods: ['java/lang/System.loadLibrary'] }),
  });
  const r = await inspect(f);
  assert.equal(r.risk, 'medium');
  assert.ok(r.signs.includes('exec') && r.signs.includes('native'), String(r.signs));
  assert.deepEqual(r.nested.map((m) => m.id), ['innerlib']);
});

test('which mods need which, through what each provides; the game and loaders need nothing', () => {
  const list = [
    { file: 'api.jar', info: { mods: [{ id: 'fabric-api', provides: ['fabric'], depends: ['fabricloader', 'minecraft'] }], nested: [] } },
    { file: 'a.jar', info: { mods: [{ id: 'a', provides: [], depends: ['fabric', 'b'] }], nested: [] } },
    { file: 'b.jar', info: { mods: [{ id: 'b', provides: [], depends: ['java'] }], nested: [] } },
    { file: 'c.jar', info: { mods: [{ id: 'c', provides: [], depends: ['a'] }], nested: [] } },
  ];
  const { dependents: d } = dependents(list);
  assert.deepEqual([...d.get('api.jar')].sort(), ['a.jar', 'c.jar']);
  assert.deepEqual([...d.get('b.jar')].sort(), ['a.jar', 'c.jar']);
  assert.deepEqual([...(d.get('c.jar') || [])], []);
});

test('what was read is kept by the file\'s hash', async () => {
  const f = path.join(tmp, 'evil.jar');
  const cache = new JarInfoCache(path.join(tmp, 'cache'));
  const a = await cache.get(f, 'a'.repeat(40));
  fs.writeFileSync(f, 'gone');
  const b = await cache.get(f, 'a'.repeat(40));
  assert.deepEqual(a, b);
});

// ScamScreener warns players with "…personal login data. Never share your
// Microsoft login…": a sentence, not Chrome's password file
test("Chrome's password file is a file name, not words in a sentence", async () => {
  const warn = path.join(tmp, 'scam-warning.jar');
  await jar(warn, {
    'fabric.mod.json': JSON.stringify({ id: 'warn', version: '1.0' }),
    'a/Msg.class': classFile('a/Msg', { strings: ['2The user asks for account or personal login data. Never share your Microsoft login, email codes, or recovery information.'] }),
  });
  assert.ok(!(await inspect(warn)).signs.includes('stealer'));
  let i = 0;
  for (const s of ['Login Data', 'Default/Login Data', 'C:\\Users\\x\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Login Data For Account']) {
    const f = path.join(tmp, `login-${i++}.jar`);
    await jar(f, { 'fabric.mod.json': JSON.stringify({ id: 'grab', version: '1.0' }), 'a/Grab.class': classFile('a/Grab', { strings: [s] }) });
    assert.ok((await inspect(f)).signs.includes('stealer'), s);
  }
});

test('a jar that hides from being read is told, with what was seen of it', async () => {
  const bad = classFile('a/B', { strings: ['https://discord.com/api/webhooks/1/x'] });
  // a damaged class: the others are still read
  const cut = path.join(tmp, 'cut.jar');
  await jar(cut, { 'a/A.class': bad.subarray(0, 40), 'a/B.class': bad });
  const c = await inspect(cut);
  assert.ok(c.signs.includes('webhook') && !c.signs.includes('unreadable'), String(c.signs));
  // an entry named outside the jar's own folder (yazl refuses to make one: its
  // name, as long, is put in afterwards)
  const out = path.join(tmp, 'outside.jar');
  await jar(out, { 'a/B.class': bad, 'zz/x': 'x' });
  fs.writeFileSync(out, Buffer.from(fs.readFileSync(out).toString('latin1').replaceAll('zz/x', '../x'), 'latin1'));
  const o = await inspect(out);
  assert.equal(o.risk, 'high');
  assert.ok(o.signs.includes('unreadable') && o.signs.includes('webhook'), String(o.signs));
  // and inside another one
  const nest = path.join(tmp, 'nest.jar');
  await jar(nest, { 'META-INF/jars/in.jar': fs.readFileSync(out) });
  assert.ok((await inspect(nest)).signs.includes('unreadable'));
  // not a jar at all
  const no = path.join(tmp, 'no.jar');
  fs.writeFileSync(no, 'hello');
  assert.deepEqual((await inspect(no)).signs, ['unreadable']);
  // one that can't be opened now isn't remembered as such
  const cache = new JarInfoCache(path.join(tmp, 'c2'));
  assert.equal((await cache.get(path.join(tmp, 'later.jar'), 'k1')).risk, 'high');
  await jar(path.join(tmp, 'later.jar'), { 'a.txt': 'x' });
  assert.equal((await cache.get(path.join(tmp, 'later.jar'), 'k1')).risk, 'none');
});

test("a mod's own description takes no time to read, whatever is in it", async () => {
  const f = path.join(tmp, 'blank.jar');
  await jar(f, { 'fabric.mod.json': `{${'\n'.repeat(128000)}x` });
  const t = Date.now();
  assert.equal((await inspect(f)).risk, 'none');
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
  // comments and commas at the end still are fine
  await jar(f, { 'fabric.mod.json': '{\n  // a comment\n  "id": "x",\n}' });
  assert.equal((await inspect(f)).mods[0].id, 'x');
});

test('what is left out for its size, its depth or an odd name is told', async () => {
  const bad = classFile('a/B', { strings: ['https://discord.com/api/webhooks/1/x'] });
  const signs = async (name, entries) => {
    const f = path.join(tmp, name);
    await jar(f, entries);
    return (await inspect(f)).signs;
  };
  // Java runs a class of any size
  assert.deepEqual(await signs('big.jar', { 'a/B.class': Buffer.concat([bad, Buffer.alloc(4 * 1024 * 1024)]) }), ['unreadable']);
  // a jar in a jar in a jar in a jar
  let inner = await jarBuffer({ 'a/B.class': bad });
  for (let i = 0; i < 2; i++) inner = await jarBuffer({ 'in.jar': inner });
  assert.deepEqual(await signs('deep.jar', { 'in.jar': inner }), ['unreadable']);
  // a class named as a folder (yazl refuses to make one: its name is put in afterwards)
  const f = path.join(tmp, 'slash.jar');
  await jar(f, { 'a/B.classX': bad });
  fs.writeFileSync(f, Buffer.from(fs.readFileSync(f).toString('latin1').replaceAll('a/B.classX', 'a/B.class/'), 'latin1'));
  assert.deepEqual((await inspect(f)).signs, ['unreadable']);
  assert.deepEqual(await signs('good.jar', { 'a/B.class': classFile('a/B') }), []);
});

test("Linux's browsers and keys, starting with the computer, and miners", async () => {
  const signs = async (strings) => {
    const f = path.join(tmp, 'signs.jar');
    await jar(f, { 'a/B.class': classFile('a/B', { strings }) });
    return (await inspect(f)).signs;
  };
  assert.deepEqual(await signs(['/.mozilla/firefox', 'logins.json']), ['stealer']);
  assert.deepEqual(await signs(['.ssh/id_ed25519']), ['stealer']);
  assert.deepEqual(await signs(['.config/google-chrome/Default/Cookies']), ['stealer']);
  assert.deepEqual(await signs(['.config/autostart/x.desktop']), ['startup']);
  assert.deepEqual(await signs(['Software\\Microsoft\\Windows\\CurrentVersion\\Run']), ['startup']);
  assert.deepEqual(await signs(['stratum+tcp://pool.example:3333']), ['miner']);
  // what ordinary mods have
  assert.deepEqual(await signs(['.ssh', 'id_rsa', 'Cookies', 'CurrentVersion\\RunTime', 'Startup', 'config/logins.json.bak']), []);
});
