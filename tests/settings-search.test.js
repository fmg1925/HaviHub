// The search box of Ajustes (src/renderer/lib/settingsSearch.js) and its list,
// written from the page itself (scripts/settings-index.mjs)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('the list has every setting the page has now', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'settings-index.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('found by their name, by what they are about and by other words, without accents', async () => {
  const { searchSettings } = await import('../src/renderer/lib/settingsSearch.js');
  const first = (x, o) => (searchSettings(x, o)[0] || {}).name;
  assert.equal(first('RAM'), 'Memoria asignada');
  assert.equal(first('memoria'), 'Memoria asignada');
  assert.equal(first('pantalla comp'), 'Pantalla completa');
  assert.equal(first('CAMARA'), 'Movimiento de cámara al caminar');
  assert.equal(first('sandbox'), 'Aislar el juego del resto del equipo');
  assert.equal(first('cuentas', { pages: [['accounts', 'Cuentas']] }), 'Cuentas');
  assert.deepEqual(searchSettings('   '), []);
  assert.deepEqual(searchSettings('zzzz'), []);
  // Linux's own, only there
  assert.equal(first('mangohud', { platform: 'win32' }), undefined);
  assert.equal(first('mangohud', { platform: 'linux' }), 'MangoHud');
});
