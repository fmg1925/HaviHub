// Electron's safeStorage for the terminal. Only Electron itself has the key
// that the window encrypts the accounts with (prism/accountvault.js), kept in
// the desktop's keyring: the same program is opened for a moment, without a
// window, to use it (src/main/app/accounts-helper.js). What is encrypted goes
// through its input and output, never its arguments, its environment nor a
// file. Synchronous, as Electron's is.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const MARK = 'HHA1'; // before each answer: MARK, its length in 4 bytes, and it
const MAX = 64 * 1024 * 1024;
const NO_KEYRING = ['basic_text', 'unknown']; // Electron's fallback, with a key anyone knows

// the answer, in whatever else was written around it. One that isn't whole,
// or whose program failed, is none
function answerIn(out) {
  for (let i = out.indexOf(MARK); i >= 0; i = out.indexOf(MARK, i + 1)) {
    const from = i + 8;
    if (from > out.length) break;
    const size = out.readUInt32BE(i + 4);
    if (from + size <= out.length) return out.subarray(from, from + size);
  }
  throw new Error('no answer from the accounts helper');
}

// exe, args: this program; cacheFile(): where what the desktop has is kept
function makeSafeStorage({ exe, args, cacheFile, env = process.env, version, timeout = 30000 }) {
  const { ELECTRON_RUN_AS_NODE, ...clean } = env;
  const ask = (what, input = Buffer.alloc(0)) => {
    // (no page is ever opened in it: nothing for Chromium's sandbox to hold,
    // and it can't be started on some systems)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-accounts-')); // (Chromium's own files)
    const r = spawnSync(exe, [...args, `--havihub-accounts=${what}`, `--user-data-dir=${dir}`, '--ozone-platform=headless', '--no-sandbox', '--disable-gpu'], {
      input,
      env: clean,
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: MAX,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      /* nothing of the accounts is in it */
    }
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`the accounts helper ended with ${r.status ?? r.signal}`);
    return answerIn(r.stdout);
  };

  // Which keyring there is depends on the desktop: asked once for each. One
  // that is there but can't be used now is asked about again
  const key = [version, env.XDG_CURRENT_DESKTOP, env.DESKTOP_SESSION, env.KDE_SESSION_VERSION].map((x) => x || '').join('|');
  let known = null;
  function status() {
    if (known) return known;
    try {
      const saved = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
      if (saved.key === key && typeof saved.backend === 'string' && typeof saved.available === 'boolean') return (known = saved);
    } catch {
      /* not asked yet */
    }
    try {
      const { available, backend } = JSON.parse(ask('check').toString('utf8'));
      known = { key, available: available === true, backend: String(backend) };
      if (known.available || NO_KEYRING.includes(known.backend)) fs.writeFileSync(cacheFile(), JSON.stringify(known), { mode: 0o600 });
    } catch {
      known = known || { key, available: false, backend: 'unknown' };
    }
    return known;
  }

  const hash = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  let last = { of: '', text: '' }; // (each reading of the accounts would open the program again)
  return {
    isEncryptionAvailable: () => status().available,
    getSelectedStorageBackend: () => status().backend,
    encryptString: (text) => Buffer.from(ask('encrypt', Buffer.from(text, 'utf8'))),
    decryptString: (buf) => {
      const of = hash(buf);
      if (last.of !== of) last = { of, text: ask('decrypt', buf).toString('utf8') };
      return last.text;
    },
  };
}

module.exports = { makeSafeStorage };
