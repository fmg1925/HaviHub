// Variables an earlier import hid in each profile go back to the general ones
// (src/main/prism/envrepair.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { planEnvRepair, repairImportedEnv, envOverrides } = require('../src/main/prism/envrepair');
const { IniFile } = require('../src/main/util/ini');

const MR = { GLOBAL_VAR: '1', __GL_THREADED_OPTIMIZATIONS: '0' };

test('a list several profiles carry word for word becomes the general one', () => {
  const r = planEnvRepair({}, [
    { id: 'a', override: true, env: { ...MR } },
    { id: 'b', override: true, env: { __GL_THREADED_OPTIMIZATIONS: '0', GLOBAL_VAR: '1' } }, // another order
    { id: 'c', override: false, env: { ...MR } }, // not in use
    { id: 'd', override: true, env: { MINE: 'x' } }, // a list of its own
  ]);
  assert.deepEqual(r.global, MR);
  assert.deepEqual(r.moved.sort(), Object.keys(MR).sort());
  assert.deepEqual(r.profiles, ['a', 'b']);
});

test('nothing moves when one profile alone has the list, or a general value differs', () => {
  assert.deepEqual(planEnvRepair({}, [{ id: 'a', override: true, env: MR }]).profiles, []);
  const r = planEnvRepair({ GLOBAL_VAR: '2' }, [
    { id: 'a', override: true, env: MR },
    { id: 'b', override: true, env: MR },
  ]);
  assert.deepEqual(r.profiles, []);
  assert.deepEqual(r.global, { GLOBAL_VAR: '2' });
  // the same value already there is fine
  assert.deepEqual(planEnvRepair({ GLOBAL_VAR: '1' }, [{ id: 'a', override: true, env: MR }, { id: 'b', override: true, env: MR }]).moved, ['__GL_THREADED_OPTIMIZATIONS']);
});

test('the repair writes the general list and frees the profiles', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-envrepair-'));
  const main = path.join(dir, 'prismlauncher.cfg');
  fs.writeFileSync(main, `[General]\nConfigVersion=1.3\nEnv=${JSON.stringify(JSON.stringify({ KEEP: '1' }))}\n`);
  const roots = [];
  for (const [id, cfgText] of [
    ['a', `OverrideEnv=true\nEnv=${JSON.stringify(JSON.stringify(MR))}\n`],
    ['b', `OverrideEnv=true\nEnv=${JSON.stringify(JSON.stringify(MR))}\n`],
    ['own', 'OverrideEnv=true\nEnv="{\\"MINE\\":\\"x\\"}"\n'],
  ]) {
    const root = path.join(dir, id);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'instance.cfg'), `[General]\nConfigVersion=1.3\nname=${id}\n${cfgText}`);
    roots.push({ id, name: id, root });
  }
  const ctx = { loadCfg: () => IniFile.load(main), editCfg: (fn) => IniFile.edit(main, fn) };
  const r = await repairImportedEnv(ctx, roots);
  assert.deepEqual(r.profiles, ['a', 'b']);
  assert.deepEqual(JSON.parse((await IniFile.load(main)).get('Env')), { KEEP: '1', ...MR });
  const a = await IniFile.load(path.join(dir, 'a', 'instance.cfg'));
  assert.equal(a.get('OverrideEnv'), 'false');
  assert.equal(a.has('Env'), false);
  assert.equal(a.get('name'), 'a', 'the rest of the profile stays');
  const own = await IniFile.load(path.join(dir, 'own', 'instance.cfg'));
  assert.equal(own.get('OverrideEnv'), 'true');
  assert.deepEqual(await envOverrides(roots), [{ id: 'own', name: 'own', count: 1 }]);
  // a second run finds nothing more
  assert.deepEqual((await repairImportedEnv(ctx, roots)).profiles, []);
});

test('variables that load other programs, or that the sandbox goes by, are not made general', () => {
  for (const name of ['LD_PRELOAD', 'INST_ID', 'PATH']) {
    const env = { [name]: 'x', FOO: '1' };
    assert.deepEqual(planEnvRepair({}, [{ id: 'a', override: true, env }, { id: 'b', override: true, env }]), { global: {}, moved: [], profiles: [] }, name);
  }
});
