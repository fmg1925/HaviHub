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
