// Windows: whether this computer has Microsoft's Visual C++ runtime, and a
// recent enough one: the engine's better build needs it (engine.js), and
// Windows doesn't bring it (most games install it).
const fsp = require('node:fs/promises');
const path = require('node:path');

const FILES = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
// (what is built with Visual Studio 2022 17.10 and later falls over with an older one)
const NEEDED = [14, 40];

// A program's or library's version, from its own resources: [major, minor], or null
function versionOf(buf) {
  const at = buf.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe]));
  if (at < 0 || at + 16 > buf.length) return null;
  const ms = buf.readUInt32LE(at + 8);
  return [ms >>> 16, ms & 0xffff];
}

async function hasVcRuntime(dir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')) {
  for (const f of FILES) {
    const v = await fsp.readFile(path.join(dir, f)).then(versionOf, () => null);
    if (!v || v[0] !== NEEDED[0] || v[1] < NEEDED[1]) return false;
  }
  return true;
}

module.exports = { hasVcRuntime, versionOf };
