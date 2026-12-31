// The commands (src/cli/commands.js) against a session that writes down what
// it is asked for
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { COMMANDS, parse, runCommand, current } = require('../src/cli/commands');
const { openMemory } = require('../src/cli/memory');
const { fakeSession, fakeUi } = require('./helpers/cli');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cmd-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));

const instances = [
  { id: 'pvp', name: 'PvP', mcVersion: '1.21.8', loader: { name: 'Fabric', version: '0.17' }, lastPlayed: 1, lastLaunch: 2 },
  { id: 'van', name: 'Vanilla\x1b[2J', mcVersion: '26.2', loader: null, lastPlayed: 900, lastLaunch: 1 },
  { id: 'bad', name: 'bad', broken: 'mmc-pack.json?' },
];
const mods = [
  { fileName: 'sodium.jar', name: 'Sodium', version: '0.6.1', enabled: true },
  { fileName: 'lithium.jar.disabled', name: 'Lithium', version: '0.14', enabled: false },
  { fileName: 'jei.jar', name: 'JEI', version: '1', enabled: true, locked: true },
];
const upd = (v, source = 'modrinth') => ({ source, projectId: `p${v}`, versionId: `v${v}`, versionNumber: v, type: 'release' });
const two = { 'sodium.jar': upd('0.6.3'), 'lithium.jar.disabled': upd('0.15') };
const none = { installed: [], skipped: [], blocked: [], failed: [] };

function setup(answers = {}, { profile = 'pvp', signal, ask } = {}) {
  const session = fakeSession({
    'instances.list': { instances },
    'instances.running': [],
    'content.list': { items: mods },
    'content.cachedUpdates': null,
    'content.checkUpdates': { updates: two, errors: {} },
    'history.beforeUpdate': {},
    'content.update': (id, kind, f) => ({ ...none, installed: [{ title: f }] }),
    'tasks.list': [],
    ...answers,
  });
  const ui = fakeUi(ask);
  const memory = { profile, history: [], save() {} };
  const ctx = { session, ui, memory, flags: {}, signal: signal || new AbortController().signal };
  return { ctx, session, ui, memory, run: (name, arg = '') => runCommand(ctx, name, arg) };
}
const asked = (s) => s.asked.map((a) => a[0]);

test('what is typed: a command and the rest of the line', () => {
  assert.deepEqual(parse('/play Cave Dread '), { name: 'play', arg: 'Cave Dread' });
  assert.deepEqual(parse('  /MODS'), { name: 'mods', arg: '' });
  assert.deepEqual(parse('play Cave Dread'), { name: 'play', arg: 'Cave Dread' });
  assert.deepEqual(parse('Mods'), { name: 'mods', arg: '' });
  assert.equal(parse('hola'), null);
  assert.equal(parse('/'), null);
  assert.deepEqual(
    COMMANDS.map((c) => c.name),
    ['profile', 'mods', 'updatemods', 'play', 'stop', 'logs', 'help', 'exit'],
  );
});

test('profile: the list with the chosen one marked; a name chooses it', async () => {
  const s = setup();
  assert.equal(await s.run('profile'), 0);
  const out = s.ui.out();
  assert.match(out, /PvP\s+1\.21\.8 Fabric/);
  assert.match(out, /bad.*mmc-pack\.json\?/);
  assert.doesNotMatch(out, /\x1b/);
  assert.equal(await s.run('profile', 'vanilla'), 0);
  assert.equal(s.memory.profile, 'van');
  assert.equal(await s.run('profile', 'nada'), 1);
  assert.equal(await s.run('profile', 'pv'), 1);
  assert.match(s.ui.errors(), /PvP/); // (the one like it, without choosing it)
  assert.equal(s.memory.profile, 'van');
});

test('profile without a name, where one can be chosen: from a list, the last played first', async () => {
  const s = setup();
  let q;
  s.ui.choose = async (x) => ((q = x), 'van');
  assert.equal(await s.run('profile'), 0);
  assert.deepEqual(
    q.options.map((o) => [o.id, o.label, o.hint]),
    [
      ['pvp', 'PvP', '1.21.8 Fabric'],
      ['van', 'Vanilla', '26.2'],
      ['bad', 'bad', 'dañado: mmc-pack.json?'],
    ],
  );
  assert.equal(q.def, 'pvp');
  assert.equal(s.memory.profile, 'van');
  assert.match(s.ui.out(), /^Vanilla {2}26\.2$/);
  // Esc: the one there was
  s.ui.choose = async () => '';
  assert.equal(await s.run('profile'), 0);
  assert.equal(s.memory.profile, 'van');
});

test('the profile that goes: the one chosen, unless another was played after it', () => {
  const at = (chosen, when, list = instances) => (current({ profile: chosen, at: when }, list) || {}).id;
  assert.equal(at('van', 5), 'van');
  assert.equal(at('van', 1), 'pvp');
  assert.equal(at('', 0), 'pvp');
  assert.equal(at('deleted', 9), 'pvp');
  assert.equal(at('', 0, [{ id: 'new', name: 'new' }]), undefined);
  assert.equal(at('new', 0, [{ id: 'new', name: 'new' }]), 'new');
});

test('play without a name: the last one played; with a name, that one from then on', async () => {
  const launched = (s) => s.session.asked.filter((a) => a[0] === 'instances.launch').map((a) => a[1]);
  const answers = { 'terminal.info': { account: 'Alex', sandbox: { on: false, off: [] }, preparing: [] }, 'security.check': null, 'instances.launch': { already: true } };
  const s = setup(answers, { profile: '' });
  assert.equal(await s.run('play'), 0);
  assert.deepEqual(launched(s), ['pvp']);
  assert.equal(await s.run('play', 'vanilla'), 0);
  assert.equal(s.memory.profile, 'van');
  assert.ok(s.memory.at > 0);
  assert.equal(await s.run('play'), 0);
  assert.deepEqual(launched(s), ['pvp', 'van', 'van']);
  // nothing played ever: which one is asked, where it can be
  const none = setup({ ...answers, 'instances.list': { instances: [{ id: 'new', name: 'New' }] } }, { profile: '' });
  assert.equal(await none.run('play'), 2);
  none.ui.choose = async () => '';
  assert.equal(await none.run('play'), 1);
  assert.deepEqual(launched(none), []);
  none.ui.choose = async () => 'new';
  assert.equal(await none.run('play'), 0);
  assert.deepEqual(launched(none), ['new']);
});

test('no profiles yet, none chosen, one that is gone, and a broken one', async () => {
  const empty = setup({ 'instances.list': { instances: [] } });
  assert.equal(await empty.run('profile'), 1);
  assert.match(empty.ui.errors(), /Todavía no tienes perfiles/);
  assert.equal(await setup({}, { profile: '' }).run('mods'), 2);
  const gone = setup({}, { profile: 'deleted' });
  assert.equal(await gone.run('mods'), 2);
  const bad = setup({}, { profile: 'bad' });
  assert.equal(await bad.run('updatemods'), 1);
  assert.ok(!asked(bad.session).includes('content.checkUpdates'));
});

test('mods: from what is known, with nothing asked on the internet', async () => {
  const s = setup({ 'content.cachedUpdates': { updates: { 'sodium.jar': upd('0.6.3') } } });
  assert.equal(await s.run('mods'), 0);
  assert.match(s.ui.out(), /Sodium\s+0\.6\.1 → 0\.6\.3/);
  assert.match(s.ui.out(), /Lithium\s+0\.14\s+desactivado/);
  assert.match(s.ui.out(), /JEI\s+1\s+bloqueado/);
  assert.ok(!asked(s.session).includes('content.checkUpdates'));
});

test('updatemods: a point to come back to first, then one by one', async () => {
  const s = setup();
  assert.equal(await s.run('updatemods'), 0);
  assert.deepEqual(
    asked(s.session).filter((m) => /running|check|before|update/i.test(m)),
    ['instances.running', 'content.checkUpdates', 'history.beforeUpdate', 'content.update', 'content.update'],
  );
  const [, id, kind, file, target] = s.session.asked.find((a) => a[0] === 'content.update' && a[3] === 'sodium.jar');
  assert.deepEqual([id, kind, file], ['pvp', 'mods', 'sodium.jar']);
  assert.deepEqual(target, { source: 'modrinth', projectId: 'p0.6.3', versionId: 'v0.6.3', versionNumber: '0.6.3' });
  assert.match(s.ui.out(), /Sodium\s+0\.6\.1 → 0\.6\.3/);
  assert.match(s.ui.out(), /2 actualizados, 1 al día/);
  assert.equal(s.session.held, 0);
  assert.equal(s.session.mostHeld, 1);
});

test('updatemods and mods: a profile named is the one, not the one chosen before', async () => {
  const s = setup();
  assert.equal(await s.run('updatemods', 'vanilla'), 0);
  assert.equal(await s.run('mods', 'vanilla'), 0);
  assert.deepEqual([...new Set(s.session.asked.filter((a) => a[0].startsWith('content.')).map((a) => a[1]))], ['van']);
  assert.equal(s.memory.profile, 'pvp');
});

test('updatemods: nothing new, nothing written', async () => {
  const s = setup({ 'content.checkUpdates': { updates: {}, errors: {} } });
  assert.equal(await s.run('updatemods'), 0);
  assert.ok(!asked(s.session).includes('history.beforeUpdate'));
  assert.match(s.ui.out(), /al día/);
});

test('updatemods: not with the game open, nor without a point to come back to', async () => {
  const open = setup({ 'instances.running': ['pvp'] });
  assert.equal(await open.run('updatemods'), 1);
  assert.ok(!asked(open.session).some((m) => /check|before|content\.update/.test(m)));
  const full = setup({ 'history.beforeUpdate': new Error('ENOSPC') });
  assert.equal(await full.run('updatemods'), 1);
  assert.match(full.ui.errors(), /No se actualizó nada/);
  assert.ok(!asked(full.session).includes('content.update'));
});

test('updatemods: one that fails or must be downloaded by hand does not stop the rest', async () => {
  const three = { ...two, 'jei.jar': upd('2', 'curseforge') };
  const s = setup({
    'content.checkUpdates': { updates: three, errors: { modrinth: { code: 'X', message: 'HTTP 503' } } },
    'content.update': (id, kind, f) => {
      if (f === 'sodium.jar') throw new Error('HTTP 500');
      if (f === 'jei.jar') return { ...none, blocked: [{ title: 'JEI', fileName: 'jei-2.jar', url: 'https://www.curseforge.com/x' }] };
      return { ...none, installed: [{ title: f }] };
    },
  });
  assert.equal(await s.run('updatemods'), 1);
  assert.match(s.ui.out(), /Lithium/);
  assert.match(s.ui.errors(), /Sodium.*HTTP 500/);
  assert.match(s.ui.errors(), /https:\/\/www\.curseforge\.com\/x/);
  assert.match(s.ui.errors(), /Modrinth no respondió/);
  assert.match(s.ui.out(), /1 actualizado\b/);
});

test('updatemods: the owner went half way: said, and not asked for again', async () => {
  const s = setup({
    'content.update': () => {
      throw Object.assign(new Error('Havi Hub closed'), { code: 'OWNER_GONE' });
    },
  });
  assert.equal(await s.run('updatemods'), 1);
  assert.equal(asked(s.session).filter((m) => m === 'content.update').length, 1);
  assert.match(s.ui.errors(), /se cerró/);
});

test('updatemods: Ctrl+C stops the one being installed, and asks for no more', async () => {
  const stop = new AbortController();
  let cancel;
  const s = setup(
    {
      'content.update': () => new Promise((_, no) => ((cancel = () => no(Object.assign(new Error('x'), { code: 'CANCELLED' }))), stop.abort())),
      'tasks.list': [
        { id: 4, status: 'running', kind: 'update', instanceId: 'other' },
        { id: 7, status: 'running', kind: 'update', instanceId: 'pvp' },
      ],
      'tasks.cancel': () => cancel(),
    },
    { signal: stop.signal },
  );
  assert.equal(await s.run('updatemods'), 1);
  assert.deepEqual(
    s.session.asked.filter((a) => a[0] === 'tasks.cancel'),
    [['tasks.cancel', 7]],
  );
  assert.equal(asked(s.session).filter((m) => m === 'content.update').length, 1);
});

test("an error of the core's, said in the person's language", async () => {
  const s = setup({ 'content.list': Object.assign(new Error('x'), { i18n: { text: 'Cierra el juego antes' } }) });
  assert.equal(await s.run('mods'), 1);
  assert.match(s.ui.errors(), /Cierra el juego antes/);
});

test('what it remembers: only for this user, short, and never a reason to stop', () => {
  const m = openMemory(work);
  m.profile = 'pvp';
  m.at = 7;
  m.history.push(...Array.from({ length: 250 }, (_, i) => `/x${i}`));
  m.save();
  const file = path.join(work, 'terminal.json');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600); // (Windows has no such modes)
  const again = openMemory(work);
  assert.deepEqual([again.profile, again.at], ['pvp', 7]);
  assert.equal(again.history.length, 200);
  assert.equal(again.history.at(-1), '/x249');
  fs.writeFileSync(file, '{"history":[1,null],"profile":{}}');
  assert.deepEqual([openMemory(work).profile, openMemory(work).history], ['', []]);
  fs.writeFileSync(file, 'x');
  assert.equal(openMemory(work).profile, '');
  openMemory(path.join(work, 'nowhere', 'at', 'all')).save();
});
