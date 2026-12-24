// Who may call the API (src/main/app/ipc.js): Havi Hub's own page, in its
// main frame, and nobody else; and only the methods it has.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let handle;
const electron = { app: { isPackaged: false, getVersion: () => '0.0.0', getPath: () => '' }, ipcMain: { handle: (channel, fn) => (handle = fn) }, protocol: {} };
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? electron : load.call(this, req, ...rest);
};
const { registerIpc, fromOwnPage } = require('../src/main/app/ipc');
Module._load = load;

const from = (url, parent = null) => ({ senderFrame: { url, parent } });
const own = from('havihub://app/index.html');

test('only the main frame of the own page is the own page', () => {
  assert.equal(fromOwnPage(own), true);
  assert.equal(fromOwnPage(from('havihub://app/index.html', { url: 'havihub://app/index.html' })), false, 'a frame inside it');
  for (const url of ['https://app/', 'https://example.net/havihub://app/', 'havihub://local/index.html', 'havihub://app.example.net/', 'file:///index.html', 'about:blank', '']) assert.equal(fromOwnPage(from(url)), false, url);
  assert.equal(fromOwnPage({ senderFrame: null }), false, 'a frame that is gone');
});

test('a call from anywhere else does nothing', async () => {
  const calls = [];
  registerIpc({ 'x.y': async (...args) => calls.push(args), value: 3 });
  assert.equal((await handle(from('https://example.net/'), 'x.y', [1])).error.code, 'NOT_ALLOWED');
  assert.equal((await handle(own, 'x.y', { length: 1 })).error.code, 'NOT_ALLOWED');
  for (const name of ['nothing', 'value', 'toString', 'constructor', '__proto__', null, ['x.y']]) assert.equal((await handle(own, name, [])).error.code, 'NO_METHOD', String(name));
  assert.deepEqual(calls, []);
  assert.deepEqual(await handle(own, 'x.y', [1, 2]), { ok: true, value: 1 });
  assert.deepEqual(calls, [[1, 2]]);
});
