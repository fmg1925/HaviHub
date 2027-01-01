// What a mod exports, copied out of the profile by Havi Hub
// (src/main/app/exports.js), and the sandbox's "save as" (SAVE_SHIM)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-exports-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const load = Module._load;
Module._load = (n, ...r) => (n === 'electron' ? { app: { getPath: () => path.join(tmp, 'Videos'), isPackaged: false } } : load(n, ...r));
const { Exports, finished, folderFor, nameFor } = require('../src/main/app/exports');
Module._load = load;
const { SAVE_SHIM } = require('../src/main/sandbox');
const gamefs = require('../src/main/util/gamefs');

const old = (f, ms = 60000) => fs.utimesSync(f, new Date(Date.now() - ms), new Date(Date.now() - ms));
function put(game, rel, text = 'video', age = 60000) {
  const f = path.join(game, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  old(f, age);
  return f;
}
const since = () => Date.now() - 3600 * 1000;

test('finished exports, and nothing else, are copied out; the profile keeps its own', async () => {
  const game = path.join(tmp, 'a', 'minecraft');
  put(game, 'replay_export_temp/0b1c.mp4', 'flashback');
  put(game, 'clip.mp4');
  put(game, 'exports/casa.schem');
  put(game, 'replay_videos/r.webm');
  put(game, 'options.txt'); // the game's own
  put(game, 'exports/run.exe');
  put(game, 'exports/page.html');
  put(game, 'exports/link.desktop');
  put(game, 'mods/x.mp4'); // not where exports go
  put(game, 'writing.mp4', 'half', 1000);
  put(game, 'before.mp4', 'x', 2 * 3600 * 1000);
  const said = [];
  const folder = path.join(tmp, 'out a');
  const x = new Exports({ game, folder, since: since(), every: 1e6, onSaved: (l) => said.push(l.map((f) => path.basename(f)).sort()) });
  await x.look();
  assert.deepEqual(said, [['0b1c.mp4', 'casa.schem', 'clip.mp4', 'r.webm']]);
  assert.equal(fs.readFileSync(path.join(folder, '0b1c.mp4'), 'utf8'), 'flashback');
  assert.ok(fs.existsSync(path.join(game, 'clip.mp4')), 'copied, not taken');
  await x.look();
  assert.equal(said.length, 1, 'once each');
  // the game ends: what was being written is finished too; a name already there is not written over
  put(game, 'clip.mp4', 'another take', 30000);
  put(game, 'last.mp4', 'video', -5); // (the disk's clock goes by smaller steps: later than "now")
  await x.end();
  assert.deepEqual(said[1], ['clip (2).mp4', 'last.mp4', 'writing.mp4']);
  assert.equal(fs.readFileSync(path.join(folder, 'clip.mp4'), 'utf8'), 'video');
  assert.deepEqual(fs.readdirSync(folder).filter((n) => n.endsWith('.part')), []);
});

test('a link a mod leaves there never brings another file out', { skip: process.platform === 'win32' && 'links need a permission there' }, async () => {
  const game = path.join(tmp, 'b', 'minecraft');
  const secret = put(tmp, 'secret/accounts.json', 'token');
  put(tmp, 'secret/v.mp4', 'private');
  fs.mkdirSync(game, { recursive: true });
  fs.symlinkSync(secret, path.join(game, 'x.mp4'));
  fs.symlinkSync(path.join(tmp, 'secret'), path.join(game, 'exports'));
  fs.linkSync(secret, path.join(game, 'hard.mp4'));
  assert.deepEqual(await finished(game, { since: 0 }), []);
});

test('the folder: always in Videos, with a name every system takes', () => {
  assert.equal(folderFor('Mi perfil'), path.join(tmp, 'Videos', 'Havi Hub', 'Mi perfil'));
  assert.equal(path.dirname(folderFor('../../x')), path.join(tmp, 'Videos', 'Havi Hub'));
  assert.equal(nameFor('..', 'x'), 'x');
  assert.equal(nameFor('a:b*c? ', 'x'), 'a b c');
});

test('"save as" in the sandbox: the profile\'s exports folder', { skip: process.platform === 'win32' }, () => {
  const bin = path.join(tmp, 'bin');
  const mc = path.join(tmp, 'c d', 'minecraft');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(mc, { recursive: true });
  for (const n of ['zenity', 'kdialog']) fs.writeFileSync(path.join(bin, n), SAVE_SHIM, { mode: 0o755 });
  const run = (tool, ...a) => execFileSync(path.join(bin, tool), a, { env: { PATH: '/usr/bin:/bin', INST_MC_DIR: mc }, encoding: 'utf8' }).replace(/\n$/, '');
  assert.match(run('zenity', '--version'), /^\d+\.\d+/);
  // (as SDL and tinyfd ask)
  const to = run('zenity', '--file-selection', '--separator=\n', '--save', '--filename=/home/ana/Vídeos/2026-12-31T20.mp4', '--file-filter=mp4 | *.mp4');
  assert.equal(to, path.join(mc, 'exports', '2026-12-31T20.mp4'));
  fs.writeFileSync(to, 'x');
  assert.equal(run('zenity', '--file-selection', '--save', '--filename=2026-12-31T20.mp4'), path.join(mc, 'exports', '2026-12-31T20 (2).mp4'));
  assert.equal(run('zenity', '--file-selection', '--save', '--filename', '/home/ana/b.mp4', '--modal'), path.join(mc, 'exports', 'b.mp4'));
  assert.equal(run('kdialog', '--getsavefilename', '/home/ana/a.png', '*.png'), path.join(mc, 'exports', 'a.png'));
  assert.equal(run('zenity', '--file-selection', '--directory'), path.join(mc, 'exports'));
});

test('from a game that opens to its end: only one in the sandbox, and told where', async () => {
  const state = require('../src/main/app/state');
  const { onRunning } = require('../src/main/app/exports');
  const root = path.join(tmp, 'inst');
  const game = path.join(root, 'minecraft');
  fs.mkdirSync(game, { recursive: true });
  const said = [];
  const emit = (c, p) => said.push([c, p.id, p.folder, p.files]);
  let sandbox = {};
  state.config = { get: () => ({ sandbox }) };
  state.services = { instances: { locate: async () => root, get: async () => ({ name: 'Mi perfil' }) } };
  const play = async (id) => {
    onRunning({ id, running: true, preparing: true }, emit);
    onRunning({ id, running: true, preparing: false, startedAt: Date.now() }, emit);
    await new Promise((r) => setTimeout(r, 50));
    fs.writeFileSync(path.join(game, `${id}.mp4`), 'video');
    const last = onRunning({ id, running: false }, emit);
    if (last) await last;
    return Boolean(last);
  };
  assert.equal(await play('a'), true);
  assert.deepEqual(said, [['exports:saved', 'a', folderFor('Mi perfil'), ['a.mp4']]]);
  sandbox = { off: ['b'] };
  assert.equal(await play('b'), false);
  sandbox = { exports: false };
  assert.equal(await play('c'), false);
  assert.equal(onRunning({ id: 'z', running: false }, emit), null);
  state.config = null;
  state.services = null;
});

test('what the person chose a place for goes there, and is not kept twice', async () => {
  const game = path.join(tmp, 'p', 'minecraft');
  const savesDir = path.join(tmp, 'p', 'saves');
  const desk = path.join(tmp, 'p', 'Escritorio');
  for (const d of [savesDir, desk]) fs.mkdirSync(d, { recursive: true });
  const note = (n, ...lines) => fs.writeFileSync(path.join(savesDir, `${String(n).repeat(16)}.txt`), `${lines.join('\r\n')}\r\n`);
  put(desk, 'viejo.mp4', 'the old one');
  put(desk, 'casa.schem', 'someone else’s');
  put(desk, 'viejo.mp4.part', 'a download of theirs');
  put(game, 'exports/boss.mp4', 'boss', 4000); // (soon: the person is waiting)
  put(game, 'exports/viejo.mp4', 'the new one', 2 * 3600 * 1000);
  put(game, 'exports/casa.schem', 'house');
  put(game, 'exports/lost.mp4', 'lost');
  put(game, 'exports/own.mp4', 'own');
  put(game, 'exports/other.mp4', 'other');
  note(1, 'P', 'boss.mp4', path.join(desk, 'jefe final.mp4'));
  note(2, 'P', 'viejo.mp4', path.join(desk, 'viejo.mp4')); // the dialog asked whether to write over it
  note(3, 'P', 'casa', path.join(desk, 'casa')); // the dialog didn't say its ending
  note(4, 'P', 'lost.mp4', path.join(tmp, 'p', 'usb', 'lost.mp4')); // a place that isn't there any more
  note(5, 'P', 'own.mp4', path.join(game, 'exports', 'own.mp4')); // the very folder
  note(6, 'Q', 'other.mp4', path.join(desk, 'other.mp4')); // another profile's
  note(7, 'P', '../options.txt', path.join(desk, 'x.txt'));
  // a mod that saved with its own name, in the game folder, after the dialog; and one that was there before
  note(8, 'P', 'propio.webm', path.join(desk, 'mío.webm'), 'suyo');
  put(game, 'suyo.webm', 'its own name', 0);
  note(9, 'P', 'viejo 2.webm', path.join(desk, 'nunca.webm'), 'antes');
  put(game, 'antes.webm', 'before', 2 * 3600 * 1000);
  // a dialog that said neither the ending nor the kind: found by the mod's own name, in its folder
  note('a', 'P', '', path.join(desk, 'castillo'), 'torre');
  put(game, 'schematics/torre.schem', 'castle', 0);
  const folder = path.join(tmp, 'out p');
  const said = [];
  const x = new Exports({ game, folder, id: 'P', savesDir, since: since(), every: 1e6, onSaved: (l) => said.push(...l) });
  await x.look();
  const read = (f) => fs.readFileSync(f, 'utf8');
  assert.deepEqual(['jefe final.mp4', 'viejo.mp4', 'casa.schem', 'casa (2).schem', 'viejo.mp4.part'].map((n) => read(path.join(desk, n))), ['boss', 'the new one', 'someone else’s', 'house', 'a download of theirs']);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['lost.mp4', 'other.mp4']);
  assert.equal(said.length, 6);
  assert.ok(!fs.existsSync(path.join(desk, 'nunca.webm')));
  // the mod saves again in the same place: there too, without another notice
  put(game, 'exports/boss.mp4', 'boss, longer', 4000);
  await x.end();
  assert.equal(read(path.join(desk, 'jefe final.mp4')), 'boss, longer');
  assert.equal(said.length, 8);
  assert.equal(read(path.join(desk, 'mío.webm')), 'its own name');
  assert.ok(fs.existsSync(path.join(game, 'suyo.webm')) && fs.existsSync(path.join(game, 'antes.webm')));
  assert.equal(read(path.join(desk, 'castillo.schem')), 'castle');
  assert.ok(fs.existsSync(path.join(game, 'schematics', 'torre.schem')));
  assert.deepEqual(fs.readdirSync(path.join(game, 'exports')).sort(), ['lost.mp4', 'other.mp4', 'own.mp4']);
  assert.deepEqual(fs.readdirSync(savesDir), [`${'6'.repeat(16)}.txt`]);
});

test('the kinds of files are the same in Havi Hub and in the Windows helper', () => {
  const { KINDS } = require('../src/shared/exportkinds');
  const c = fs.readFileSync(path.join(__dirname, '..', 'build', 'helper', 'havihub-sandbox.c'), 'utf8');
  const list = /SAFE_KINDS\[\] = \{([^}]*)\}/.exec(c)[1];
  assert.deepEqual([...list.matchAll(/L"([a-z0-9]+)"/g)].map((m) => m[1]), KINDS);
});

test('the very folder the mod saves in, chosen by another path to it: the file stays', { skip: process.platform === 'win32' && 'links need a permission there' }, async () => {
  const root = path.join(tmp, 'same');
  const game = path.join(root, 'minecraft');
  const savesDir = path.join(root, 'saves');
  for (const d of [savesDir, game]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(root, path.join(root, 'games')); // (a link of the person's own)
  const to = path.join(root, 'games', 'minecraft', 'exports', 'v.mp4');
  fs.writeFileSync(path.join(savesDir, `${'c'.repeat(16)}.txt`), ['p', 'v.mp4', to, ''].join('\n'));
  put(game, 'exports/v.mp4');
  const said = [];
  const x = new Exports({ game, folder: path.join(root, 'out'), id: 'p', savesDir, since: since(), every: 1e6, onSaved: (l) => said.push(...l) });
  await x.look();
  await x.end();
  assert.deepEqual(said, [to]);
  assert.equal(fs.readFileSync(path.join(game, 'exports', 'v.mp4'), 'utf8'), 'video');
});

test('a place the person chose, turned into a link by a mod afterwards, is not written through', { skip: process.platform === 'win32' && 'links need a permission there' }, async (t) => {
  const root = path.join(tmp, 'swap');
  const game = path.join(root, 'minecraft');
  const mine = path.join(root, 'Code', 'User'); // the person's, out of the game's reach
  const maps = path.join(root, 'maps'); // a folder they let the games write in
  const savesDir = path.join(root, 'saves');
  for (const d of [mine, maps, savesDir, path.join(game, 'schematics')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(mine, 'settings.json'), 'theirs');
  gamefs.configure({ linkTargets: async () => [maps], readTargets: async () => [maps] });
  t.after(() => gamefs.configure({ linkTargets: () => [], readTargets: () => [] }));
  const choose = (n, name, to) => fs.writeFileSync(path.join(savesDir, `${n.repeat(16)}.txt`), ['p', name, to, ''].join('\n'));
  const turnIntoLink = (dir) => {
    fs.renameSync(dir, `${dir} old`);
    fs.symlinkSync(mine, dir);
  };
  const x = new Exports({ game, folder: path.join(root, 'out'), id: 'p', savesDir, since: since(), every: 1e6 });
  // saved once where they said, in the profile; then the folder is a link and the mod writes the file again
  choose('a', 'settings.json', path.join(game, 'schematics', 'settings.json'));
  put(game, 'exports/settings.json', 'mod');
  await x.look();
  assert.equal(fs.readFileSync(path.join(game, 'schematics', 'settings.json'), 'utf8'), 'mod');
  turnIntoLink(path.join(game, 'schematics'));
  put(game, 'exports/settings.json', 'evil 1');
  await x.look();
  assert.equal(fs.readFileSync(path.join(mine, 'settings.json'), 'utf8'), 'theirs', 'written again');
  // and one that was never saved yet, in a folder the games may write in
  fs.mkdirSync(path.join(maps, 'mine'));
  choose('b', 'b.json', path.join(maps, 'mine', 'settings.json'));
  turnIntoLink(path.join(maps, 'mine'));
  put(game, 'exports/b.json', 'evil 2');
  await x.end();
  assert.equal(fs.readFileSync(path.join(mine, 'settings.json'), 'utf8'), 'theirs', 'the first time');
  assert.deepEqual(fs.readdirSync(mine), ['settings.json']);
  assert.ok(fs.readdirSync(path.join(root, 'out')).length, 'what the mod made is in Videos');
});
