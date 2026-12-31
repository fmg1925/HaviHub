// /play and /stop (src/cli/play.js): the window's warnings, in its order, and
// nothing accepted without an answer
const test = require('node:test');
const assert = require('node:assert/strict');
const { play, stop, watchAsks, waitEnd } = require('../src/cli/play');
const { runCommand } = require('../src/cli/commands');
const { fakeSession, fakeUi } = require('./helpers/cli');

const inst = { id: 'pvp', name: 'PvP\x1b[2J', mcVersion: '1.21.8', lastLaunch: 5 };
const info = (more = {}) => ({ version: '1', language: 'es', account: 'Alex', sandbox: { on: true, off: [] }, preparing: [], ...more });
const clean = { changed: [], since: [], suspicious: [] };
const bad = { changed: [{ file: 'a.jar', name: 'A\x1b[2J', sha1: '1' }], since: [], suspicious: [{ file: 'b.jar', name: 'B', sha1: '2', signs: ['webhook'] }] };
const run = (running, more = {}) => ({ id: 'pvp', running, ...more });
const tick = () => new Promise((r) => setImmediate(r));

function setup(answers = {}, { ask, signal } = {}) {
  let session;
  const say =
    (...events) =>
    () => (setImmediate(() => events.forEach((e) => session.emit('instance:running', e))), { pid: 1 });
  session = fakeSession({
    'terminal.info': info(),
    'instances.list': { instances: [inst] },
    'instances.running': [],
    'sandbox.checkMods': [],
    'sandbox.setPerm': true,
    'sandbox.ackMods': true,
    'security.check': clean,
    'security.accept': true,
    'firewall.answer': true,
    'instances.stop': true,
    'instances.launch': say(run(true, { preparing: true }), run(true, { preparing: false }), run(false, { code: 0 })),
    ...answers,
  });
  session.step = (step, id = 'pvp') => session.emit('instance:step', { id, step });
  const ui = fakeUi(ask);
  const ctx = { session, ui, memory: { profile: 'pvp', history: [], save() {} }, flags: {}, signal: signal || new AbortController().signal };
  return { ctx, session, ui, say, names: () => session.asked.map((a) => a[0]) };
}
const later = (s, answers) => Object.assign(s.session.answers, answers);

test('a game from its start to its end, looked at in the order of the window', async () => {
  const s = setup();
  assert.equal(await play(s.ctx, inst, { wait: true }), 0);
  assert.deepEqual(s.names(), ['terminal.info', 'sandbox.checkMods', 'security.check', 'instances.launch']);
  assert.equal(s.session.listening(), 0);
  assert.equal(s.session.held, 0);
  assert.doesNotMatch(s.ui.out() + s.ui.errors(), /\x1b/);
});

test('nobody signed in: said before anything else', async () => {
  const s = setup({ 'terminal.info': info({ account: '' }) });
  assert.equal(await play(s.ctx, inst, { wait: true }), 1);
  assert.deepEqual(s.names(), ['terminal.info']);
  assert.match(s.ui.errors(), /Inicia sesión en la ventana de Havi Hub/);
  for (const code of ['NO_ACCOUNT', 'NEEDS_LOGIN']) {
    const x = setup({ 'instances.launch': Object.assign(new Error('x'), { code }) });
    assert.equal(await play(x.ctx, inst, { wait: true }), 1);
    assert.match(x.ui.errors(), /Inicia sesión en la ventana de Havi Hub/);
  }
});

test('without the sandbox there is nothing blocked to ask about', async () => {
  for (const sandbox of [
    { on: false, off: [] },
    { on: true, off: ['pvp'] },
  ]) {
    const s = setup({ 'terminal.info': info({ sandbox }) });
    assert.equal(await play(s.ctx, inst, { wait: true }), 0);
    assert.ok(!s.names().includes('sandbox.checkMods'));
  }
});

test('a permission is given only after its risks were seen', async () => {
  const wants = { 'sandbox.checkMods': [{ perm: 'mic', mods: [{ name: 'Voice', fileName: 'v.jar' }] }] };
  const cases = [
    [
      ['yes', 'yes'],
      ['sandbox.setPerm', 'pvp', 'mic', true],
    ],
    [
      ['yes', 'no'],
      ['sandbox.ackMods', 'pvp', 'mic', ['v.jar']],
    ],
    [
      ['yes', ''],
      ['sandbox.ackMods', 'pvp', 'mic', ['v.jar']],
    ],
    [['no'], ['sandbox.ackMods', 'pvp', 'mic', ['v.jar']]],
  ];
  for (const [answers, then] of cases) {
    const left = [...answers];
    const s = setup(wants, { ask: () => left.shift() });
    assert.equal(await play(s.ctx, inst, { wait: true }), 0);
    assert.deepEqual(
      s.session.asked.filter((a) => /setPerm|ackMods/.test(a[0])),
      [then],
    );
    assert.ok(s.ui.questions.every((q) => q.def === 'no'));
    if (answers.length > 1) assert.match(s.ui.questions[1].lines.join('\n'), /• Escuchar y grabar/);
  }
  // nobody to ask: it stays blocked, and it is asked again another day
  const s = setup(wants, { ask: () => null });
  assert.equal(await play(s.ctx, inst, { wait: true }), 0);
  assert.ok(!s.names().some((m) => /setPerm|ackMods/.test(m)));
  assert.match(s.ui.errors(), /Voice/);
});

test('mods that changed or look like malware: not played unless the person says so', async () => {
  for (const no of ['no', '']) {
    const s = setup({ 'security.check': bad }, { ask: () => no });
    assert.equal(await play(s.ctx, inst, { wait: true }), 1);
    assert.ok(!s.names().some((m) => /accept|launch/.test(m)));
    const [q] = s.ui.questions;
    assert.equal(q.def, 'no');
    assert.match(q.lines.join('\n'), /a\.jar[\s\S]*b\.jar[\s\S]*webhook/);
    assert.doesNotMatch(q.title + q.lines.join('\n'), /\x1b/);
  }
  const s = setup({ 'security.check': bad }, { ask: () => 'play' });
  assert.equal(await play(s.ctx, inst, { wait: true }), 0);
  assert.deepEqual(
    s.session.asked.slice(-2).map((a) => a.slice(0, 3)),
    [
      ['security.accept', 'pvp', ['1', '2']],
      ['instances.launch', 'pvp'],
    ],
  );
});

test('mods to look at and nobody to ask: code 3, with the list, and no game', async () => {
  const s = setup({ 'security.check': bad }, { ask: () => null });
  assert.equal(await play(s.ctx, inst, { wait: true }), 3);
  assert.ok(!s.names().some((m) => /accept|launch/.test(m)));
  assert.match(s.ui.errors(), /a\.jar/);
});

test('a check that takes too long, or fails, does not hold the game, as in the window', async () => {
  for (const check of [() => new Promise(() => {}), new Error('x')]) {
    const s = setup({ 'security.check': check });
    assert.equal(await play(s.ctx, inst, { wait: true, checkFor: 20 }), 0);
    assert.ok(s.names().includes('instances.launch'));
  }
});

test('a crash: why, in plain words', async () => {
  const s = setup({ 'crash.diagnose': { title: 'A {mod} le falta {dep}', detail: 'Instala {dep}.', vars: { mod: 'X\x1b[2J', dep: 'Y' } } });
  later(s, { 'instances.launch': s.say(run(true, { preparing: false }), run(false, { crashed: true, crash: { file: 'crash-reports/c.txt' } })) });
  assert.equal(await play(s.ctx, inst, { wait: true }), 1);
  assert.deepEqual(s.session.asked.at(-1), ['crash.diagnose', 'pvp', 'crash-reports/c.txt']);
  assert.match(s.ui.errors(), /A X le falta Y\n.*Instala Y\./);
  const u = setup({ 'crash.diagnose': null });
  later(u, { 'instances.launch': u.say(run(false, { crashed: true, crash: { file: 'c.txt' } })) });
  assert.equal(await play(u.ctx, inst, { wait: true }), 1);
  assert.match(u.ui.errors(), /PvP se cerró por un error[\s\S]*c\.txt/);
});

test('it never started: the words of the window', async () => {
  const s = setup();
  later(s, { 'instances.launch': s.say(run(false, { crashed: true, failed: true, why: { kind: 'incompatible', accepted: [21], have: 17 } })) });
  assert.equal(await play(s.ctx, inst, { wait: false }), 1);
  assert.match(s.ui.errors(), /necesita Java 21 y usa Java 17/);
  const e = setup();
  later(e, { 'instances.launch': e.say(run(false, { error: { text: 'El motor no abre' } })) });
  assert.equal(await play(e.ctx, inst, { wait: true }), 1);
  assert.match(e.ui.errors(), /El motor no abre/);
});

test('an end that comes before the answer to launch is not missed, nor said twice', async () => {
  const s = setup();
  later(s, {
    'instances.launch': async () => {
      s.session.emit('instance:running', run(false, { error: { text: 'sin espacio' } }));
      await tick();
      throw Object.assign(new Error('x'), { i18n: { text: 'sin espacio' } });
    },
  });
  assert.equal(await play(s.ctx, inst, { wait: true }), 1);
  assert.equal(s.ui.errors().match(/sin espacio/g).length, 1);
  assert.equal(s.session.listening(), 0);
});

test('each step is told, with what it took, until the game shows its window', async () => {
  const s = setup();
  later(s, { 'instances.launch': s.say(run(true, { preparing: true })) });
  const doing = [];
  const did = [];
  Object.assign(s.ui, { status: (text, o) => doing.push(text && [text, Boolean(o && o.clock)]), did: (l) => did.push(l) });
  s.ctx.tells = true;
  s.ctx.opened = () => (s.ctx.isOpen = true);
  let code = null;
  const p = play(s.ctx, inst, { wait: false }).then((c) => (code = c));
  const go = async (f) => {
    f();
    for (let i = 0; i < 5; i++) await tick();
  };
  await go(() => {});
  await go(() => s.session.step('java', 'other'));
  await go(() => s.session.step('engine'));
  await go(() => s.session.step('java'));
  await go(() => s.session.emit('instance:running', run(true, { preparing: false })));
  await go(() => s.session.step('java')); // (late: it never goes back)
  assert.equal(code, null);
  assert.ok(s.ctx.isOpen);
  assert.doesNotMatch(s.ui.out(), /está abierto/);
  await go(() => s.session.step('window'));
  await p;
  assert.equal(code, 0);
  assert.deepEqual(
    doing.filter(Boolean).map((x) => x[0]),
    ['Revisando los mods…', 'Preparando el perfil…', 'Iniciando sesión y revisando los archivos del juego…', 'Abriendo Java…', 'Minecraft está cargando…'],
  );
  assert.ok(doing.filter(Boolean).every((x) => x[1]));
  assert.equal(doing.at(-1), null);
  assert.deepEqual(
    did.map((l) => l.replace(/[\d,]+ s$/, 'N s')),
    ['✔ Mods revisados · N s', '✔ Perfil preparado · N s', '✔ Sesión y archivos listos · N s', '✔ Java abierto · N s'],
  );
  assert.match(s.ui.out(), /PvP está abierto · [\d,]+ s$/);
  assert.equal(s.session.listening(), 0);
});

test('a game that never says it shows its window is open all the same, after a while', async () => {
  const s = setup();
  later(s, { 'instances.launch': s.say(run(true, { preparing: false })) });
  s.ctx.tells = true;
  assert.equal(await play(s.ctx, inst, { wait: false, showFor: 20 }), 0);
  assert.match(s.ui.out(), /está abierto/);
});

test('loading still: Ctrl+C leaves it alone, and its end is told once by who waits for it', async () => {
  const c = new AbortController();
  const s = setup({}, { signal: c.signal });
  later(s, { 'instances.launch': s.say(run(true, { preparing: false })) });
  s.ctx.tells = true;
  const p = play(s.ctx, inst, { wait: false });
  for (let i = 0; i < 5; i++) await tick();
  c.abort();
  assert.equal(await p, 0);
  assert.ok(!s.names().includes('instances.stop'));
  assert.match(s.ui.out(), /PvP sigue cargando/);
  const e = setup();
  later(e, { 'instances.launch': e.say(run(true, { preparing: false }), run(false, { crash: { file: 'c' } })) });
  e.ctx.tells = true;
  assert.equal(await play(e.ctx, inst, { wait: false }), 1);
  assert.equal(e.ui.errors(), '');
});

test('without waiting it ends when the game is open; other games are not looked at', async () => {
  const s = setup();
  later(s, { 'instances.launch': s.say({ id: 'other', running: false, code: 0 }, run(true, { preparing: true })) });
  let ended = false;
  const p = play(s.ctx, inst, { wait: false }).then((c) => ((ended = true), c));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(ended, false);
  s.session.emit('instance:running', run(true, { preparing: false }));
  assert.equal(await p, 0);
});

test('Ctrl+C: a game being prepared is stopped; one that is open is left alone', async () => {
  for (const preparing of [true, false]) {
    const c = new AbortController();
    const s = setup({}, { signal: c.signal });
    later(s, { 'instances.launch': s.say(run(true, { preparing })), 'instances.stop': () => (setImmediate(() => s.session.emit('instance:running', run(false))), true) });
    const p = play(s.ctx, inst, { wait: true });
    for (let i = 0; i < 5; i++) await tick();
    c.abort();
    assert.equal(await p, preparing ? 1 : 0);
    assert.equal(s.names().includes('instances.stop'), preparing);
    if (!preparing) assert.match(s.ui.out(), /sigue abierto/);
  }
});

test('Ctrl+C with the game quit and still closing: it is not said to be open', async () => {
  const c = new AbortController();
  const s = setup({}, { signal: c.signal });
  later(s, {
    'instances.launch': async () => (setImmediate(() => (s.session.emit('instance:running', run(true, { preparing: false })), s.session.step('window'))), { pid: 1 }),
    'terminal.info': info({ closing: ['pvp'] }),
  });
  const p = play(s.ctx, inst, { wait: true });
  await new Promise((r) => setTimeout(r, 50));
  c.abort();
  assert.equal(await p, 0);
  assert.match(s.ui.out(), /PvP está abierto/);
  assert.doesNotMatch(s.ui.out(), /sigue abierto/);
});

test('open already: said, and nothing else', async () => {
  const s = setup({ 'instances.launch': { already: true } });
  assert.equal(await play(s.ctx, inst, { wait: true }), 0);
  assert.match(s.ui.out(), /PvP ya está abierto/);
});

test("the last game is still closing: said, waited for, and its end is not the new one's", async () => {
  const s = setup();
  later(s, {
    'instances.launch': async () => {
      s.session.step('closing');
      await tick();
      s.session.emit('instance:running', run(false, { code: 0 })); // (the old one)
      s.session.emit('instance:running', run(true, { preparing: true }));
      setTimeout(() => s.session.emit('instance:running', run(true, { preparing: false })), 20);
      return { pid: 2 };
    },
  });
  const doing = [];
  s.ui.status = (text) => text && doing.push(text);
  assert.equal(await play(s.ctx, inst, { wait: false }), 0);
  assert.ok(doing.includes('Esperando a que se cierre la partida anterior…'), doing.join('\n'));
  assert.match(s.ui.out(), /PvP está abierto/);
});

test('an engine already open took the start and opened nothing: said, not left in silence', async () => {
  for (const wait of [true, false]) {
    const s = setup();
    s.ctx.tells = !wait;
    later(s, { 'instances.launch': s.say(run(true, { preparing: true }), run(false, { code: 0, forwarded: true })) });
    assert.equal(await play(s.ctx, inst, { wait }), 1);
    assert.match(s.ui.errors(), /PvP no se abrió/);
  }
});

test('the window closes while the game is open: the wait goes on with whoever comes next', async () => {
  const s = setup();
  later(s, { 'instances.launch': s.say(run(true, { preparing: false })) });
  const p = play(s.ctx, inst, { wait: true, settle: 10 });
  for (let i = 0; i < 5; i++) await tick();
  later(s, { 'instances.running': ['pvp'] });
  s.session.emit('role', 'owner');
  await new Promise((r) => setTimeout(r, 30));
  s.session.emit('instance:running', run(false, { code: 0 }));
  assert.equal(await p, 0);
  // it ended in between: nobody will say so
  const e = setup();
  assert.equal(await waitEnd(e.ctx, inst, { settle: 10 }), 0);
});

test('waiting through a window that has just opened: it takes a moment to see the game', async () => {
  let asked = 0;
  const s = setup({ 'instances.running': () => (++asked < 3 ? [] : ['pvp']) });
  const p = waitEnd(s.ctx, inst, { settle: 2000, every: 5 });
  let code = null;
  p.then((c) => (code = c));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(code, null);
  s.session.emit('instance:running', run(false, { code: 0 }));
  assert.equal(await p, 0);
});

test('a site the game asks for: the answer of the person, and none in their name', async () => {
  const q = { req: 'r1', profile: 'pvp', name: 'PvP', host: 'x.com\x1b[2J', port: 8080 };
  for (const [said, sent] of [
    ['once', 'once'],
    ['always', 'always'],
    ['deny', 'deny'],
    ['', 'deny'],
    [null, undefined],
  ]) {
    const s = setup({}, { ask: () => said });
    const off = watchAsks(s.ctx);
    s.session.emit('sandbox:netAsk', q);
    s.session.emit('sandbox:netAsk', q); // (said twice, asked once)
    await tick();
    assert.equal(s.ui.questions.length, 1);
    assert.match(s.ui.questions[0].lines[0], /^x\.com:8080$/);
    assert.deepEqual(s.session.asked, sent ? [['firewall.answer', 'r1', sent]] : []);
    off();
  }
});

test('a site already answered in the window: the question goes away', async () => {
  let asked;
  const s = setup({}, { ask: (q) => ((asked = q), new Promise((r) => q.signal.addEventListener('abort', () => r('')))) });
  const off = watchAsks(s.ctx);
  s.session.emit('sandbox:netAsk', { req: 'r1', name: 'PvP', host: 'x.com', port: 443 });
  await tick();
  assert.equal(asked.lines[0], 'x.com');
  s.session.emit('sandbox:netAsk', { req: 'r1', done: true });
  await tick();
  assert.deepEqual(s.session.asked, []);
  off();
});

test('stop: asks first, and not for one that is still being prepared', async () => {
  const s = setup({ 'instances.running': ['pvp'] }, { ask: () => 'yes' });
  assert.equal(await stop(s.ctx, inst), 0);
  assert.equal(s.ui.questions.length, 1);
  assert.ok(s.names().includes('instances.stop'));
  for (const [said, code] of [
    ['no', 1],
    ['', 1],
    [null, 3],
  ]) {
    const x = setup({ 'instances.running': ['pvp'] }, { ask: () => said });
    assert.equal(await stop(x.ctx, inst), code);
    assert.ok(!x.names().includes('instances.stop'));
  }
  const soon = setup({ 'instances.running': ['pvp'], 'terminal.info': info({ preparing: ['pvp'] }) });
  assert.equal(await stop(soon.ctx, inst), 0);
  assert.equal(soon.ui.questions.length, 0);
  const closed = setup();
  assert.equal(await stop(closed.ctx, inst), 1);
  assert.match(closed.ui.errors(), /no está abierto/);
});

test('as commands: with --no-wait, and never on a name that is only like it', async () => {
  const s = setup();
  later(s, { 'instances.launch': s.say(run(true, { preparing: false })) });
  s.ctx.flags = { noWait: true };
  assert.equal(await runCommand(s.ctx, 'play', 'pvp'), 0);
  const x = setup();
  assert.equal(await runCommand(x.ctx, 'play', 'pv'), 1);
  assert.equal(await runCommand(x.ctx, 'stop', 'pv'), 1);
  assert.ok(!x.names().some((m) => /launch|stop/.test(m)));
});
