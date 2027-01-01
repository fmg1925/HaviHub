// Small filesystem helpers used across the main process.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { renameOver } = require('./gamefs');
const { throwIfCancelled } = require('./cancel');
const { UserError } = require('../../shared/usertext');

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function existsSync(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

async function isDir(p) {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function readJson(p, fallback = undefined) {
  try {
    const txt = await fsp.readFile(p, 'utf8');
    return JSON.parse(stripBom(txt));
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

function stripBom(s) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

// Lenient JSON parse: tolerates comments, trailing commas and control characters
// inside strings (some mod metadata files contain those).
function parseLenientJson(text) {
  text = stripBom(String(text));
  try {
    return JSON.parse(text);
  } catch {
    /* fall through */
  }
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (inStr) {
      if (c === '\\') {
        out += c + (n ?? '');
        i++;
        continue;
      }
      if (c === '"') inStr = false;
      if (c === '\n') {
        out += '\\n';
        continue;
      }
      if (c === '\r') continue;
      if (c === '\t') {
        out += '\\t';
        continue;
      }
      out += c;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += c;
  }
  out = out.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(out);
}

// ---- one thing at a time per file ----
// Two queues that never mix: 'write' (inside writeFileAtomic) and 'edit' (read,
// change and write, withFile). An edit may write; a write never waits for an edit.
const queues = new Map();
function inTurn(key, fn) {
  const run = (queues.get(key) || Promise.resolve()).then(fn, fn);
  const settled = run.catch(() => {});
  queues.set(key, settled);
  settled.then(() => queues.get(key) === settled && queues.delete(key));
  return run;
}
const fileKey = (p) => (process.platform === 'linux' ? path.resolve(p) : path.resolve(p).toLowerCase());
const withFile = (p, fn) => inTurn(`edit|${fileKey(p)}`, fn);

// not there (ENOTDIR: a file where one of its folders should be)
const isMissing = (e) => Boolean(e) && (e.code === 'ENOENT' || e.code === 'ENOTDIR');
const PASSING = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE', 'EAGAIN']);

// A file's contents. One that can't be read a moment (locked by an antivirus,
// or on Windows being replaced or deleted right then) is tried again, then thrown.
async function readPatiently(p, encoding) {
  for (let i = 0; ; i++) {
    try {
      return await fsp.readFile(p, encoding);
    } catch (e) {
      if (i >= 3 || !PASSING.has(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
}

// A file's text, or null when there is none
async function readTextOrNull(p) {
  try {
    return stripBom(await readPatiently(p, 'utf8'));
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

// The first whole JSON value of a text that has something after it: what two
// saves at once left (the new file, and the end of the old, longer one)
function firstJson(text) {
  let depth = 0;
  let str = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (str) {
      if (c === '\\') i++;
      else if (c === '"') str = false;
    } else if (c === '"') str = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) {
      try {
        return JSON.parse(text.slice(0, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// { state: 'missing' | 'ok' | 'damaged', value, text }: a damaged file may still
// have a value (firstJson). One that can't be read is an error.
async function readJsonState(p, parse = JSON.parse) {
  const text = await readTextOrNull(p);
  if (text === null) return { state: 'missing', value: undefined, text: '' };
  try {
    return { state: 'ok', value: parse(text), text };
  } catch {
    return { state: 'damaged', value: firstJson(text), text };
  }
}

// a copy of a damaged file next to it, before anything is written over it (the last 3 stay)
async function setAside(p) {
  const st = await fsp.stat(p).catch(() => null);
  if (!st || !st.size) return null;
  const to = `${p}.damaged-${new Date().toISOString().replace(/[-:.Z]/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
  try {
    await fsp.copyFile(p, to, fs.constants.COPYFILE_EXCL);
  } catch (e) {
    await fsp.rm(to, { force: true }).catch(() => {}); // (a full disk: half a copy is none)
    throw e;
  }
  // the one just made and the two before it, whatever the clock says
  const base = `${path.basename(p)}.damaged-`;
  const old = (await fsp.readdir(path.dirname(p)).catch(() => [])).filter((n) => n.startsWith(base) && n !== path.basename(to)).sort();
  for (const n of old.slice(0, -2)) await fsp.rm(path.join(path.dirname(p), n), { force: true }).catch(() => {});
  return to;
}

const tmpName = (p) => path.join(path.dirname(p), `.${path.basename(p).slice(0, 60)}.${crypto.randomBytes(6).toString('hex')}.tmp`);

// Atomic write: a new file next to it, renamed over it; writes to one file go
// in the order they were asked. data: text, bytes, or a function that gives
// them when its turn comes. durable: on the disk before it takes its name.
// mode: who may read it (0o600: only this person)
function writeFileAtomic(p, data, { durable = false, mode = 0o666 } = {}) {
  return inTurn(`write|${fileKey(p)}`, async () => {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    const tmp = tmpName(p);
    try {
      const fh = await fsp.open(tmp, 'wx', mode);
      try {
        await fh.writeFile(typeof data === 'function' ? data() : data);
        if (durable) await fh.sync();
      } finally {
        await fh.close();
      }
      try {
        await renameOver(tmp, p);
      } catch (e) {
        // Windows: held open all along by a program that lets it be written but not replaced
        if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        await fsp.copyFile(tmp, p);
      }
    } finally {
      await fsp.rm(tmp, { force: true }).catch(() => {});
    }
  });
}

// The same for the start (migrate.js), before anything else runs: no queue
function writeFileAtomicSync(p, data) {
  const tmp = tmpName(p);
  try {
    const fd = fs.openSync(tmp, 'wx');
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, p);
        break;
      } catch (e) {
        // Windows, as in renameOver: a file that is open a moment
        if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1));
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function writeJson(p, obj, indent = 4, opts) {
  await writeFileAtomic(p, JSON.stringify(obj, null, indent) + '\n', opts);
}

async function listDir(p) {
  try {
    return await fsp.readdir(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

// A folder's entries: none when it isn't there, but one that can't be read is
// an error (no permission, a disk that fails), never "empty". For the lists
// that a person reads; listDir for the rest, which goes on without.
async function readFolder(p) {
  try {
    return await fsp.readdir(p, { withFileTypes: true });
  } catch (e) {
    if (isMissing(e)) return [];
    throw new UserError('No se pudo leer {name}', { name: path.basename(p) }, { code: e.code });
  }
}

async function statSafe(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

async function dirSize(p) {
  let total = 0;
  const stack = [p];
  while (stack.length) {
    const cur = stack.pop();
    for (const ent of await listDir(cur)) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else {
        const st = await statSafe(full);
        if (st) total += st.size;
      }
    }
  }
  return total;
}

// All of a copy (a file or a folder) on the disk for sure: before the original
// goes, or a power cut a moment later would take both. An error: it isn't.
const CANT_SYNC = new Set(['EACCES', 'EPERM', 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOENT']);
async function onDisk(p) {
  const files = [];
  const look = async (f) => {
    const st = await fsp.lstat(f);
    if (st.isFile()) files.push(f);
    else if (st.isDirectory()) for (const n of await fsp.readdir(f)) await look(path.join(f, n));
  };
  await look(p);
  const one = async (f) => {
    // (Windows asks for a file open to write; a read-only one can't be)
    const fh = await fsp.open(f, 'r+').catch((e) => (CANT_SYNC.has(e.code) ? fsp.open(f, 'r').catch(() => null) : Promise.reject(e)));
    if (!fh) return;
    try {
      await fh.sync();
    } catch (e) {
      if (!CANT_SYNC.has(e.code)) throw e;
    } finally {
      await fh.close();
    }
  };
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (files.length) await one(files.pop());
  }));
}

async function copyDir(src, dest, filter) {
  await fsp.cp(src, dest, {
    recursive: true,
    errorOnExist: false,
    force: true,
    // a cancelled task stops copying at the next file
    filter: (s) => {
      throwIfCancelled();
      return filter ? filter(s) : true;
    },
  });
}

// Make a string safe to use as a folder/file name (similar to Prism's
// FS::DirNameFromString / RemoveInvalidFilenameChars).
function safeName(name, fallback = 'instance') {
  let s = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  // (cut without leaving half an emoji, which no file name can hold, and
  // without a dot or a space at the end, which Windows drops)
  if (s.length > 64) s = s.slice(0, 64);
  s = s.toWellFormed().replace(/\uFFFD+$/, '').replace(/[. ]+$/, '');
  // Windows' devices, also with an extension ("con.txt")
  const reserved = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$|clock\$)(\..*)?$/i;
  const device = reserved.exec(s);
  if (!s || (device && !device[2])) s = fallback;
  else if (device) s = `_${s}`.slice(0, 64);
  return s;
}

// One name of something inside a folder (a profile's id, a world's folder):
// not empty, not "..", not a path that leads anywhere else
function isChildName(name) {
  return typeof name === 'string' && !/^[. ]*$/.test(name) && !name.includes('\0') && path.basename(name) === name;
}

// (the profiles' folder also holds their groups' file, and a folder's name is
// a key in several lists: "constructor" and the like already are something there)
async function uniqueDirName(parent, base) {
  if (/^instgroups\.json$/i.test(base) || base in Object.prototype) base = `${base}_`;
  let candidate = base;
  let n = 1;
  // (lstat: a link that leads nowhere has the name too)
  while (await fsp.lstat(path.join(parent, candidate)).then(() => true, () => false)) {
    n++;
    candidate = `${base} (${n})`;
  }
  return candidate;
}

// The same, taken at once: the folder is made here, so two at a time get two
async function makeUniqueDir(parent, base) {
  await fsp.mkdir(parent, { recursive: true });
  for (;;) {
    const name = await uniqueDirName(parent, base);
    try {
      await fsp.mkdir(path.join(parent, name));
      return name;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// What a crash of Java or of the system leaves in the folder of a game, or a
// tool that looks into its memory: it has the account's session, and the names
// and folders of the computer. rel: the file's path in the game folder, with /
// (a "core" is only looked for at its top, where the system puts it)
const CRASH_DUMP = /(?:^|\/)(?:(?:hs_err|replay)_pid[^/]*|[^/]+\.(?:hprof|heapdump|jfr|m?dmp)(?:\.gz)?)$|^core(?:[.-](?=[^/]*\d)[^/]*)?$/i;
const isCrashDump = (rel) => CRASH_DUMP.test(rel);

module.exports = {
  onDisk,
  inTurn,
  withFile,
  isMissing,
  readPatiently,
  readTextOrNull,
  readJsonState,
  firstJson,
  setAside,
  writeFileAtomicSync,
  makeUniqueDir,
  exists,
  existsSync,
  isDir,
  readJson,
  parseLenientJson,
  writeFileAtomic,
  writeJson,
  listDir,
  readFolder,
  statSafe,
  dirSize,
  copyDir,
  safeName,
  uniqueDirName,
  isChildName,
  isInside,
  isCrashDump,
  stripBom,
};
