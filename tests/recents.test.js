// Playing without opening Havi Hub: the last profiles in the icon's menu and in
// the taskbar's (src/main/app/recents.js); and Havi Hub's language for what the
// main process says (src/shared/language.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const load = Module._load;
Module._load = (n, ...r) => (n === 'electron' ? { app: { getVersion: () => '0', getPath: () => '/', on() {} }, protocol: {} } : n === './system' ? { selfCommand: () => ({ exe: 'x', preArgs: [] }) } : load(n, ...r));
const { recentOf, jumpList, winArg } = require('../src/main/app/recents');
Module._load = load;
const { mainLanguage, pick } = require('../src/shared/language');

test('the last played first, and only the ones that can be played', () => {
  const list = [{ id: 'a', name: 'A', lastLaunch: 5 }, { id: 'b', name: 'B', lastLaunch: 0 }, { id: 'c', name: 'C', lastLaunch: 9 }, { id: 'd', name: 'D', lastLaunch: 20, broken: true }, { id: 'e', lastLaunch: 1 }];
  assert.deepEqual(recentOf(list), [{ id: 'c', name: 'C' }, { id: 'a', name: 'A' }, { id: 'e', name: 'e' }]);
  assert.equal(recentOf(list, 1).length, 1);
  assert.deepEqual(recentOf(null), []);
});

test("the taskbar's list starts each as its shortcut does, and doesn't bring back one taken out", () => {
  const recent = [{ id: 'Mi perfil', name: 'Mi perfil' }, { id: 'b', name: 'B' }];
  const opts = { exe: 'C:\\a b\\Havi Hub.exe', preArgs: [], icon: 'i', title: 'Jugar' };
  const [cat] = jumpList(recent, opts);
  assert.equal(cat.name, 'Jugar');
  assert.deepEqual(cat.items.map((i) => i.args), ['"--launch" "Mi perfil"', '"--launch" "b"']);
  assert.deepEqual(jumpList(recent, { ...opts, removed: [{ args: '"--launch" "b"' }] })[0].items.map((i) => i.title), ['Mi perfil']);
  assert.deepEqual(jumpList([], opts), []);
  // (as the C runtime reads it back: quotes, and slashes before one)
  assert.equal(winArg('a"b\\'), '"a\\"b\\\\"');
});

test('the language chosen, or the one of the computer, or English', () => {
  assert.deepEqual([['', 'es-CL'], ['', 'pt-BR'], ['', 'pt_PT'], ['', 'fr-FR'], ['', undefined], ['pt', 'es-CL'], ['en', 'pt-BR'], ['xx', 'es']].map((a) => mainLanguage(...a)), ['es', 'pt', 'pt', 'en', 'en', 'pt', 'en', 'es']);
  assert.equal(pick({ es: 'a', en: 'b' }, 'pt'), 'b');
});
