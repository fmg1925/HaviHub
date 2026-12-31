// Full screen of a sandboxed game on Windows (src/main/app/fullscreen.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const load = Module._load;
Module._load = (n, ...r) => (n === 'electron' ? { app: { getPath: () => os.tmpdir(), getVersion: () => '0', on() {}, isPackaged: false }, protocol: {}, BrowserWindow: { getAllWindows: () => [] }, Notification: { isSupported: () => false } } : load(n, ...r));
const { useBorderless, onLines, onRunning } = require('../src/main/app/fullscreen');

test('the full screen Windows refuses to a sandboxed game is changed for the one it allows', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-full-'));
  const file = path.join(root, 'minecraft', 'options.txt');
  fs.mkdirSync(path.dirname(file));
  assert.equal(await useBorderless(root, { platform: 'win32' }), false); // (none yet)
  fs.writeFileSync(file, 'version:4440\nfullscreen:true\nexclusiveFullscreen:true\nkey_key.fullscreen:key.keyboard.f11\n');
  assert.equal(await useBorderless(root, { platform: 'linux' }), false);
  assert.equal(await useBorderless(root, { platform: 'win32' }), true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'version:4440\nfullscreen:true\nexclusiveFullscreen:false\nkey_key.fullscreen:key.keyboard.f11\n');
  assert.equal(await useBorderless(root, { platform: 'win32' }), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a game that could not enter it is told once, and not by what someone writes in the chat', () => {
  const win = { platform: 'win32' };
  const line = "[12:00:00] [Render thread/ERROR]: Couldn't enter fullscreen: ChangeDisplaySettingsEx() failed";
  assert.equal(onLines('a', ["[12:00:00] [Render thread/INFO]: [CHAT] <x> Couldn't enter fullscreen: y"], win), false);
  assert.equal(onLines('a', [line], { platform: 'linux' }), false);
  assert.equal(onLines('a', [line], win), true);
  assert.equal(onLines('a', [line], win), false);
  onRunning({ id: 'a', running: false });
  assert.equal(onLines('a', [line], win), true);
});
