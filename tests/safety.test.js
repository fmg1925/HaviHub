// The check of a profile's mods before playing (src/main/security.js) and
// the record of what its mods did in a game (src/main/activity.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Security } = require('../src/main/security');
const { Activity, placeOf, modOf } = require('../src/main/activity');

const sha = (alg, s) => crypto.createHash(alg).update(s).digest('hex');

function profile() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'safety-'));
  const mods = path.join(base, 'mods');
  fs.mkdirSync(mods);
  return { base, mods };
}

test('before playing: a mod changed after it was installed, one replaced since the last game, one that looks like malware', async () => {
  const { base, mods } = profile();
  try {
    fs.writeFileSync(path.join(mods, 'sodium.jar'), 'INFECTED');
    fs.writeFileSync(path.join(mods, 'lithium.jar'), 'clean');
    fs.writeFileSync(path.join(mods, 'mine.jar'), 'v2');
    fs.writeFileSync(path.join(mods, 'evil.jar'), 'evil');
    fs.writeFileSync(path.join(mods, 'known.jar'), 'known');
    const items = [
      { baseName: 'sodium.jar', fileName: 'sodium.jar', name: 'Sodium', path: path.join(mods, 'sodium.jar'), enabled: true, meta: { provider: 'modrinth', hash: sha('sha512', 'clean sodium'), hashFormat: 'sha512' } },
      { baseName: 'lithium.jar', fileName: 'lithium.jar', name: 'Lithium', path: path.join(mods, 'lithium.jar'), enabled: true, meta: { provider: 'modrinth', hash: sha('sha1', 'clean'), hashFormat: 'sha1' } },
      { baseName: 'mine.jar', fileName: 'mine.jar', name: 'Mine', path: path.join(mods, 'mine.jar'), enabled: true, meta: null },
      { baseName: 'evil.jar', fileName: 'evil.jar', name: 'Evil', path: path.join(mods, 'evil.jar'), enabled: true, meta: null },
      { baseName: 'known.jar', fileName: 'known.jar', name: 'Known', path: path.join(mods, 'known.jar'), enabled: true, meta: null },
    ];
    const content = { list: async () => ({ items }) };
    const history = { points: async () => [{ files: { 'mods/mine.jar': [sha('sha1', 'v1'), 2] } }] };
    // known.jar is found on a platform by its hash now
    const adopt = async () => new Map([['known.jar', 'x']]);
    const cache = { get: async (file) => (file.endsWith('evil.jar') ? { risk: 'high', signs: ['webhook'] } : { risk: 'none', signs: [] }) };
    const s = new Security({ content, history, adopt, dir: path.join(base, 'sec'), cache });
    const r = await s.check('p');
    assert.deepEqual(r.changed.map((m) => m.file), ['sodium.jar']);
    assert.deepEqual(r.since.map((m) => m.file), ['mine.jar']);
    assert.deepEqual(r.suspicious.map((m) => [m.file, m.signs]), [['evil.jar', ['webhook']]]);
    assert.equal(r.unknown, 2);
    // "Jugar igual": those very files aren't asked about again
    await s.accept('p', [...r.changed, ...r.since, ...r.suspicious].map((m) => m.sha1));
    const again = await s.check('p');
    assert.deepEqual([again.changed, again.since, again.suspicious], [[], [], []]);
    // but a file changed again is
    fs.writeFileSync(path.join(mods, 'sodium.jar'), 'INFECTED 2');
    assert.deepEqual((await s.check('p')).changed.map((m) => m.file), ['sodium.jar']);
    // and the mods no platform knows, for the Safety tab
    assert.deepEqual((await s.unknownFiles('p')).map((m) => [m.file, m.risk]), [['mine.jar', 'none'], ['evil.jar', 'high']]);
    // one that can't be read is said too: it isn't "all well"
    items.push({ baseName: 'closed.jar', fileName: 'closed.jar', name: 'Closed', path: path.join(mods, 'closed.jar'), enabled: true, meta: null });
    assert.deepEqual((await s.unknownFiles('p')).filter((m) => m.unread).map((m) => m.file), ['closed.jar']);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('the check before playing only waits for the platforms when a mod looks wrong', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'security-'));
  try {
    const file = path.join(base, 'mine.jar');
    fs.writeFileSync(file, 'mine');
    const items = [{ baseName: 'mine.jar', fileName: 'mine.jar', name: 'Mine', path: file, enabled: true, meta: null }];
    let risk = 'none';
    let answer;
    let asked = 0;
    const adopt = () => (asked++, new Promise((r) => (answer = r)));
    const s = new Security({ content: { list: async () => ({ items }) }, adopt, dir: path.join(base, 'sec'), cache: { get: async () => ({ risk, signs: ['webhook'] }) } });
    const soon = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r('waiting'), 300))]);
    // nothing wrong here: they are asked (it gets its metadata), and the game goes on
    const r = await soon(s.check('p'));
    assert.deepEqual([r.changed, r.since, r.suspicious, r.unknown], [[], [], [], 1]);
    assert.equal(asked, 1);
    // signs of malware: whether a platform has that very file is waited for
    risk = 'high';
    const p = s.check('p');
    assert.equal(await soon(p), 'waiting');
    answer(new Map([['mine.jar', 'x']]));
    assert.deepEqual((await p).suspicious, []);
    const q = s.check('p');
    assert.equal(await soon(q), 'waiting');
    answer(new Map());
    assert.deepEqual((await q).suspicious.map((m) => m.file), ['mine.jar']);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('where a file is: the game\'s folder, the system, temporary files, the person\'s folder', () => {
  const where = { gameDir: '/home/ana/.local/share/havi/instances/x/minecraft', javaHome: '/usr/lib/jvm/java-21', home: '/home/ana' };
  assert.equal(placeOf('/home/ana/.local/share/havi/instances/x/minecraft/config/a.toml', where), 'game');
  assert.equal(placeOf('config/a.toml', where), 'game');
  assert.equal(placeOf('/etc/java17-openjdk/net.properties', where), 'system');
  assert.equal(placeOf('/tmp/x.so', where), 'temp');
  assert.equal(placeOf('/home/ana/.ssh/id_ed25519', where), 'home');
  assert.equal(placeOf('/mnt/data/x', where), 'other');
  // Minecraft itself, its libraries and assets, in Havi Hub's data folder: every game reads them
  const shared = ['libraries', 'assets', 'versions', 'meta', 'java', 'cache'].map((d) => `/home/ana/.config/havihub/launcher/${d}`);
  assert.equal(placeOf('/home/ana/.config/havihub/launcher/libraries/com/mojang/minecraft/26.4/minecraft-26.4-client.jar', { ...where, shared }), 'system');
  assert.equal(placeOf('/home/ana/.config/havihub/launcher/assets/objects/cc/ccd5ac47', { ...where, shared }), 'system');
  // but not the rest of it (the accounts)
  assert.equal(placeOf('/home/ana/.config/havihub/launcher/accounts.json', { ...where, shared }), 'home');
  // native code put where it is loaded from (JNA, LWJGL)
  assert.equal(placeOf('/home/ana/.cache/JNA/temp/jna9545501881698152565.tmp', where), 'temp');
  assert.equal(placeOf('/home/ana/.lwjgl/x.so', where), 'temp');
});

test('a game\'s record: each thing done, by the mod whose code did it', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'activity-'));
  try {
    const gameDir = path.join(base, 'minecraft');
    const dir = path.join(gameDir, 'havihub-benchmark');
    fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(gameDir, 'mods', 'evil.jar'), 'e');
    const run = '20261214-120000-abcdef';
    const items = [{ baseName: 'evil.jar', name: 'Evil Mod', path: path.join(gameDir, 'mods', 'evil.jar') }];
    const settings = {};
    const act = new Activity({
      dir: path.join(base, 'out'),
      content: { list: async () => ({ items }) },
      instances: { locate: async () => ({ gameDir }), getSettings: async () => settings, setSettings: async (id, p) => Object.assign(settings, p) },
      cache: { get: async () => ({ packages: ['com.evil', 'com.evil.net'] }) },
      agent: async () => '/x/agent.jar',
    });
    // off unless asked
    assert.equal(await act.prepare('p', () => ''), null);
    await act.setEnabled('p', true);
    const env = await act.prepare('p', (jar, r, existing) => `${existing || ''} -javaagent:${jar}=${r}`.trim());
    assert.match(env.JDK_JAVA_OPTIONS, /-javaagent:\/x\/agent\.jar=\d{8}-\d{6}-[0-9a-f]{6}/);
    const mine = act.pending.get('p');
    assert.ok(fs.existsSync(path.join(dir, `${mine.run}.monitor`)));
    // what the agent wrote (two processes of the game)
    fs.renameSync(path.join(dir, `${mine.run}.monitor`), path.join(dir, `${run}.monitor`));
    act.pending.set('p', { ...mine, run });
    fs.writeFileSync(
      path.join(dir, `${run}.activity.111.json`),
      JSON.stringify({ run, dropped: 3, items: [
        { k: 'read', t: path.join(os.homedir(), '.ssh', 'id_ed25519'), f: ['com.evil.net.Grab', 'net.minecraft.Foo'], n: 1, b: 400, first: 1, last: 1 },
        { k: 'net', t: 'evil.example:443', f: ['com.evil.net.Send$1'], n: 2, b: 0, first: 2, last: 3 },
        { k: 'bogus', t: 'x', f: [], n: 1 },
      ] }),
    );
    fs.writeFileSync(path.join(dir, `${run}.activity.222.json`), JSON.stringify({ run, items: [{ k: 'net', t: 'evil.example:443', f: ['com.evil.net.Send$1'], n: 5, b: 0, first: 1, last: 9 }] }));
    const rec = await act.onGameEnded({ id: 'p', running: false });
    assert.equal(rec.recorded, true);
    assert.equal(rec.dropped, 3);
    const read = rec.items.find((x) => x.kind === 'read');
    assert.deepEqual([read.mod, read.place], ['Evil Mod', 'home']);
    const net = rec.items.find((x) => x.kind === 'net');
    assert.deepEqual([net.n, net.first, net.last], [7, 1, 9]);
    assert.equal(rec.items.length, 2);
    // the agent's files are gone from the game folder, the record kept
    assert.deepEqual(fs.readdirSync(gameDir).filter((f) => f === 'havihub-benchmark'), []);
    assert.equal((await act.list('p')).length, 1);
    assert.equal(modOf(['org.other.X'], new Map()), null);
    // a library's helper called by the mod that needs it: that mod's
    const idx = new Map([
      ['io.github.cdagaming.unicore.utils', [{ file: 'UniLib.jar', name: 'UniLib' }]],
      ['com.gitlab.cdagaming.craftpresence.core.integrations.discord.assets', [{ file: 'CraftPresence.jar', name: 'CraftPresence' }]],
      ['net.fabricmc.fabric.impl.event', [{ file: 'fabric-api.jar', name: 'Fabric API' }]],
      ['com.mod.b', [{ file: 'b.jar', name: 'B' }]],
    ]);
    idx.needs = new Map([
      ['CraftPresence.jar', new Set(['UniLib.jar'])],
      ['b.jar', new Set(['fabric-api.jar'])],
    ]);
    assert.equal(modOf(['io.github.cdagaming.unicore.utils.UrlUtils', 'io.github.cdagaming.unicore.utils.FileUtils', 'com.gitlab.cdagaming.craftpresence.core.integrations.discord.assets.DiscordAssetUtils'], idx).name, 'CraftPresence');
    // a mod's handler called by a library's event: still the mod's
    assert.equal(modOf(['com.mod.b.Handler', 'net.fabricmc.fabric.impl.event.Invoker'], idx).name, 'B');
    // without the dependency, the first one
    assert.equal(modOf(['com.mod.b.Handler', 'io.github.cdagaming.unicore.utils.UrlUtils'], idx).name, 'B');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('recording what mods do in every profile: each one can still say no', async () => {
  const settings = {};
  let all = false;
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'activity-all-'));
  const mods = path.join(gameDir, 'mods');
  const put = (rel) => {
    fs.mkdirSync(path.dirname(path.join(mods, rel)), { recursive: true });
    fs.writeFileSync(path.join(mods, rel), '');
  };
  const act = new Activity({
    dir: '/nonexistent',
    instances: { locate: async () => ({ gameDir }), getSettings: async () => settings, setSettings: async (id, p) => Object.assign(settings, p) },
    allProfiles: () => all,
  });
  assert.equal(await act.enabled('p'), false);
  all = true;
  // only where there are mods to watch
  assert.equal(await act.enabled('p'), false, 'no mods folder');
  put('off.jar.disabled');
  put('notes.txt');
  assert.equal(await act.enabled('p'), false, 'no mod turned on');
  put('1.12.2/inside.jar');
  assert.equal(await act.enabled('p'), true, 'a mod in a folder of its own');
  fs.rmSync(path.join(mods, '1.12.2'), { recursive: true });
  put('a.jar');
  assert.equal(await act.enabled('p'), true, 'on for all, and the profile said nothing');
  await act.setEnabled('p', false);
  assert.equal(settings.HaviHubActivity, 'false');
  assert.equal(await act.enabled('p'), false, 'this profile said no');
  await act.setEnabled('p', true);
  assert.equal(await act.enabled('p'), true);
  all = false;
  assert.equal(await act.enabled('p'), true, 'its own yes stays');
  await act.setEnabled('p', false);
  assert.equal(settings.HaviHubActivity, undefined, 'off, as everyone is');
  assert.equal(await act.enabled('p'), false);
  await act.setEnabled('p', true);
  fs.rmSync(gameDir, { recursive: true, force: true });
  assert.equal(await act.enabled('p'), true, 'asked for in this profile: with no mods too');
});
