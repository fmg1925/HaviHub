// The game's questions about sites (src/main/app/firewall.js): a request from
// the sandbox's proxy, checked; the answer next to it; "always" in the
// profile's list, which the proxy reads
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'firewall-'));
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === 'getPath' ? () => userData : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : k === 'isSupported' ? () => false : stub),
  apply: () => stub,
  construct: () => stub,
});
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
const state = require('../src/main/app/state');
const fw = require('../src/main/app/firewall');
const { deepMerge } = require('../src/main/appconfig');

test.after(() => {
  Module._load = load;
  fw.stop();
  fs.rmSync(userData, { recursive: true, force: true });
});

test('a request is checked, answered, and "always" goes to the profile\'s list', async () => {
  let data = { sandbox: {} };
  state.config = { get: () => data, update: async (p) => (data = deepMerge(data, p)), snapshot: () => data };
  state.services = { instances: { get: async (id) => (id === 'p' ? { id, name: 'Pack' } : Promise.reject(new Error('none'))) } };
  const heard = [];
  // what the page would be told
  state.win = { isDestroyed: () => false, isFocused: () => true, webContents: { send: (e, ch, p) => ch === 'sandbox:netAsk' && !p.done && heard.push(p) } };
  try {
    await fw.start();
    const ask = path.join(userData, 'sandbox', 'net', 'ask');
    const put = (name, obj) => fs.writeFileSync(path.join(ask, name), typeof obj === 'string' ? obj : JSON.stringify(obj));
    // not valid: another profile, a bad host, a bad port, not JSON, a bad name
    put('aaaaaaaaaaaaaaa1.req', { profile: 'nope', host: 'x.example', port: 443 });
    put('aaaaaaaaaaaaaaa2.req', { profile: 'p', host: 'bad host!', port: 443 });
    put('aaaaaaaaaaaaaaa3.req', { profile: 'p', host: 'x.example', port: 0 });
    put('aaaaaaaaaaaaaaa4.req', '{');
    put('../evil.req', { profile: 'p', host: 'x.example', port: 443 });
    put('bbbbbbbbbbbbbbbb.req', { profile: 'p', host: 'Packs.Example.ORG.', port: 443 });
    for (let i = 0; i < 40 && !heard.length; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(heard.length, 1);
    assert.deepEqual([heard[0].req, heard[0].host, heard[0].name], ['bbbbbbbbbbbbbbbb', 'packs.example.org', 'Pack']);
    assert.equal(await fw.answer('bbbbbbbbbbbbbbbb', 'always'), true);
    assert.equal(fs.readFileSync(path.join(ask, 'bbbbbbbbbbbbbbbb.ans'), 'utf8'), 'always');
    assert.equal(fs.readFileSync(path.join(userData, 'sandbox', 'net', 'allow', 'p.txt'), 'utf8'), 'packs.example.org\n');
    assert.deepEqual(fw.report('p').allowed, ['packs.example.org']);
    assert.equal(fw.report('p').seen[0].decision, 'always');
    // an answer to nothing, or a made-up name, writes nothing
    assert.equal(await fw.answer('../../x', 'once'), false);
    assert.equal(await fw.answer('cccccccccccccccc', 'once'), false);
    assert.ok(!fs.existsSync(path.join(ask, 'cccccccccccccccc.ans')));
    // taken out of the list: the file goes
    await fw.setAllowed('p', 'packs.example.org', false);
    assert.ok(!fs.existsSync(path.join(userData, 'sandbox', 'net', 'allow', 'p.txt')));
    assert.equal(fw.plainHost('a..b'), '');
  } finally {
    state.win = null;
  }
});

test('after a few sites not allowed in one game, the rest are blocked without asking', async () => {
  let data = { sandbox: {} };
  state.config = { get: () => data, update: async (p) => (data = deepMerge(data, p)), snapshot: () => data };
  state.services = { instances: { get: async (id) => ({ id, name: 'Pack' }) } };
  const heard = [];
  let said = 0;
  state.win = { isDestroyed: () => false, isFocused: () => true, webContents: { send: (e, ch, p) => (ch === 'sandbox:netAsk' && !p.done ? heard.push(p.host) : ch === 'sandbox:netQuiet' && said++) } };
  const ask = path.join(userData, 'sandbox', 'net', 'ask');
  fs.mkdirSync(ask, { recursive: true });
  let n = 0;
  const put = async (host, answer) => {
    const req = `d${String(++n).padStart(15, '0')}`;
    fs.writeFileSync(path.join(ask, `${req}.req`), JSON.stringify({ profile: 'p', host, port: 443 }));
    await fw._onRequest(`${req}.req`);
    if (answer) await fw.answer(req, answer);
    return path.join(ask, `${req}.ans`);
  };
  try {
    // (one allowed doesn't count)
    await put('skins.example', 'once');
    for (const h of ['a1.example', 'a2.example']) await put(h, 'deny');
    const open = await put('a3.example');
    await put('a4.example', 'deny');
    // the one still open is answered, and the next one isn't asked
    for (let i = 0; i < 40 && !fs.existsSync(open); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(fs.readFileSync(open, 'utf8'), 'deny');
    assert.equal(said, 1);
    const quiet = await put('a5.example');
    assert.ok(!heard.includes('a5.example'));
    assert.deepEqual(fw.report('p').seen.find((x) => x.host === 'a5.example').decision, 'deny');
    for (let i = 0; i < 40 && !fs.existsSync(quiet); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(fs.readFileSync(quiet, 'utf8'), 'deny');
    // the next game asks again
    fw.onRunning({ id: 'p', running: false });
    await put('a6.example');
    assert.ok(heard.includes('a6.example'));
  } finally {
    state.win = null;
  }
});
