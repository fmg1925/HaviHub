// A profile's history (src/main/history.js): points before each game, what
// changed, going back, and a game folder that tries to trick it with links
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { History, diff } = require('../src/main/history');

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'));
  const dataDir = path.join(base, 'data');
  const gameDir = path.join(base, 'inst', 'minecraft');
  fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'config'), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  let running = false;
  const h = new History({ dataDir: () => dataDir, locate: async () => ({ root: path.dirname(gameDir), gameDir }), isRunning: () => running });
  return { base, dataDir, gameDir, h, setRunning: (v) => (running = v) };
}
const w = (f, s) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s);
};

test('a point when something changed, none when nothing did; the changes between points', async () => {
  const { base, gameDir, h } = setup();
  try {
    w(path.join(gameDir, 'mods', 'a.jar'), 'A1');
    w(path.join(gameDir, 'mods', 'b.jar'), 'B1');
    w(path.join(gameDir, 'config', 'a.toml'), 'x=1');
    w(path.join(gameDir, 'options.txt'), 'fov:70');
    w(path.join(gameDir, 'saves', 'World', 'level.dat'), 'world');
    const one = await h.snapshot('p', { reason: 'launch' });
    assert.equal(one.created, true);
    assert.ok(!Object.keys(one.point.files).some((r) => r.startsWith('saves/')), 'worlds are not in the history');
    assert.equal((await h.snapshot('p', { reason: 'launch' })).created, false);
    fs.renameSync(path.join(gameDir, 'mods', 'b.jar'), path.join(gameDir, 'mods', 'b.jar.disabled'));
    w(path.join(gameDir, 'mods', 'a.jar'), 'A2');
    w(path.join(gameDir, 'mods', 'c.jar'), 'C1');
    w(path.join(gameDir, 'config', 'a.toml'), 'x=2');
    await h.snapshot('p', { reason: 'launch' });
    const list = await h.list('p');
    assert.equal(list.length, 2);
    const c = list[0].changes;
    assert.deepEqual([c.added, c.changed, c.disabled, c.settings], [['mods/c.jar'], ['mods/a.jar'], ['mods/b.jar'], 1]);
    assert.deepEqual(list[0].counts.mods, 3);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('going back: the files as they were, the extra ones gone, and a point of before to undo it', async () => {
  const { base, gameDir, h, setRunning } = setup();
  try {
    w(path.join(gameDir, 'mods', 'a.jar'), 'A1');
    w(path.join(gameDir, 'config', 'a.toml'), 'x=1');
    const { point } = await h.snapshot('p', { reason: 'launch' });
    w(path.join(gameDir, 'mods', 'a.jar'), 'A2-broken');
    w(path.join(gameDir, 'mods', 'new.jar'), 'N');
    fs.rmSync(path.join(gameDir, 'config', 'a.toml'));
    const prev = await h.preview('p', point.id);
    assert.deepEqual([prev.removed, prev.changed], [['mods/new.jar'], ['mods/a.jar']]);
    setRunning(true);
    await assert.rejects(h.restore('p', point.id), /Cierra el juego/);
    setRunning(false);
    const r = await h.restore('p', point.id);
    assert.deepEqual(r.missing, []);
    assert.equal(fs.readFileSync(path.join(gameDir, 'mods', 'a.jar'), 'utf8'), 'A1');
    assert.equal(fs.readFileSync(path.join(gameDir, 'config', 'a.toml'), 'utf8'), 'x=1');
    assert.ok(!fs.existsSync(path.join(gameDir, 'mods', 'new.jar')));
    // the restored files can be changed and deleted as any other
    fs.appendFileSync(path.join(gameDir, 'mods', 'a.jar'), '!');
    // what there was before going back is a point too
    const list = await h.list('p');
    assert.equal(list[0].reason, 'restore');
    await h.restore('p', list[0].id);
    assert.equal(fs.readFileSync(path.join(gameDir, 'mods', 'a.jar'), 'utf8'), 'A2-broken');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('links the game leaves are not followed: nothing outside is kept, read or written', { skip: process.platform === 'win32' }, async () => {
  const { base, gameDir, h } = setup();
  try {
    const secret = path.join(base, 'secret.txt');
    fs.writeFileSync(secret, 'private');
    w(path.join(gameDir, 'mods', 'a.jar'), 'A1');
    fs.symlinkSync(secret, path.join(gameDir, 'mods', 'evil.jar'));
    fs.symlinkSync(base, path.join(gameDir, 'config', 'outside'));
    const { point } = await h.snapshot('p', {});
    assert.deepEqual(Object.keys(point.files), ['mods/a.jar']);
    // a link put where a restored file goes: replaced, not written through
    fs.rmSync(path.join(gameDir, 'mods', 'a.jar'));
    fs.symlinkSync(secret, path.join(gameDir, 'mods', 'a.jar'));
    await h.restore('p', point.id);
    assert.equal(fs.readFileSync(secret, 'utf8'), 'private');
    assert.equal(fs.lstatSync(path.join(gameDir, 'mods', 'a.jar')).isSymbolicLink(), false);
    // and the mods folder made a link to elsewhere: nothing written there
    fs.rmSync(path.join(gameDir, 'mods'), { recursive: true });
    const elsewhere = path.join(base, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(gameDir, 'mods'));
    const r = await h.restore('p', point.id);
    assert.deepEqual(fs.readdirSync(elsewhere), []);
    assert.deepEqual(r.missing, ['mods/a.jar']);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('old automatic points go, named ones stay; unused copies are cleaned up', async () => {
  const { base, gameDir, h } = setup();
  try {
    w(path.join(gameDir, 'mods', 'a.jar'), 'v0');
    const named = (await h.snapshot('p', { label: 'mine' })).point;
    for (let i = 1; i <= 45; i++) {
      w(path.join(gameDir, 'mods', 'a.jar'), `v${i}`);
      await h.snapshot('p', { reason: 'launch' });
    }
    const list = await h.list('p');
    assert.equal(list.length, 40);
    assert.ok(list.some((p) => p.id === named.id));
    const before = await h.size();
    const { removed } = await h.gc();
    assert.ok(removed >= 5, `${removed}`);
    assert.ok((await h.size()).files < before.files);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('diff by name: a mod turned off is not a removed one', () => {
  const d = diff({ 'mods/a.jar': ['1', 1] }, { 'mods/a.jar.disabled': ['1', 1] });
  assert.deepEqual([d.removed, d.added, d.disabled], [[], [], ['mods/a.jar']]);
});
