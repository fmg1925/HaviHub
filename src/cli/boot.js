// dist/cli.js: opens Havi Hub's own program (dist/main.js) as the terminal,
// with Electron's place taken (electron.js). The code is the window's, not a
// second copy of it: this file is all that the terminal adds to the package.
const Module = require('node:module');
const standIn = require('./electron');

const load = Module._load;
Module._load = function (name, ...rest) {
  return name === 'electron' ? standIn : load.call(this, name, ...rest);
};
globalThis.havihubTerminal = true;
Module.createRequire(__filename)('./main.js');
