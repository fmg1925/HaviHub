// The page's own logic that needs no window: updates in a row, what a modpack
// left to say.
const test = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
let answer = () => null;
globalThis.window = {
  dispatchEvent() {},
  havihub: {
    platform: 'linux',
    on: () => () => {},
    call: async (method, ...args) => {
      calls.push(method);
      try {
        return { ok: true, value: await answer(method, ...args) };
      } catch (e) {
        return { ok: false, error: { message: e.message, code: e.code } };
      }
    },
  },
};
const lib = (name) => import(`../src/renderer/lib/${name}.js`);

test('a round of updates keeps one point of the profile first, and Cancel ends it', async () => {
  const { runUpdates } = await lib('updates');
  const entries = ['a', 'b', 'c'].map((n) => ({ item: { fileName: `${n}.jar`, name: n }, upd: { source: 'modrinth', projectId: n, versionId: '1' } }));
  answer = (method, _id, _kind, file) => {
    if (method === 'history.beforeUpdate') throw new Error('disk full'); // (it doesn't stop the updates)
    if (file === 'b.jar') throw Object.assign(new Error('Cancelado'), { code: 'CANCELLED' });
    return { installed: [{ title: file }] };
  };
  const r = await runUpdates({ instance: { id: 'p' }, kind: 'mods', entries });
  assert.deepEqual(calls, ['history.beforeUpdate', 'content.update', 'content.update']);
  assert.equal(r.installed.length, 1);
  // a world's data packs aren't in the history
  calls.length = 0;
  await runUpdates({ instance: { id: 'p' }, kind: 'datapacks', world: 'W', entries: entries.slice(0, 1) });
  assert.deepEqual(calls, ['content.update']);
});

test('what failed in a modpack is shown even when nothing is blocked', async () => {
  const { packLeftovers } = await lib('packResult');
  assert.deepEqual(packLeftovers({ id: 'x', blocked: [], failed: [{ title: 'a' }] }), { installed: [], skipped: [], blocked: [], failed: [{ title: 'a' }] });
  assert.equal(packLeftovers({ id: 'x', failed: [{ title: 'a' }] }).blocked.length, 0);
  assert.equal(packLeftovers({ id: 'x', blocked: [], failed: [] }), null);
  assert.equal(packLeftovers(null), null);
  const again = packLeftovers({ id: 'x', retry: 'v1', failed: [{ title: 'a', again: true }] });
  assert.deepEqual([again.id, again.retry], ['x', 'v1']);
});

test('what is wrong with a row of environment variables is said while it is typed', async () => {
  const { envProblem } = await lib('envrows');
  const rows = [{ name: 'A', value: '1' }, { name: 'MI RUTA', value: 'x' }, { name: ' A ', value: '2' }, { name: '', value: 'x' }, { name: '', value: '' }, { name: 'B=C', value: '' }];
  const said = rows.map((_, i) => envProblem(rows, i));
  assert.equal(said[0], '');
  assert.match(said[1], /espacios/);
  assert.match(said[2], /repetido/i);
  assert.match(said[3], /Falta el nombre/);
  assert.equal(said[4], ''); // a row just added
  assert.match(said[5], /"="/);
});

test('a frame that comes with a time before the last one moves nothing back', async () => {
  const { frameSeconds, sparkFrame } = await lib('frametime');
  assert.equal(frameSeconds(1000, 1008), 0);
  assert.equal(frameSeconds(1016, 1000), 0.016);
  assert.equal(frameSeconds(9000, 1000), 0.1);
  assert.equal(frameSeconds(NaN, 1000), 0);
  // the game has eight sparks, whatever a spark's age says
  assert.deepEqual([-0.2, -1e-9, 0, 0.5, 0.999, 1, 7, NaN].map(sparkFrame), [7, 7, 7, 3, 0, 0, 0, 7]);
});
