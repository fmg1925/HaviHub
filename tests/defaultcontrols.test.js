// Opciones del juego → Controles → "Usar mis controles": a profile's controls
// back to the ones of Ajustes → Minecraft, whatever a modpack or the game left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MINECRAFT } = require('../src/shared/gamedefaults');

globalThis.window = { havihub: { platform: 'linux', on: () => () => {}, call: async () => ({ ok: true }) } };
const lib = () => import('../src/renderer/lib/defaultControls.js');
const data = (o) => ({ exists: true, options: Object.entries(o) });

test('every key of Minecraft goes to the one chosen, or to the game’s own', async () => {
  const { defaultControls } = await lib();
  const mine = { ...MINECRAFT, keys: { 'key.sprint': 'key.keyboard.r' } };
  const d = data({ version: '3955', fov: '1.0', 'key_key.sprint': 'key.keyboard.left.control', 'key_key.jump': 'key.keyboard.j', 'key_key.sneak': 'key.keyboard.left.shift', 'key_key.jei.showRecipe': 'key.keyboard.r', mouseSensitivity: '0.5', autoJump: 'true', invertYMouse: 'false' });
  assert.deepEqual(defaultControls(d, mine, '1.21.1'), { 'key_key.sprint': 'key.keyboard.r', 'key_key.jump': 'key.keyboard.space', autoJump: 'false' });
});

test('a modifier Forge kept is taken off, and an equal key is no change', async () => {
  const { defaultControls } = await lib();
  const d = data({ 'key_key.jump': 'key.keyboard.space:SHIFT', 'key_key.sneak': 'key.keyboard.left.shift:NONE' });
  assert.deepEqual(defaultControls(d, MINECRAFT, '1.12.2'), { 'key_key.jump': 'key.keyboard.space:NONE' });
});

test('the ones the file does not say: only the person’s own, and only where the version has them', async () => {
  const { defaultControls } = await lib();
  const mine = { ...MINECRAFT, mouseSensitivity: 30, keys: { 'key.jump': 'key.keyboard.j', 'key.debug.reloadChunk': 'key.keyboard.g', 'key.other': 'key.keyboard.k', 'key.attack': '' } };
  assert.deepEqual(defaultControls({ exists: false, options: [] }, mine, '1.8.9'), { 'key_key.jump': 'key.keyboard.j', mouseSensitivity: '0.3' });
  assert.equal(defaultControls({ exists: false, options: [] }, mine, '1.21.10')['key_key.debug.reloadChunk'], 'key.keyboard.g');
});

test('what was changed before in the dialog: controls give way, the rest stays', async () => {
  const { withDefaultControls } = await lib();
  const patch = { fov: '0.1', 'key_key.jump': 'key.keyboard.p', 'key_key.jei.showRecipe': 'key.keyboard.u', autoJump: 'true' };
  assert.deepEqual(withDefaultControls(patch, { 'key_key.sneak': 'key.keyboard.c' }), { fov: '0.1', 'key_key.jei.showRecipe': 'key.keyboard.u', 'key_key.sneak': 'key.keyboard.c' });
});
