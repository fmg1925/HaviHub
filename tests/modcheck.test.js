// The look at the mods before a game, a benchmark or a test starts never ends
// in silence (src/renderer/lib/modCheck.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const nothing = { changed: [], mismatch: [], since: [], suspicious: [], session: [] };
const later = (ms, v) => new Promise((resolve) => setTimeout(() => resolve(v), ms));

// answers: what the person says to each window, in turn
async function run({ check, answers = [] }) {
  const { checkMods } = await import('../src/renderer/lib/modCheck.js');
  const log = [];
  const app = {
    navigate: (r) => log.push(`go ${r.tab}`),
    openDialog: async (name, props) => {
      log.push(name);
      const a = answers.shift();
      return a === 'until it ends' ? props.check : a;
    },
  };
  const ask = async (method, ...args) => {
    if (method === 'security.check') return check();
    log.push(`${method.split('.')[1]} ${args[1].join()}`);
    return true;
  };
  const load = { found: async () => ({ default: 'found' }), pending: async () => ({ default: 'pending' }) };
  const play = await checkMods(app, { id: 'p', name: 'P' }, { ask, load, soon: 30, later: 30 });
  return [play, ...log];
}
const bad = { ...nothing, suspicious: [{ file: 'z.jar', sha1: 'abc' }] };

test('nothing found: it starts without a word', async () => {
  assert.deepEqual(await run({ check: async () => nothing }), [true]);
});

test('a look that takes long is said, and waited for', async () => {
  assert.deepEqual(await run({ check: () => later(200, bad), answers: ['play'] }), [true, 'pending']);
  assert.deepEqual(await run({ check: () => later(200, bad), answers: [null] }), [false, 'pending']);
  // "Esperar", and it ends with something found
  assert.deepEqual(await run({ check: () => later(45, bad), answers: ['wait', null] }), [false, 'pending', 'found']);
  // it ends with the window still open
  assert.deepEqual(await run({ check: () => later(60, bad), answers: ['until it ends', 'play'] }), [true, 'pending', 'found', 'accept abc']);
  // and it asks again while it goes on
  assert.deepEqual(await run({ check: () => later(300, bad), answers: ['wait', 'wait', null] }), [false, 'pending', 'pending', 'pending']);
});

test('a look that fails is said too', async () => {
  const check = async () => {
    throw new Error('EACCES');
  };
  assert.deepEqual(await run({ check, answers: ['play'] }), [true, 'pending']);
  assert.deepEqual(await run({ check, answers: [null] }), [false, 'pending']);
});

test('what it finds: the history, or no game', async () => {
  assert.deepEqual(await run({ check: async () => bad, answers: ['history'] }), [false, 'found', 'go history']);
});

test('every place of the interface that starts a game looks at the mods first', () => {
  const dir = path.join(__dirname, '..', 'src', 'renderer');
  const starts = [];
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    if (!/\.jsx?$/.test(f)) continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const at = text.search(/call\('(instances\.launch|bench\.start|lab\.start)'/);
    if (at < 0) continue;
    const check = text.lastIndexOf('await checkMods(', at);
    starts.push(path.basename(f));
    assert.ok(check > 0 && at - check < 3000, f);
  }
  assert.deepEqual(starts.sort(), ['BenchTab.jsx', 'LabPanel.jsx', 'store.jsx']);
});
