// "havihub cli": told from everything else the program can be started with,
// and the change to Node mode, which leaves nothing in the environment that
// the engine or the game would inherit (src/main/app/light.js, src/cli/main.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { cliArgs, switchToLight, takeStartEnv } = require('../src/main/app/light');

test('cli is the first word after the options, and what follows is its own', () => {
  assert.deepEqual(cliArgs(['havihub', 'cli']), []);
  // (the AppImage's start script puts --no-sandbox first on some systems)
  assert.deepEqual(cliArgs(['havihub', '--no-sandbox', 'cli', 'play', 'Cave Dread', '--no-wait']), ['play', 'Cave Dread', '--no-wait']);
  assert.deepEqual(cliArgs(['electron', '/repo', 'cli', 'help'], { dev: true }), ['help']);
});

test('nothing else is taken for it', () => {
  assert.equal(cliArgs(['havihub']), null);
  assert.equal(cliArgs(['havihub', '--launch', 'cli']), null); // a profile's shortcut
  assert.equal(cliArgs(['havihub', '/x/cli.mrpack']), null);
  assert.equal(cliArgs(['electron', '/repo'], { dev: true }), null);
  assert.equal(cliArgs(['electron', 'cli'], { dev: true }), null); // (the app's own folder)
});

test('the change to Node mode, undone in the environment on the other side', () => {
  const calls = [];
  switchToLight(['play', 'a b'], { execve: (...a) => calls.push(a), execPath: '/opt/havihub/havihub', script: '/app/dist/cli.js', env: { PATH: '/bin' } });
  const [file, argv, env] = calls[0];
  assert.equal(file, '/opt/havihub/havihub');
  assert.deepEqual(argv, ['/opt/havihub/havihub', '/app/dist/cli.js', 'play', 'a b']);
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(env.NODE_USE_SYSTEM_CA, '1');
  assert.equal(env.NODE_USE_ENV_PROXY, '1');
  assert.deepEqual(takeStartEnv(env), { resume: null });
  assert.deepEqual(env, { PATH: '/bin' });
});

test('what the person had set themselves stays as it was', () => {
  const calls = [];
  switchToLight([], { execve: (...a) => calls.push(a), execPath: '/h', script: '/c.js', env: { NODE_USE_SYSTEM_CA: '0' } });
  const env = calls[0][2];
  assert.equal(env.NODE_USE_SYSTEM_CA, '0');
  takeStartEnv(env);
  assert.deepEqual(env, { NODE_USE_SYSTEM_CA: '0' });
});

test('the keyboard goes back to how it was, also in the middle of a question', () => {
  const raw = [];
  const input = { isRaw: true, setRawMode: (on) => raw.push(on) };
  const order = [];
  switchToLight([], { execve: () => order.push(...raw, 'execve'), execPath: '/h', script: '/c.js', env: {}, resume: { mode: 'again' }, input });
  assert.deepEqual(order, [false, 'execve']);
});

test('what a terminal that gave its place was doing comes with the change', () => {
  const calls = [];
  switchToLight([], { execve: (...a) => calls.push(a), execPath: '/h', script: '/c.js', env: {}, resume: { mode: 'wait', id: 'p' } });
  const env = calls[0][2];
  assert.deepEqual(takeStartEnv(env), { resume: { mode: 'wait', id: 'p' } });
  assert.deepEqual(env, {});
  assert.deepEqual(takeStartEnv({ HAVIHUB_CLI_RESUME: '{broken' }), { resume: null });
});
