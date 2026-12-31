// Full screen from inside the sandbox, on Windows. Since 26.3 Minecraft has
// two: a window without borders over the whole screen, and the "exclusive" one,
// for which it asks Windows to change the screen's mode. A program in an
// AppContainer may not do that: the game says "Couldn't enter fullscreen" in
// its log and goes back to its window, whether F11 or its options asked for it.
// The other one looks the same and works, so a sandboxed profile starts with it.
const path = require('node:path');
const { readOptions, writeOptions, gameDirOf } = require('../prism/instances');
const { emit } = require('./events');
const { headsUp } = require('./headsup');
const { tr } = require('../../shared/usertext');

const OPTION = 'exclusiveFullscreen';

// Before its game starts. → whether it was changed
async function useBorderless(root, { platform = process.platform } = {}) {
  if (platform !== 'win32') return false;
  const file = path.join(gameDirOf(root), 'options.txt');
  const lines = await readOptions(file);
  if (lines.get(OPTION) !== 'true') return false;
  lines.set(OPTION, 'false');
  return writeOptions(file, lines);
}

// Turned on again in the game while it is open: said once per game
const REFUSED = /^\[[^\]]{1,40}\] \[[^\]]{1,80}\/ERROR\](?: \[[^\]]{0,200}\])?: Couldn't enter fullscreen: /;
const said = new Set();
function onLines(id, lines, { platform = process.platform } = {}) {
  if (platform !== 'win32' || said.has(id) || !lines.some((l) => REFUSED.test(l))) return false;
  said.add(id);
  emit('toast', { message: tr('La pantalla completa «exclusiva» no funciona con el juego aislado. Desactívala en Opciones → Gráficos y pulsa F11: se ve igual.').text, vars: {}, type: 'warning', duration: 15000 });
  headsUp((say) => ({
    title: say({ es: 'Minecraft no pudo pasar a pantalla completa', en: "Minecraft couldn't go full screen", pt: 'O Minecraft não conseguiu entrar em tela cheia' }),
    body: say({ es: 'Desactiva «Pantalla completa exclusiva» en Opciones → Gráficos y pulsa F11.', en: 'Turn off "Exclusive Fullscreen" in Options → Video Settings and press F11.', pt: 'Desative "Tela cheia exclusiva" em Opções → Vídeo e aperte F11.' }),
  }));
  return true;
}
function onRunning(payload) {
  if (payload && payload.running === false) said.delete(payload.id);
}

module.exports = { useBorderless, onLines, onRunning };
