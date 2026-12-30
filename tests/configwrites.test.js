// Many settings changed in a row (a slider, Ctrl + wheel): none fails to be
// written, and the file ends up with the last one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppConfig } = require('../src/main/appconfig');

test('changes that come faster than the disk are all kept, and the last one wins', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cfg-'));
  try {
    const cfg = new AppConfig(dir);
    await cfg.load();
    for (let round = 0; round < 10; round++) {
      const all = [];
      for (let v = 100; v >= 0; v--) {
        all.push(cfg.update({ inGameDefaults: { sound: { master: v } } }));
        if (v % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      all.push(cfg.replaceKey('palette', { round }));
      await Promise.all(all);
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
      assert.equal(saved.inGameDefaults.sound.master, 0);
      assert.deepEqual(saved.palette, { round });
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'config.json.bak'], 'no temporary file left');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a write that fails is told to who asked, and the next one still works', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cfg-'));
  try {
    const cfg = new AppConfig(dir);
    await cfg.load();
    const good = cfg.file;
    fs.writeFileSync(path.join(dir, 'a-file'), '');
    cfg.file = path.join(dir, 'a-file', 'config.json');
    await assert.rejects(cfg.update({ uiScale: 110 }));
    cfg.file = good;
    await cfg.update({ uiScale: 120 });
    assert.equal(JSON.parse(fs.readFileSync(good, 'utf8')).uiScale, 120);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a list or a group of settings that is something else in the file goes back to its default', async (t) => {
  const { DEFAULTS } = require('../src/main/appconfig');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cfg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ layout: 'modrinth', inGameBase: 'havi', extraGroups: 5, envRepairDone: {}, sandbox: { folders: 'x', off: ['Pack'] }, sync: null, groupImages: [], favoriteProjects: [{ key: 'a' }], sharedInstances: { prismDir: '/p' } }));
  const cfg = new AppConfig(dir);
  const c = await cfg.load();
  assert.deepEqual([c.extraGroups, c.envRepairDone, c.sandbox.folders, c.sync, c.groupImages], [[], [], [], { groups: [] }, {}]);
  // the rest stays
  assert.deepEqual([c.layout, c.sandbox.off, c.favoriteProjects, c.sharedInstances], ['modrinth', ['Pack'], [{ key: 'a' }], { enabled: false, prismDir: '/p' }]);
  c.extraGroups.push('x');
  assert.deepEqual(DEFAULTS.extraGroups, []);
});
