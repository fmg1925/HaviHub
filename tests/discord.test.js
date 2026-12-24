// Discord Rich Presence: the IPC client against a fake Discord that speaks
// the same protocol on a Unix socket (handshake, READY, SET_ACTIVITY, PING).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { DiscordIpc, socketPaths, encode, fitText, OP } = require('../src/main/discord');

function fakeDiscord(file) {
  const got = [];
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        if (buf.length < 8 + len) return;
        const msg = JSON.parse(buf.subarray(8, 8 + len).toString());
        buf = buf.subarray(8 + len);
        got.push({ op, msg });
        if (op === OP.HANDSHAKE) {
          sock.write(encode(OP.PING, { n: 1 }));
          sock.write(encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } }));
        } else if (op === OP.FRAME) sock.write(encode(OP.FRAME, { cmd: msg.cmd, nonce: msg.nonce, data: msg.args.activity || null, evt: null }));
      }
    });
  });
  return new Promise((resolve) => server.listen(file, () => resolve({ server, got })));
}

test('socket paths: Windows pipes, and Linux with the Flatpak and Snap builds of Discord', () => {
  assert.equal(socketPaths('win32')[0], '\\\\?\\pipe\\discord-ipc-0');
  const lin = socketPaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' });
  assert.ok(lin.includes('/run/user/1000/discord-ipc-0'));
  assert.ok(lin.includes('/run/user/1000/app/com.discordapp.Discord/discord-ipc-0'));
  assert.ok(lin.includes('/run/user/1000/snap.discord/discord-ipc-0'));
});

test('texts fit what Discord accepts', () => {
  assert.equal(fitText('a'), 'a ');
  assert.equal(fitText('', 'Minecraft'), 'Minecraft');
  assert.equal(fitText('x'.repeat(300)).length, 128);
  assert.equal(fitText('a\nb'), 'a b');
});

test('handshake, activity, answer to a ping; nothing found when Discord is closed', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-discord-'));
  const file = path.join(dir, 'discord-ipc-0');
  const closed = new DiscordIpc('123', { paths: [path.join(dir, 'nothing-here')] });
  assert.equal(await closed.connect(), false);

  const { server, got } = await fakeDiscord(file);
  const c = new DiscordIpc('123', { paths: [path.join(dir, 'missing'), file] });
  assert.equal(await c.connect(), true);
  const res = await c.setActivity({ details: 'Jugando Survival', state: 'Minecraft 1.21.1 · Fabric', timestamps: { start: 1 } });
  assert.equal(res.details, 'Jugando Survival');
  await c.setActivity(null);
  c.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(got[0], { op: OP.HANDSHAKE, msg: { v: 1, client_id: '123' } });
  assert.ok(got.some((g) => g.op === OP.PONG), 'answers the ping');
  const frames = got.filter((g) => g.op === OP.FRAME);
  assert.equal(frames[0].msg.cmd, 'SET_ACTIVITY');
  assert.equal(frames[0].msg.args.pid, process.pid);
  assert.equal(frames[1].msg.args.activity, undefined);
  server.close();
});

test('a game closed while Discord was still answering: the next game is told all the same', { skip: process.platform === 'win32', timeout: 20000 }, async () => {
  const Module = require('node:module');
  // Electron, as far as discord-presence.js and what it loads need it
  const stub = new Proxy(function () {}, { get: (t, k) => (k === 'getPath' ? () => os.tmpdir() : k === 'getVersion' ? () => '0.0.0' : k === 'then' ? undefined : stub), apply: () => stub, construct: () => stub });
  const load = Module._load;
  Module._load = function (req, ...rest) {
    return req === 'electron' ? stub : load.call(this, req, ...rest);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'disc-'));
  const before = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = dir;
  const told = [];
  let shaken = 0;
  let answer = () => {};
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        const msg = JSON.parse(buf.subarray(8, 8 + len).toString());
        buf = buf.subarray(8 + len);
        const ready = () => sock.write(encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: {} }));
        if (op === OP.HANDSHAKE) {
          // (only the first one waits to be told)
          if (shaken++) ready();
          else answer = ready;
        } else if (op === OP.FRAME) {
          if (msg.cmd === 'SET_ACTIVITY' && msg.args.activity) told.push(msg.args.activity.details);
          sock.write(encode(OP.FRAME, { cmd: msg.cmd, nonce: msg.nonce, data: {} }));
        }
      }
    });
  });
  await new Promise((r) => server.listen(path.join(dir, 'discord-ipc-0'), r));
  const until = async (ok) => {
    for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(ok());
  };
  const state = require('../src/main/app/state');
  const { config, services } = state;
  state.config = { get: () => ({ language: 'es', discord: { enabled: true, joinable: true, showProfile: true, appId: '123' } }) };
  state.services = { instances: { get: async (id) => ({ name: id, mcVersion: '1.21.1', loader: { id: 'fabric' } }) } };
  const presence = require('../src/main/app/discord-presence');
  try {
    presence.onRunning({ id: 'a', running: true });
    await until(() => shaken === 1);
    presence.onRunning({ id: 'a', running: false });
    answer();
    await new Promise((r) => setTimeout(r, 200));
    presence.onRunning({ id: 'b', running: true });
    await until(() => told.length > 0);
    assert.deepEqual(told, ['Jugando b']);
  } finally {
    presence.shutdown();
    server.close();
    Object.assign(state, { config, services });
    if (before === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = before;
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
