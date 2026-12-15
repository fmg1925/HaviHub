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
const { parseLenientJson } = require('../util/fsx');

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

async function exists(p) {
  return Boolean(await fsp.lstat(p).catch(() => null));
}

async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(tmp, data, { mode: 0o600, flag: 'wx' });
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

function open(buf) {
  if (!crypt) throw Object.assign(new Error('the accounts are encrypted and this computer cannot open them now'), { code: 'SEALED' });
  if (buf.length < MAGIC.length || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw Object.assign(new Error('not an encrypted accounts file'), { code: 'SEALED' });
  return crypt.decrypt(buf.subarray(MAGIC.length));
}

const close = (text) => Buffer.concat([MAGIC, crypt.encrypt(text)]);

// The file's text: the plain one when it is there, else the encrypted one
// (ENOENT when there are none)
async function readText(file) {
  try {
    return await fsp.readFile(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return open(await fsp.readFile(sealedOf(file)));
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
function writeText(file, text) {
  return serial(async () => {
    if (!(await exists(file)) && sealing(file)) {
      await writeAtomic(sealedOf(file), close(text));
      return;
    }
    await writeAtomic(file, text);
    // (a plain file is the newer one: an encrypted copy left would be older)
  });
}

const writeJson = (file, obj, indent = 4) => writeText(file, `${JSON.stringify(obj, null, indent)}\n`);

// Before the engine starts: the plain file, from the encrypted one
const unseal = (file) => serial(() => unsealNow(file));

async function unsealNow(file) {
  if (await exists(file)) return false;
  const sealed = sealedOf(file);
  if (!(await exists(sealed))) return false;
  const text = open(await fsp.readFile(sealed));
  await writeAtomic(file, text);
  return true;
}

// When no engine is open: the plain file encrypted, checked, and removed.
// When this file isn't kept encrypted (the setting off, no protection, not
// Havi Hub's folder), the encrypted one goes back to plain instead.
const seal = (file) => serial(() => sealNow(file));

async function sealNow(file) {
  if (!sealing(file)) {
    if (crypt) await unsealNow(file).catch(() => {});
    if ((await exists(file)) && (await exists(sealedOf(file)))) await fsp.rm(sealedOf(file), { force: true });
    return false;
  }
  if (!(await exists(file))) return false;
  const text = await fsp.readFile(file, 'utf8');
  const box = close(text);
  // (never removed unless the encrypted copy opens to the same text)
  if (open(box) !== text) throw new Error('the encrypted accounts did not read back');
  await writeAtomic(sealedOf(file), box);
  await fsp.rm(file, { force: true });
  return true;
}

// A copy of either (the engine's update snapshot, engine.js): its text
async function readCopy(p) {
  const buf = await fsp.readFile(p);
  return buf.subarray(0, MAGIC.length).equals(MAGIC) ? open(buf) : buf.toString('utf8');
}

async function has(file) {
  return (await exists(file)) || (await exists(sealedOf(file)));
}

module.exports = { configure, readText, readJson, readCopy, writeText, writeJson, unseal, seal, has, sealedOf, forTests: { MAGIC } };
