// Moving a profile to another Minecraft (src/main/platforms/unified.js
// planVersionChange / applyVersionChange) and its history keeping the game
// version, so going back undoes the move (src/main/history.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Platforms } = require('../src/main/platforms/unified');
const { modrinth } = require('../src/main/platforms/modrinth');
const { History } = require('../src/main/history');

const item = (fileName, name, meta, enabled = true) => ({ fileName: enabled ? fileName : `${fileName}.disabled`, baseName: fileName, name, version: '1.0', enabled, isDir: false, path: `/nowhere/${fileName}`, meta });

function platforms({ items, best }) {
  const calls = { setVersion: [], updates: [], disabled: [], snapshot: 0 };
  const p = new Platforms({
    instances: { get: async () => ({ id: 'p', mcVersion: '1.20.1', loader: { id: 'fabric' } }) },
    content: {
      list: async () => ({ items }),
      setEnabled: async (id, kind, fileName, on) => calls.disabled.push([fileName, on]),
    },
    tasks: { run: async (title, o, fn) => fn({ progress() {} }) },
    appConfig: { get: () => ({}) },
    emit: () => {},
  });
  p.bestVersion = async (source, projectId, target) => {
    assert.equal(target.mcVersion, '1.21.1');
    assert.equal(target.loader.id, 'fabric');
    return best[projectId] || null;
  };
  p.applyUpdate = async (id, kind, fileName, upd) => {
    calls.updates.push([fileName, upd.versionId]);
    return { installed: [{ title: fileName, fileName }], skipped: [], blocked: [], failed: [] };
  };
  return { p, calls };
}

test('version change plan: what moves, what has no version yet and what no service knows', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => ({});
  try {
    const items = [
      item('sodium-0.5.jar', 'Sodium', { provider: 'modrinth', projectId: 'AANobbMI', fileId: 'old1' }),
      item('lithium.jar', 'Lithium', { provider: 'modrinth', projectId: 'gvQqBUqZ', fileId: 'same1' }),
      item('oldmod.jar', 'Old Mod', { provider: 'modrinth', projectId: 'OLD', fileId: 'o1' }),
      item('offmod.jar', 'Off Mod', { provider: 'modrinth', projectId: 'OFF', fileId: 'f1' }, false),
      item('handmade.jar', 'Handmade', null),
    ];
    const { p } = platforms({ items, best: { AANobbMI: { id: 'new1', versionNumber: '0.6' }, gvQqBUqZ: { id: 'same1', versionNumber: '1' } } });
    const plan = await p.planVersionChange('p', { mcVersion: '1.21.1' });
    assert.deepEqual(
      plan.updates.map((u) => [u.name, u.to, u.upd.versionId]),
      [['Sodium', '0.6', 'new1']],
    );
    assert.equal(plan.same, 1);
    assert.deepEqual(
      plan.missing.map((m) => [m.name, m.enabled]),
      [
        ['Off Mod', false],
        ['Old Mod', true],
      ],
    );
    assert.deepEqual(
      plan.unknown.map((m) => m.name),
      ['Handmade'],
    );
  } finally {
    modrinth.versionsByHash = before;
  }
});

test('version change plan: to vanilla, nothing to move (the game loads no mods)', async () => {
  const { p } = platforms({ items: [item('a.jar', 'A', { provider: 'modrinth', projectId: 'A', fileId: '1' })], best: {} });
  const plan = await p.planVersionChange('p', { mcVersion: '1.21.1', loader: 'vanilla' });
  assert.deepEqual([plan.updates.length, plan.missing.length, plan.unknown.length, plan.loader], [0, 0, 0, null]);
});

test('version change: a point first, the game moved, each mod to its version, the ones without one off', async () => {
  const { p, calls } = platforms({ items: [], best: {} });
  const plan = {
    updates: [{ fileName: 'sodium.jar', name: 'Sodium', enabled: true, upd: { source: 'modrinth', projectId: 'S', versionId: 'new1' } }],
    missing: [
      { fileName: 'oldmod.jar', name: 'Old Mod', enabled: true },
      { fileName: 'offmod.jar.disabled', name: 'Off Mod', enabled: false },
    ],
    unknown: [],
  };
  const order = [];
  const r = await p.applyVersionChange(
    'p',
    { mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16', plan },
    { snapshot: async () => order.push('snapshot'), setVersion: async (v) => order.push(`version ${v.mcVersion}`) },
  );
  assert.deepEqual(order, ['snapshot', 'version 1.21.1']);
  assert.deepEqual(calls.updates, [['sodium.jar', 'new1']]);
  assert.deepEqual(calls.disabled, [['oldmod.jar', false]], 'only the enabled one without a version is turned off');
  assert.deepEqual(r.disabled, ['Old Mod']);
  assert.equal(r.installed.length, 1);
});

test('version change: a mod whose new version fails to come is turned off, not left for the old game', async () => {
  const { p, calls } = platforms({ items: [], best: {} });
  p.applyUpdate = async () => ({ installed: [], skipped: [], blocked: [], failed: [{ title: 'Sodium', reason: 'offline' }] });
  const plan = { updates: [{ fileName: 'sodium.jar', name: 'Sodium', enabled: true, upd: { source: 'modrinth', projectId: 'S', versionId: 'new1' } }], missing: [], unknown: [] };
  const r = await p.applyVersionChange('p', { mcVersion: '1.21.1', plan }, { setVersion: async () => {} });
  assert.deepEqual(calls.disabled, [['sodium.jar', false]]);
  assert.equal(r.failed.length, 1);
  assert.deepEqual(r.disabled, ['Sodium']);
});

test('history keeps the Minecraft and loader: going back to a point from before a version change moves it back', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vchange-'));
  try {
    const root = path.join(base, 'inst');
    const gameDir = path.join(root, 'minecraft');
    fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });
    const pack = (mc, loader) => ({
      formatVersion: 1,
      components: [
        { uid: 'org.lwjgl3', version: '3.3.1', dependencyOnly: true },
        { uid: 'net.minecraft', version: mc, important: true },
        { uid: 'net.fabricmc.intermediary', version: mc, dependencyOnly: true },
        { uid: 'net.fabricmc.fabric-loader', version: loader },
        { uid: 'custom.agent', version: '1' },
      ],
    });
    fs.writeFileSync(path.join(root, 'mmc-pack.json'), JSON.stringify(pack('1.20.1', '0.15.0')));
    fs.writeFileSync(path.join(gameDir, 'mods', 'a.jar'), 'A-for-1.20');
    const h = new History({ dataDir: () => path.join(base, 'data'), locate: async () => ({ root, gameDir }) });
    const { point } = await h.snapshot('p', { reason: 'version' });
    assert.deepEqual(
      point.game.components.map((c) => `${c.uid}@${c.version}`),
      ['net.minecraft@1.20.1', 'net.fabricmc.fabric-loader@0.15.0'],
    );
    // moved: same mods, other game → a new point is made
    fs.writeFileSync(path.join(root, 'mmc-pack.json'), JSON.stringify(pack('1.21.1', '0.16.0')));
    assert.equal((await h.snapshot('p', { reason: 'launch' })).created, true);
    fs.writeFileSync(path.join(gameDir, 'mods', 'a.jar'), 'A-for-1.21');
    await h.restore('p', point.id);
    const after = JSON.parse(fs.readFileSync(path.join(root, 'mmc-pack.json'), 'utf8'));
    const uids = after.components.map((c) => `${c.uid}@${c.version}`);
    assert.ok(uids.includes('net.minecraft@1.20.1') && uids.includes('net.fabricmc.fabric-loader@0.15.0'), uids.join());
    assert.ok(uids.includes('custom.agent@1'), 'other components stay');
    assert.ok(!after.components.some((c) => c.dependencyOnly), 'the ones the engine works out go, it finds them again');
    assert.equal(fs.readFileSync(path.join(gameDir, 'mods', 'a.jar'), 'utf8'), 'A-for-1.20');
    // and the move back can itself be undone: a point with the 1.21.1 game was kept
    const last = (await h.points('p')).filter((x) => x.reason === 'restore').pop();
    assert.ok(last.game.components.some((c) => c.version === '1.21.1'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
