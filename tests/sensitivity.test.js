// The mouse sensitivity of "Ajustes del juego por defecto": the percentage the
// person picks is the one Minecraft shows. The game stores half of it (0.5 is
// "100%") and shows it truncated: (int)(value * 200), in doubles since 1.19
// and in floats before.
const test = require('node:test');
const assert = require('node:assert');
const { sensitivityOption } = require('../src/main/prism/instances');

const shownNew = (text) => Math.trunc(2 * Number(text) * 100);
const shownOld = (text) => Math.trunc(Math.fround(Math.fround(Number(text)) * 200));

test('every percentage from 0 to 200 shows as that percentage in the game', () => {
  for (let pct = 0; pct <= 200; pct++) {
    const text = sensitivityOption(pct);
    assert.equal(shownNew(text), pct, `${pct}% written as ${text} (1.19 and later)`);
    assert.equal(shownOld(text), pct, `${pct}% written as ${text} (before 1.19)`);
  }
});

test('the usual values are written as the game writes them', () => {
  assert.equal(sensitivityOption(100), '0.5');
  assert.equal(sensitivityOption(0), '0.0');
  assert.equal(sensitivityOption(200), '1.0');
});

test("a new profile's options.txt gets the sensitivity picked in Settings", async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { Instances } = require('../src/main/prism/instances');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sens-'));
  // 87 % in the slider: kept as 43.5
  const appConfig = { get: () => ({ inGameDefaults: { enabled: true, gamma: 0.5, fov: 70, mouseSensitivity: 43.5, sound: {}, keys: {} } }) };
  await new Instances(null, appConfig).writeDefaultOptions(dir, { mcVersion: '1.21.1' });
  const line = fs.readFileSync(path.join(dir, 'options.txt'), 'utf8').split(/\r?\n/).find((l) => l.startsWith('mouseSensitivity:'));
  assert.equal(line, 'mouseSensitivity:0.435');
  assert.equal(shownNew(line.split(':')[1]), 87);
});

// A profile that already has its options.txt (made before, or brought by a
// modpack) gets the settings changed in Havi Hub when it starts; what was
// changed in the game and not in Havi Hub stays.
test('a profile that already exists gets the settings changed in Havi Hub when it starts', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { Instances } = require('../src/main/prism/instances');
  const { DEFAULTS } = require('../src/main/appconfig');
  for (const mcVersion of ['1.21.4', '1.16.5', '1.12.2', '1.8.9', 'b1.7.3']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sync-'));
    fs.mkdirSync(path.join(root, 'minecraft'));
    fs.writeFileSync(path.join(root, 'instance.cfg'), '[General]\nname=Test\n');
    const options = path.join(root, 'minecraft', 'options.txt');
    fs.writeFileSync(options, 'version:3955\nmouseSensitivity:0.5\nrenderDistance:8\nfov:0.0\n');
    let d = { ...structuredClone(DEFAULTS.inGameDefaults), mouseSensitivity: 25, lang: 'es_es' };
    const instances = new Instances(null, { get: () => ({ inGameDefaults: d }) });
    instances.get = async () => ({ root, mcVersion });
    const read = () => Object.fromEntries(fs.readFileSync(options, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));

    // 50 % in Settings: the game shows 50 %; the render distance chosen in the game stays
    assert.equal(await instances.syncGameSettings('x'), true);
    let o = read();
    assert.equal(o.mouseSensitivity, '0.25', mcVersion);
    assert.equal(Math.trunc(Number(o.mouseSensitivity) * 200), 50);
    assert.equal(o.renderDistance, '8');
    assert.equal(o.version, '3955');
    // before 1.11 the game names its languages with a capital country
    assert.equal(o.lang, ['1.8.9', 'b1.7.3'].includes(mcVersion) ? 'es_ES' : 'es_es', mcVersion);

    // changed in the game afterwards: kept, as long as Havi Hub's setting is the same
    fs.writeFileSync(options, fs.readFileSync(options, 'utf8').replace('mouseSensitivity:0.25', 'mouseSensitivity:0.6'));
    assert.equal(await instances.syncGameSettings('x'), false);
    assert.equal(read().mouseSensitivity, '0.6');

    // changed again in Havi Hub: written again
    d = { ...d, mouseSensitivity: 30 };
    assert.equal(await instances.syncGameSettings('x'), true);
    assert.equal(read().mouseSensitivity, '0.3');

    // with the settings turned off nothing is touched
    d = { ...d, enabled: false, mouseSensitivity: 80 };
    assert.equal(await instances.syncGameSettings('x'), false);
    assert.equal(read().mouseSensitivity, '0.3');
  }
});
