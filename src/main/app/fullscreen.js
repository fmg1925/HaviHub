// Full screen from inside the sandbox, on Windows. Since 26.3 Minecraft has
// two: a window without borders over the whole screen, and the "exclusive" one,
// for which it asks Windows to change the screen's mode. A program in an
// AppContainer may not do that: the game says "Couldn't enter fullscreen" in
// its log and goes back to its window, whether F11 or its options asked for it.
// The other one looks the same and works, so a sandboxed profile starts with it.
// Turned on again with the game open (Sodium does it by itself the first time a
// profile opens with it), the sandbox's helper puts the game's window over the
// whole screen (build/helper/havihub-sandbox.c, coverScreen).
const path = require('node:path');
const { readOptions, writeOptions, gameDirOf } = require('../prism/instances');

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

module.exports = { useBorderless };
