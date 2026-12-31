// "havihub --havihub-accounts=check|encrypt|decrypt": what the terminal asks
// of Electron, which alone has the key of the encrypted accounts
// (src/cli/keyring.js). No window, no data folder of its own: it reads its
// input, answers on its output and ends. It gives no one more than they had:
// the desktop's keyring opens to any program of this person, and a sandboxed
// game reaches neither.
const FLAG = '--havihub-accounts=';
const MAX = 16 * 1024 * 1024;

const wanted = (argv) => {
  const a = process.platform === 'linux' && argv.find((x) => x.startsWith(FLAG));
  return a ? a.slice(FLAG.length) : null;
};

async function readInput() {
  const parts = [];
  let size = 0;
  for await (const d of process.stdin) {
    size += d.length;
    if (size > MAX) throw new Error('too much');
    parts.push(d);
  }
  return Buffer.concat(parts);
}

async function run(what, { app, safeStorage }) {
  // (Chromium leaves files where it runs: not in the settings, where the
  // window may be open, but in a folder that the terminal gives and removes.
  // The key goes by the app's name, not by this folder)
  const dir = app.commandLine.getSwitchValue('user-data-dir');
  if (!dir) return app.exit(1);
  app.setPath('userData', dir);
  app.disableHardwareAcceleration();
  try {
    await app.whenReady();
    const backend = safeStorage.getSelectedStorageBackend();
    const available = safeStorage.isEncryptionAvailable();
    let out;
    if (what === 'check') out = Buffer.from(JSON.stringify({ available, backend }));
    else {
      if (!available || ['basic_text', 'unknown'].includes(backend)) throw new Error('no keyring');
      const input = await readInput();
      if (what === 'encrypt') out = safeStorage.encryptString(input.toString('utf8'));
      else if (what === 'decrypt') out = Buffer.from(safeStorage.decryptString(input), 'utf8');
      else throw new Error('unknown');
    }
    const head = Buffer.alloc(8);
    head.write('HHA1');
    head.writeUInt32BE(out.length, 4);
    return process.stdout.write(Buffer.concat([head, out]), () => app.exit(0));
  } catch {
    return app.exit(1);
  }
}

module.exports = { wanted, run };
