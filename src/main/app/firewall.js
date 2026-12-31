// The game's firewall (Linux, network "Solo servidores y LAN, sin páginas
// web"): the sandbox's proxy (sandbox.js PROXY_PY) asks before it lets the
// game reach a site that isn't Mojang's or Microsoft's, a server's resource
// pack for one. Its questions come as files in <userData>/sandbox/net/ask
// (<name>.req, JSON), the answer goes next to them (<name>.ans: once, always
// or deny), and each profile's sites allowed for good are in
// net/allow/<profile>.txt, from the settings (sandbox.netAllow).
//
// What the game asked for is kept too (sandbox.netSeen, the last 30 per
// profile), so a site refused while nobody was looking can be allowed later.
// The request comes from the game: everything in it is checked, and asking
// is limited: the proxy asks about 5 sites at once at most, and after a few
// the person didn't allow in one game (or many in all) the rest of that game's
// are blocked without asking: a mod can't go on until the person gives in.
// They stay in the list, to be allowed later.
const { app } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const state = require('./state');
const { emit } = require('./events');
const { headsUp } = require('./headsup');

const REQ = /^[0-9a-f]{16}\.req$/;
const SEEN = 30;
const MAX_REFUSED = 3;
const MAX_ASKED = 15;
// a game past that limit is answered slowly: it may ask without end
const QUIET_WAIT = 2000;

const netDir = () => path.join(app.getPath('userData'), 'sandbox', 'net');

function plainHost(h) {
  const s = String(h || '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (!s || s.length > 253 || !s.includes('.') || !/^[a-z0-9.-]+$/.test(s) || s.startsWith('.') || s.includes('..')) return '';
  return s;
}

function validProfile(id) {
  const s = String(id || '');
  return s && s.length < 256 && !/[\\/\0]/.test(s) && s !== '.' && s !== '..' ? s : '';
}

const allowOf = (id) => {
  const a = ((state.config.get().sandbox || {}).netAllow || {})[id];
  return Array.isArray(a) ? a.map(plainHost).filter(Boolean) : [];
};

// every profile's list, as the proxy reads it
async function writeAllowFiles() {
  const dir = path.join(netDir(), 'allow');
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const all = (state.config.get().sandbox || {}).netAllow || {};
  const want = new Set();
  for (const [id, list] of Object.entries(all)) {
    if (!validProfile(id) || !Array.isArray(list) || !list.length) continue;
    want.add(`${id}.txt`);
    const text = `${allowOf(id).join('\n')}\n`;
    const file = path.join(dir, `${id}.txt`);
    if ((await fsp.readFile(file, 'utf8').catch(() => null)) === text) continue;
    await fsp.writeFile(`${file}.tmp`, text, { mode: 0o600 });
    await fsp.rename(`${file}.tmp`, file);
  }
  for (const f of await fsp.readdir(dir).catch(() => [])) if (f.endsWith('.txt') && !want.has(f)) await fsp.rm(path.join(dir, f), { force: true }).catch(() => {});
}

async function setAllowed(id, host, on) {
  id = validProfile(id);
  const h = plainHost(host);
  if (!id || !h) return false;
  const now = allowOf(id).filter((x) => x !== h);
  await state.config.update({ sandbox: { netAllow: { [id]: on ? [...now, h].slice(-200) : now } } });
  await writeAllowFiles();
  emit('config:changed');
  return true;
}

async function remember(id, entry) {
  const sb = state.config.get().sandbox || {};
  const all = sb.netSeen && typeof sb.netSeen === 'object' ? sb.netSeen : {};
  const list = (Array.isArray(all[id]) ? all[id] : []).filter((x) => x && x.host !== entry.host);
  await state.config.update({ sandbox: { netSeen: { [id]: [...list, entry].slice(-SEEN) } } });
}

// The person's answer to a question: once, always (the profile's list) or deny
async function answer(name, decision) {
  const req = String(name || '');
  if (!/^[0-9a-f]{16}$/.test(req)) return false;
  const d = ['once', 'always', 'deny'].includes(decision) ? decision : 'deny';
  const q = pending.get(req);
  pending.delete(req);
  if (q && d === 'deny') refused(q.profile);
  if (q && d === 'always') await setAllowed(q.profile, q.host, true);
  if (q) await remember(q.profile, { host: q.host, port: q.port, at: q.at, decision: d }).catch(() => {});
  const file = path.join(netDir(), 'ask', `${req}.ans`);
  // the proxy may have given up already (no .req any more): nothing to answer
  if (!(await fsp.stat(path.join(netDir(), 'ask', `${req}.req`)).catch(() => null))) return false;
  await fsp.writeFile(`${file}.tmp`, d, { mode: 0o600 });
  await fsp.rename(`${file}.tmp`, file);
  emit('sandbox:netAsk', { req, done: true });
  return true;
}

// profile → { asked, refused, quiet } in the game it has open
const games = new Map();
const gameOf = (id) => {
  if (!games.has(id)) games.set(id, { asked: 0, refused: 0, quiet: 0 });
  return games.get(id);
};
const isQuiet = (g) => g.refused >= MAX_REFUSED || g.asked >= MAX_ASKED;

// one more site the person didn't allow; at the limit, the questions still
// open are answered too, and it is said once
function refused(id) {
  const g = gameOf(id);
  g.refused++;
  if (g.refused !== MAX_REFUSED) return;
  emit('sandbox:netQuiet', { profile: id });
  for (const [req, q] of [...pending]) if (q.profile === id) answer(req, 'deny').catch(() => {});
}

// (events.js: the next game of the profile asks again)
function onRunning(payload) {
  if (payload && payload.running === false) games.delete(payload.id);
}

const pending = new Map(); // req → { profile, host, port, at }
const seen = new Set();

async function onRequest(name) {
  if (!REQ.test(name) || seen.has(name)) return;
  seen.add(name);
  if (seen.size > 5000) seen.clear();
  const file = path.join(netDir(), 'ask', name);
  let q = null;
  try {
    const st = await fsp.lstat(file);
    if (!st.isFile() || st.size > 4096) return;
    q = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return;
  }
  const profile = validProfile(q && q.profile);
  const host = plainHost(q && q.host);
  const port = Number(q && q.port);
  if (!profile || !host || !Number.isInteger(port) || port < 1 || port > 65535) return;
  const req = name.slice(0, 16);
  const inst = state.services && state.services.instances ? await state.services.instances.get(profile).catch(() => null) : null;
  if (!inst) return;
  const game = gameOf(profile);
  if (isQuiet(game)) {
    if (game.quiet++ < SEEN) await remember(profile, { host, port, at: Date.now(), decision: 'deny' }).catch(() => {});
    setTimeout(() => answer(req, 'deny').catch(() => {}), QUIET_WAIT).unref();
    return;
  }
  if (++game.asked === MAX_ASKED) emit('sandbox:netQuiet', { profile });
  const entry = { profile, host, port, at: Date.now() };
  pending.set(req, entry);
  await remember(profile, { host, port, at: entry.at, decision: 'asked' }).catch(() => {});
  emit('sandbox:netAsk', { req, profile, name: inst.name, host, port, at: entry.at });
  headsUp((say) => ({
    title: say({ es: `${inst.name} quiere conectarse a ${host}`, en: `${inst.name} wants to connect to ${host}`, pt: `${inst.name} quer se conectar a ${host}` }),
    body: say({ es: 'Haz clic para permitirlo o bloquearlo. Si no respondes en un minuto, se bloquea.', en: "Click to allow or block it. If you don't answer within a minute, it's blocked.", pt: 'Clique para permitir ou bloquear. Se você não responder em um minuto, será bloqueado.' }),
  }));
  // the proxy waits a minute: then the question is gone
  setTimeout(() => {
    if (pending.get(req) === entry) {
      pending.delete(req);
      refused(profile);
      remember(profile, { host, port, at: entry.at, decision: 'timeout' }).catch(() => {});
      emit('sandbox:netAsk', { req, done: true });
    }
  }, 62000).unref();
}

let watcher = null;
let timer = null;
async function start() {
  const dir = path.join(netDir(), 'ask');
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  await writeAllowFiles().catch((e) => console.error('firewall allow', e.message));
  // what an earlier run left
  for (const f of await fsp.readdir(dir).catch(() => [])) await fsp.rm(path.join(dir, f), { force: true }).catch(() => {});
  const scan = async () => {
    for (const f of await fsp.readdir(dir).catch(() => [])) if (REQ.test(f)) await onRequest(f).catch(() => {});
  };
  try {
    watcher = fs.watch(dir, { persistent: false }, (ev, f) => {
      if (f && REQ.test(String(f))) onRequest(String(f)).catch(() => {});
    });
  } catch {
    watcher = null;
  }
  // and a look every 2 s, where watching misses things
  timer = setInterval(() => scan().catch(() => {}), 2000);
  timer.unref();
}

function stop() {
  if (watcher) watcher.close();
  if (timer) clearInterval(timer);
  watcher = null;
  timer = null;
}

// For the page: the profile's allowed sites, and what its games asked for
function report(id) {
  id = validProfile(id);
  const sb = state.config.get().sandbox || {};
  const seenList = ((sb.netSeen || {})[id] || []).filter((x) => x && plainHost(x.host));
  return { allowed: allowOf(id), seen: seenList.slice().reverse(), pending: [...pending.entries()].filter(([, q]) => q.profile === id).map(([req, q]) => ({ req, ...q })) };
}

module.exports = { start, stop, answer, onRunning, setAllowed, report, writeAllowFiles, plainHost, _onRequest: onRequest };
