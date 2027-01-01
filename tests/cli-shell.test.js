// The whole interface (src/cli/shell.js), typed into and read as a person
// would, with a session made for the test
const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const { runShell } = require('../src/cli/shell');
const { fakeSession } = require('./helpers/cli');
const { fakeTerminal } = require('./helpers/screen');

const instances = [
  { id: 'pvp', name: 'PvP', mcVersion: '1.21.8', loader: { name: 'Fabric' }, lastPlayed: 9, lastLaunch: 1 },
  { id: 'sky', name: 'Skyblock', mcVersion: '1.20.1', lastPlayed: 1, lastLaunch: 2 },
];
const upd = { source: 'modrinth', projectId: 'p', versionId: 'v', versionNumber: '2' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setup(t, answers = {}, { open, resume = null, columns = 80 } = {}) {
  const session = Object.assign(
    fakeSession({
      'terminal.info': { version: '1.7.0', language: 'es', account: 'Alex', sandbox: { on: false, off: [] }, preparing: [] },
      'instances.list': { instances },
      'instances.running': [],
      'content.list': { items: [{ fileName: 'a.jar', name: 'Sodium', version: '1', enabled: true }] },
      'content.cachedUpdates': null,
      'security.check': { changed: [], since: [], suspicious: [] },
      'tasks.list': [],
      ...answers,
    }),
    { closed: 0, close: async () => session.closed++, notice: () => '' },
  );
  const out = Object.assign(new EventEmitter(), fakeTerminal({ columns }));
  const input = Object.assign(new PassThrough(), { isTTY: true, raw: [], setRawMode: (on) => input.raw.push(on) });
  const signals = new EventEmitter();
  const memory = { profile: 'pvp', at: 5, history: ['/mods'], saved: 0, save: () => memory.saved++ };
  const became = [];
  let yielded;
  const ended = runShell({
    input,
    output: out,
    signals,
    memory,
    resume,
    open: open || (async ({ onYield }) => ((yielded = onYield), session)),
    become: (r) => became.push(r),
  });
  const s = {
    session,
    out,
    input,
    signals,
    memory,
    ended,
    became,
    yield: () => yielded(),
    see: async (re, ms = 1500) => {
      for (let i = 0; i < ms / 5; i++) {
        if (re.test(out.text())) return;
        await sleep(5);
      }
      assert.fail(`never seen: ${re}\n${out.text()}`);
    },
    type: async (x) => {
      input.write(x);
      await sleep(15);
    },
    asked: (m) => session.asked.filter((a) => a[0] === m),
  };
  t.after(() => signals.emit('SIGTERM')); // (a test that fails leaves nothing open)
  return s;
}

test('from the start to /exit, leaving the terminal as it was', async (t) => {
  const s = setup(t);
  await s.see(/Havi Hub 1\.7\.0 · Alex · PvP \(1\.21\.8 Fabric\)/);
  assert.match(s.out.lines().at(-1), /^PvP >$/);
  assert.ok(s.out.modes.has('2004'));
  await s.type('/ex');
  assert.match(s.out.text(), /> \/exit\s+Salir/);
  await s.type('\r');
  assert.equal(await s.ended, 0);
  assert.deepEqual(s.input.raw, [true, false]);
  assert.ok(!s.out.modes.has('2004'));
  assert.ok(s.out.cursor().shown);
  assert.equal(s.session.closed, 1);
  assert.equal(s.signals.listenerCount('SIGTERM'), 0);
  assert.equal(s.out.listenerCount('resize'), 0);
  assert.deepEqual(s.memory.history, ['/mods', '/exit']);
  assert.ok(s.memory.saved);
});

test('profiles by Tab, and the chosen one in the line', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  await s.type('/profile s');
  await s.see(/> Skyblock\s+1\.20\.1/);
  await s.type('\t');
  assert.match(s.out.text(), /PvP > \/profile Skyblock/);
  await s.type('\r');
  await s.see(/Skyblock >$/);
  assert.equal(s.memory.profile, 'sky');
});

test('/profile alone: chosen with the arrows; Esc leaves the one there was', async (t) => {
  const s = setup(t);
  await s.see(/PvP >$/);
  await s.type('/pro\r');
  await s.see(/^ {4}Skyblock\s+1\.20\.1\n {2}> PvP\s+1\.21\.8 Fabric\n/m);
  await s.type('\x1b[A');
  await s.see(/> Skyblock/);
  await s.type('\r');
  await s.see(/Skyblock >$/);
  assert.equal(s.memory.profile, 'sky');
  await s.type('profile\r');
  await s.see(/> Skyblock/);
  await s.type('\x1b');
  await sleep(80);
  await s.see(/Skyblock >$/);
  assert.equal(s.memory.profile, 'sky');
});

test('it opens with the last one played, when that was after choosing another', async (t) => {
  const s = setup(t, { 'instances.list': { instances: [instances[0], { ...instances[1], lastLaunch: 8 }] } });
  await s.see(/Skyblock >$/);
  assert.equal(s.memory.profile, 'sky');
});

test('the window opens while the game loads: it is not opened again', async (t) => {
  const s = setup(t, { 'instances.launch': () => (setImmediate(() => s.session.emit('instance:running', { id: 'pvp', running: true, preparing: false })), {}) });
  await s.see(/PvP >/);
  await s.type('/play\r');
  await s.see(/Minecraft está cargando/);
  s.yield();
  assert.equal(s.became[0].text, '');
  assert.deepEqual(s.became[0].games, [{ id: 'pvp', name: 'PvP' }]);
});

test('the line is there before the core, and what is written meanwhile runs once', async (t) => {
  let go;
  const s = setup(t, {}, { open: () => new Promise((r) => (go = r)) });
  await s.see(/>/);
  await s.type('/mods\r');
  await s.type('/pro');
  assert.deepEqual(s.session.asked, []);
  go(s.session);
  await s.see(/Sodium\s+1/);
  await s.see(/PvP > \/pro/); // (what was half written stays)
  assert.equal(s.asked('content.list').length, 1);
});

test('it can not start: why, and code 1', async (t) => {
  const s = setup(t, {}, { open: async () => Promise.reject(Object.assign(new Error('x'), { code: 'OLD_WINDOW', i18n: { text: 'Hay una ventana abierta' } })) });
  assert.equal(await s.ended, 1);
  assert.match(s.out.text(), /Hay una ventana abierta/);
  assert.deepEqual(s.input.raw, [true, false]);
});

test('something that is not a command', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  await s.type('hola\r');
  await s.see(/Escribe \/ para ver los comandos/);
  await s.type('/nada x\r');
  await s.see(/No existe el comando "nada"/);
});

test('Ctrl+C: stops what is going on and stays; twice with nothing, it leaves', async (t) => {
  let cancel;
  const s = setup(t, {
    'content.checkUpdates': { updates: { 'a.jar': upd }, errors: {} },
    'history.beforeUpdate': {},
    'content.update': () => new Promise((_, no) => (cancel = () => no(Object.assign(new Error('x'), { code: 'CANCELLED' })))),
    'tasks.list': [{ id: 7, status: 'running', kind: 'update', instanceId: 'pvp' }],
    'tasks.cancel': () => cancel(),
  });
  await s.see(/PvP >/);
  await s.type('/updatemods\r');
  await s.see(/Actualizando Sodium/);
  await s.type('\x03');
  await s.see(/Detenido/);
  assert.deepEqual(s.asked('tasks.cancel'), [['tasks.cancel', 7]]);
  await s.type('\x03');
  await s.see(/Ctrl\+C otra vez para salir/);
  await s.type('\x03');
  assert.equal(await s.ended, 0);
});

test('the terminal is closed half way of an update: it is undone before leaving', async (t) => {
  let undone = false;
  let cancel;
  const s = setup(t, {
    'content.checkUpdates': { updates: { 'a.jar': upd }, errors: {} },
    'history.beforeUpdate': {},
    'content.update': () => new Promise((_, no) => (cancel = () => setTimeout(() => ((undone = true), no(Object.assign(new Error('x'), { code: 'CANCELLED' }))), 60))),
    'tasks.list': [{ id: 7, status: 'running', kind: 'update', instanceId: 'pvp' }],
    'tasks.cancel': () => cancel(),
  });
  await s.see(/PvP >/);
  await s.type('/updatemods\r');
  await s.see(/Actualizando Sodium/);
  s.signals.emit('SIGHUP');
  assert.equal(await s.ended, 1);
  assert.equal(undone, true);
  assert.equal(s.session.closed, 1);
});

test('the terminal is gone already: it can not be put back, and the place is left free all the same', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  s.input.setRawMode = () => {
    throw Object.assign(new Error('setRawMode EIO'), { code: 'EIO' });
  };
  s.out.write = () => {
    throw new Error('write EIO');
  };
  s.signals.emit('SIGHUP');
  assert.equal(await s.ended, 1);
  assert.equal(s.session.closed, 1);
});

test('leaving with something to be ended first: said, and waited for', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  let go;
  s.session.close = ({ onWait }) => (onWait('game'), new Promise((r) => (go = r)));
  let code = null;
  s.ended.then((c) => (code = c));
  await s.type('\x04');
  await s.see(/Guardando los puntos de los mundos/);
  assert.equal(code, null);
  assert.equal(s.input.raw.at(-1), false); // (Ctrl+C is the system's again: it ends it at once)
  go();
  assert.equal(await s.ended, 0);
});

test('the window opens while it is leaving: it leaves', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  let go;
  s.session.close = () => new Promise((r) => (go = r));
  await s.type('\x04');
  s.yield();
  go();
  assert.equal(await s.ended, 0);
  assert.deepEqual(s.became, []);
});

test('a question: the safe answer is marked, and what was being written comes back', async (t) => {
  const s = setup(t, { 'security.check': { changed: [{ file: 'a.jar', name: 'A', sha1: '1' }], since: [], suspicious: [] } });
  await s.see(/PvP >/);
  await s.type('/play\r');
  await s.see(/> No jugar/);
  assert.match(s.out.text(), /Revisa los mods de PvP[\s\S]*a\.jar/);
  await s.type('\r');
  await s.see(/PvP >$/);
  assert.equal(s.asked('instances.launch').length, 0);
  // Esc is a no too
  await s.type('/play\r');
  await s.see(/> No jugar/);
  await s.type('\x1b');
  await sleep(80);
  await s.see(/PvP >$/);
  assert.equal(s.asked('instances.launch').length, 0);
});

test('a game: opened, asked for a site, and how it ended, with the line free all the time', async (t) => {
  const s = setup(t, {
    'instances.launch': () => (setImmediate(() => s.session.emit('instance:running', { id: 'pvp', running: true, preparing: false })), {}),
    'firewall.answer': true,
    'crash.diagnose': { title: 'Falta memoria', detail: 'Dale más.' },
  });
  await s.see(/PvP >/);
  await s.type('/play\r');
  await s.see(/Minecraft está cargando… · \d+ s/);
  s.session.emit('tasks:update', [{ id: 1, status: 'running', kind: 'launch', instanceId: 'pvp', detail: 'Descargando · 12 MB' }]);
  await s.see(/cargando… · \d+ s · Descargando · 12 MB/);
  s.session.emit('instance:step', { id: 'pvp', step: 'window' });
  await s.see(/PvP está abierto/);
  await s.type('/mo');
  s.session.emit('sandbox:netAsk', { req: 'r', name: 'PvP', host: 'x.com', port: 443 });
  await s.see(/> Bloquear/);
  assert.match(s.out.text(), /x\.com/);
  await s.type('\x1b[B');
  await s.type('\r');
  assert.deepEqual(s.asked('firewall.answer'), [['firewall.answer', 'r', 'once']]);
  await s.see(/PvP > \/mo/);
  s.session.emit('instance:running', { id: 'other', running: false, crash: { file: 'c' } });
  s.session.emit('instance:running', { id: 'pvp', running: false, crashed: true, crash: { file: 'c' } });
  await s.see(/Falta memoria\nDale más\./);
  assert.equal(s.asked('crash.diagnose').length, 1);
});

test('leaving with a game open: what is lost is said', async (t) => {
  const s = setup(t, { 'instances.running': ['pvp'] });
  await s.see(/PvP >/);
  await s.type('/exit\r');
  await s.ended;
  assert.match(s.out.text(), /PvP sigue abierto/);
});

test('leaving with a game that is closing: it is not said to be open, and one closed for being stuck is told', async (t) => {
  const info = { version: '1.7.0', language: 'es', account: 'Alex', sandbox: { on: false, off: [] }, preparing: [], closing: ['pvp'] };
  const s = setup(t, { 'instances.running': ['pvp'], 'terminal.info': info });
  s.session.close = async ({ onWait }) => {
    onWait('closing');
    s.session.emit('toast', { message: '"{name}" no terminaba de cerrarse, así que lo cerré.', vars: { name: 'PvP' } });
  };
  await s.see(/PvP >/);
  await s.type('/exit\r');
  await s.ended;
  assert.doesNotMatch(s.out.text(), /sigue abierto/);
  // (the terminal is out of raw mode by then: this made-up one doesn't go back to the first column by itself)
  assert.match(s.out.text().replace(/\s+/g, ''), /Esperandoaqueeljuegoterminedecerrarse….*"PvP"noterminabadecerrarse/);
});

test('pasted lines are only written', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  await s.type('\x1b[200~/profile sky\r/exit\r\x1b[201~');
  assert.match(s.out.text(), /PvP > \/profile sky \/exit$/);
  assert.equal(s.memory.profile, 'pvp');
});

test('the window takes the place: the same terminal goes on, with what was written', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  await s.type('/pl');
  await s.yield();
  assert.deepEqual(s.became, [{ mode: 'shell', text: '/pl', greeted: true }]);
  assert.deepEqual(s.input.raw, [true, false]);
  // and on the other side
  const r = setup(t, {}, { resume: s.became[0] });
  await r.see(/PvP > \/pl/);
  await r.see(/La ventana de Havi Hub está abierta/);
  assert.doesNotMatch(r.out.text(), /Havi Hub 1\.7\.0/);
});

test('looking at the console when the window opens: what was being written is kept', async (t) => {
  const s = setup(t, { 'logs.read': { path: __filename, size: 1 } });
  await s.see(/PvP >/);
  await s.type('/logs\r');
  await s.see(/Ctrl\+C para volver/);
  await s.type('/pl');
  await s.yield();
  assert.equal(s.became[0].text, '/pl');
});

test('a command cut by the window is written again, not run', async (t) => {
  const s = setup(t, { 'security.check': { changed: [{ file: 'a.jar', name: 'A', sha1: '1' }], since: [], suspicious: [] } });
  await s.see(/PvP >/);
  await s.type('/play\r');
  await s.see(/> No jugar/);
  await s.yield();
  assert.deepEqual(s.became, [{ mode: 'shell', text: '/play', greeted: true }]);
});

test('no one left to ask: said, and it ends', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  s.session.emit('lost', Object.assign(new Error('Havi Hub está abierto, pero no responde.'), { code: 'NO_ANSWER' }));
  assert.equal(await s.ended, 1);
  assert.match(s.out.text(), /no responde/);
});

test('a terminal made narrower is drawn again', async (t) => {
  const s = setup(t);
  await s.see(/PvP >/);
  await s.type('/');
  s.out.resize(30);
  s.out.emit('resize');
  assert.ok(s.out.lines().every((l) => l.length <= 30));
  assert.match(s.out.text(), /\/profile/);
});
