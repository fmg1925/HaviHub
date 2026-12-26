// Environment variables saved from the page (one profile's and everyone's), up
// to the engine's own files: the real API and profiles, Electron is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-envset-'));
const data = path.join(tmp, 'PrismLauncher');
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === 'getPath' ? () => path.join(tmp, 'userdata') : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : stub),
  apply: () => stub,
  construct: () => stub,
});
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
const state = require('../src/main/app/state');
const instancesApi = require('../src/main/app/api/instances');
const dataApi = require('../src/main/app/api/data');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { parseEnv, serializeEnv } = require('../src/shared/envvars');

test.before(async () => {
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'make-fixtures.mjs'), data]);
  state.config = new AppConfig(path.join(tmp, 'userdata'));
  await state.config.load();
  state.ctx = new PrismContext(data, null);
  state.services = { instances: new Instances(state.ctx, state.config) };
});
test.after(() => {
  Module._load = load;
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// as the engine reads it (QSettings escapes: \" and \\, quoted when it has a comma)
const envOf = (file) => {
  const m = /^Env=(.*)$/m.exec(fs.readFileSync(file, 'utf8'));
  if (!m) return null;
  return JSON.parse((m[1].startsWith('"') ? m[1].slice(1, -1) : m[1]).replace(/\\(["\\])/g, '$1'));
};
const NASTY = 'C:\\Juegos\\x; "dos", a=b';

test("one profile's variables: in its instance.cfg as the engine reads them, and nothing else changes", async () => {
  const id = '26.2 Vanilla';
  const file = path.join(data, 'instances', id, 'instance.cfg');
  const others = () => fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !/^(Env|OverrideEnv)=/.test(l)).sort();
  const before = others();
  assert.notEqual(String((await instancesApi['instances.getSettings'](id)).OverrideEnv), 'true');
  const rows = [{ name: '__NV_PRIME_RENDER_OFFLOAD', value: '1' }, { name: 'MI_RUTA', value: NASTY }];
  await instancesApi['instances.setSettings'](id, { OverrideEnv: true, Env: serializeEnv(rows) });
  assert.match(fs.readFileSync(file, 'utf8'), /^OverrideEnv=true$/m);
  assert.deepEqual(envOf(file), { __NV_PRIME_RENDER_OFFLOAD: '1', MI_RUTA: NASTY });
  assert.deepEqual(others(), before);
  // opened again: the same rows; without one of them, it goes
  assert.deepEqual(parseEnv((await instancesApi['instances.getSettings'](id)).Env), rows);
  await instancesApi['instances.setSettings'](id, { Env: serializeEnv(rows.slice(0, 1)) });
  assert.deepEqual(envOf(file), { __NV_PRIME_RENDER_OFFLOAD: '1' });
});

test("every profile's variables: in the engine's settings, without a name the system would refuse", async () => {
  await dataApi['prism.setSettings']({ Env: JSON.stringify({ MESA_GL_VERSION_OVERRIDE: '4.6', 'MI RUTA': 'x' }) });
  assert.deepEqual(envOf(path.join(data, 'prismlauncher.cfg')), { MESA_GL_VERSION_OVERRIDE: '4.6' });
  assert.deepEqual(parseEnv((await dataApi['prism.getSettings']()).Env), [{ name: 'MESA_GL_VERSION_OVERRIDE', value: '4.6' }]);
});
