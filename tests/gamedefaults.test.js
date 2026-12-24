// The game settings new profiles start with: Minecraft's own for who installs
// Havi Hub now, the ones they had for who already used it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { MINECRAFT, HAVI } = require('../src/shared/gamedefaults.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-defaults-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
async function setup(saved, options) {
  const dir = path.join(tmp, String(n++));
  const root = path.join(dir, 'profile');
  fs.mkdirSync(path.join(root, 'minecraft'), { recursive: true });
  fs.writeFileSync(path.join(root, 'instance.cfg'), '[General]\nname=Test\n');
  const file = path.join(root, 'minecraft', 'options.txt');
  if (options) fs.writeFileSync(file, options);
  if (saved !== undefined) fs.writeFileSync(path.join(dir, 'config.json'), typeof saved === 'string' ? saved : JSON.stringify(saved));
  const cfg = new AppConfig(dir);
  await cfg.load();
  const inst = new Instances(null, cfg);
  inst.get = async () => ({ root, mcVersion: '1.21.4' });
  const parse = (text) => {
    const o = Object.fromEntries(text.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
    delete o.version; // (writeOptions: so the game takes the values as they are)
    return o;
  };
  return {
    cfg,
    inst,
    game: path.join(root, 'minecraft'),
    options: () => (fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8')) : null),
    onDisk: () => JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')),
  };
}

test('installed now: Minecraft writes its own options, and a modpack keeps the ones it brings', async () => {
  const s = await setup();
  assert.deepEqual(s.cfg.get().inGameDefaults, MINECRAFT);
  await s.inst.writeDefaultOptions(s.game);
  assert.equal(s.options(), null, 'nothing to write');
  await s.inst.syncGameSettings('x');
  assert.equal(s.options(), null);
  const pack = await setup(undefined, 'renderDistance:6\nfov:0.5\nguiScale:3\n');
  await pack.inst.syncGameSettings('x');
  assert.deepEqual(pack.options(), { renderDistance: '6', fov: '0.5', guiScale: '3' });
});

test('installed now, and a setting changed in Havi Hub: that one is written, and so is going back', async () => {
  const s = await setup();
  await s.cfg.update({ inGameDefaults: { fov: 90 } });
  assert.equal(s.onDisk().inGameBase, 'minecraft');
  await s.inst.syncGameSettings('x');
  assert.deepEqual(s.options(), { fov: '0.5' });
  await s.cfg.update({ inGameDefaults: { fov: 70 } });
  await s.inst.syncGameSettings('x');
  assert.equal(Number(s.options().fov), 0);
  // the button with Havi's
  await s.cfg.replaceKey('inGameDefaults', { ...HAVI, keys: {}, lang: '' });
  await s.inst.syncGameSettings('x');
  const o = s.options();
  assert.deepEqual([o.fullscreen, o.renderDistance, Number(o.gamma), Number(o.soundCategory_music), o.autoJump], ['true', '16', 1, 0, undefined]);
  // and still a new user's after opening Havi Hub again
  const again = new AppConfig(path.dirname(s.cfg.file));
  assert.equal((await again.load()).inGameBase, 'minecraft');
});

test('who already used Havi Hub keeps the settings they had, whole in the file or not', async () => {
  for (const saved of [{ language: 'es' }, { inGameDefaults: { fov: 80 } }, { inGameDefaults: { ...HAVI, renderDistance: 8 } }]) {
    const s = await setup(saved);
    const want = { ...HAVI, ...(saved.inGameDefaults || {}) };
    assert.deepEqual(s.cfg.get().inGameDefaults, want);
    assert.deepEqual([s.onDisk().inGameBase, s.onDisk().inGameDefaults], ['havi', want]);
    await s.inst.writeDefaultOptions(s.game);
    assert.equal(s.options().fullscreen, 'true');
    assert.equal(Object.keys(s.options()).length, 19, 'a new profile gets every one, as before');
  }
  // a profile from before with nothing noted: what was chosen in the game stays
  const old = await setup({ language: 'es' }, 'renderDistance:8\nfullscreen:false\n');
  await old.inst.syncGameSettings('x');
  assert.deepEqual(old.options(), { renderDistance: '8', fullscreen: 'false' });
  // a file nothing could be got back from is someone's too
  const broken = await setup('\u0000\u0000');
  assert.equal(broken.cfg.get().inGameBase, 'havi');
});
