// The accounts' sessions (accounts.json: Microsoft's refresh tokens and the
// game's) kept encrypted on disk while no game is open: with the system's
// own protection (Electron's safeStorage: DPAPI on Windows, the keyring on
// Linux), so a copy of the folder, a backup or another program reading
// files doesn't get them. The engine reads and writes the plain file itself,
// so it is there only while the engine needs it: written out before a game
// starts (unseal) and encrypted again when no engine is open (seal).
//
// Every read and write of Havi Hub's accounts.json goes through here: the
// plain file when it is there (the engine's, newer), else the encrypted
// one. Only Havi Hub's own data folder is encrypted (another folder may be
// a Prism Launcher's, which reads its accounts.json itself), and only with
// a real protection: on Linux without a keyring, Electron's fallback is a
// fixed key, which protects nothing.
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { parseLenientJson, isMissing, readPatiently } = require('../util/fsx');
const { renameOver } = require('../util/gamefs');
const { UserError } = require('../../shared/usertext');

const SUFFIX = '.sealed';
const MAGIC = Buffer.from('havihub-accounts/1\n');

// crypt: { encrypt(text) → Buffer, decrypt(Buffer) → text }, or null when the
// system has no real protection; shouldSeal(file): whether this file is kept
// encrypted (Havi Hub's own folder, and the setting on)
let crypt = null;
let shouldSeal = () => false;

function configure(opts = {}) {
  crypt = opts.crypt || null;
  shouldSeal = opts.shouldSeal || (() => false);
}

const sealedOf = (file) => `${file}${SUFFIX}`;

// one change at a time: encrypting while a game starts must not take the
// plain file away after the engine was told it is there
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
const sealing = (file) => Boolean(crypt) && Boolean(shouldSeal(file));

// (one that can't be looked at now is an error, not a missing file: taken for
// missing, the change would go to the other one)
async function exists(p) {
  try {
    await fsp.lstat(p);
    return true;
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
}

async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    // on the disk before it takes the other's place (a power cut would leave it empty)
    const fh = await fsp.open(tmp, 'wx', 0o600);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameOver(tmp, file); // (Windows: again when it is open a moment)
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

// (reason: for the log)
const sealedError = (reason) => new UserError('Este PC no puede abrir ahora tus cuentas guardadas. Inicia sesión de nuevo.', null, { code: 'SEALED', reason });

// (another key: Electron throws an error with no code of its own, or on Linux,
// whose encryption has no check of the whole, now and then hands back garbage)
const looksRight = (text) => /^\uFEFF?\s*\{/.test(text);

// the accounts of a text, or null when it isn't a list of them (empty, cut half way…)
function parsed(text) {
  try {
    const data = parseLenientJson(text);
    return data && Array.isArray(data.accounts) ? data : null;
  } catch {
    return null;
  }
}

function open(buf) {
  if (!crypt) throw sealedError('the accounts are encrypted and this computer cannot open them now');
  if (buf.length < MAGIC.length || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw sealedError('not an encrypted accounts file');
  let text;
  try {
    text = crypt.decrypt(buf.subarray(MAGIC.length));
  } catch {
    throw sealedError('the accounts were encrypted with another key');
  }
  if (!looksRight(text)) throw sealedError('the accounts were encrypted with another key');
  return text;
}

// An encrypted file that can't be opened now is never written over nor
// deleted: it is put aside (the keyring may come back)
async function putAside(file) {
  await renameOver(sealedOf(file), `${sealedOf(file)}.unreadable-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);
}
async function asideIfUnreadable(file) {
  const buf = await readPatiently(sealedOf(file)).catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (!buf) return;
  try {
    open(buf);
  } catch {
    await putAside(file);
  }
}

const close = (text) => Buffer.concat([MAGIC, crypt.encrypt(text)]);

// The file's text: the plain one when it is there, else the encrypted one
// (ENOENT when there are none)
async function readText(file) {
  for (let i = 0; ; i++) {
    try {
      return await readPatiently(file, 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      // (none in either place: it may have changed place between the two looks)
      const box = await readPatiently(sealedOf(file)).catch((e2) => {
        if (e2.code !== 'ENOENT') throw e2;
        return null;
      });
      if (box) return open(box);
      if (i >= 2) throw e;
    }
  }
}

async function readJson(file, fallback) {
  try {
    return parseLenientJson(await readText(file));
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

// Written where it is read from: the plain file while it is there (an
// engine may be using it), else encrypted when this file is kept so
const writeText = (file, text) => serial(() => writeNow(file, text));

async function writeNow(file, text) {
  if (!(await exists(file)) && sealing(file)) {
    await asideIfUnreadable(file);
    await writeAtomic(sealedOf(file), close(text));
    return;
  }
  await writeAtomic(file, text);
  // (a plain file is the newer one: an encrypted copy left would be older)
}

// Every change to the accounts: read, changed and written in the same turn of
// the queue, so none works on what another one is about to replace. fn(data)
// changes it; with false nothing is written. create: a missing file is an empty
// list. aside: so is an encrypted one that can't be opened, which is kept aside.
// (fn must not call anything that waits for the queue)
function edit(file, fn, { create = false, aside = false } = {}) {
  return serial(async () => {
    let data = { formatVersion: 3, accounts: [] };
    let text = null;
    try {
      text = await readText(file);
    } catch (e) {
      if (e.code === 'SEALED' && aside) await putAside(file);
      else if (e.code !== 'ENOENT' || !create) throw e;
    }
    if (text !== null) {
      data = parsed(text);
      if (!data) throw new UserError('No se pudo leer el archivo de cuentas (accounts.json). No se cambió nada.');
    }
    const out = fn(data);
    if (out !== false) await writeNow(file, `${JSON.stringify(data, null, 4)}\n`);
    return out;
  });
}

const writeJson = (file, obj, indent = 4) => writeText(file, `${JSON.stringify(obj, null, indent)}\n`);

// Before the engine starts: the plain file, from the encrypted one
const unseal = (file) => serial(() => unsealNow(file));

async function unsealNow(file) {
  if (await exists(file)) return false;
  const sealed = sealedOf(file);
  if (!(await exists(sealed))) return false;
  const text = open(await readPatiently(sealed));
  await writeAtomic(file, text);
  return true;
}

// When no engine is open: the plain file encrypted, checked, and removed.
// When this file isn't kept encrypted (the setting off, no protection, not
// Havi Hub's folder), the encrypted one goes back to plain instead.
// when(): asked in its turn of the queue: whether it may still be done (no
// engine started while it waited)
const seal = (file, { when = () => true } = {}) => serial(() => sealNow(file, when));

async function sealNow(file, when) {
  if (!when()) return false;
  if (!sealing(file)) {
    if (crypt) await unsealNow(file).catch(() => {});
    if ((await exists(sealedOf(file))) && (await exists(file)) && parsed(await readPatiently(file, 'utf8'))) {
      await asideIfUnreadable(file);
      await fsp.rm(sealedOf(file), { force: true });
    }
    return false;
  }
  if (!(await exists(file))) return false;
  const text = await readPatiently(file, 'utf8');
  if (!parsed(text)) return false; // (a damaged file: left as it is, and the older encrypted one too)
  const box = close(text);
  // (never removed unless the encrypted copy opens to the same text)
  if (open(box) !== text) throw new Error('the encrypted accounts did not read back');
  await asideIfUnreadable(file);
  await writeAtomic(sealedOf(file), box);
  if (open(await readPatiently(sealedOf(file))) !== text) throw new Error('the encrypted accounts did not read back');
  // (an engine started or wrote its file meanwhile: that one is the good one)
  if (!when() || (await readPatiently(file, 'utf8')) !== text) return false;
  await fsp.rm(file, { force: true });
  return true;
}

// The accounts' copy in the engine's update snapshot: encrypted when the
// accounts are. save: made now; sealCopy: one that an earlier version left plain
async function saveCopy(file, dest) {
  let data;
  try {
    const text = await readText(file);
    data = sealing(file) ? close(text) : text;
  } catch (e) {
    if (e.code !== 'SEALED') throw e;
    data = await readPatiently(sealedOf(file)); // (as it is)
  }
  await writeAtomic(dest, data);
}
async function sealCopy(file, copy) {
  if (!sealing(file)) return false;
  const buf = await readPatiently(copy).catch(() => null);
  if (!buf || buf.subarray(0, MAGIC.length).equals(MAGIC)) return false;
  await writeAtomic(copy, close(buf.toString('utf8')));
  return true;
}

// A copy of either (the engine's update snapshot, engine.js): its text
async function readCopy(p) {
  const buf = await readPatiently(p);
  return buf.subarray(0, MAGIC.length).equals(MAGIC) ? open(buf) : buf.toString('utf8');
}

async function has(file) {
  return (await exists(file)) || (await exists(sealedOf(file)));
}

module.exports = { configure, edit, saveCopy, sealCopy, readText, readJson, readCopy, writeText, writeJson, unseal, seal, has, sealedOf, forTests: { MAGIC } };
