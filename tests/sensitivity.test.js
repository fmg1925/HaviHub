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
