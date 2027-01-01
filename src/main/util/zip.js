// Zip helpers built on yauzl (read) and yazl (write).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const yauzl = require('yauzl');
const yazl = require('yazl');
const { Readable } = require('node:stream');
const gamefs = require('./gamefs');
const { throwIfCancelled, currentSignal, cancelledError } = require('./cancel');
const { UserError } = require('../../shared/usertext');
const { safeRelPath, assertInside, isPlainFileName, tomlFileName } = require('./safepath');

// yauzl's and zlib's errors about what the file holds (they have no code of
// the system's): cut short, half downloaded, or not a zip at all
const told = (e) => ((e && e.code && !/^Z_/.test(e.code)) || e instanceof UserError ? e : new UserError('El archivo está dañado o incompleto. Descárgalo de nuevo.', undefined, { code: 'DAMAGED_ZIP' }));

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: false, decodeStrings: true }, (err, zip) => {
      if (err) reject(told(err));
      else resolve(zip);
    });
  });
}

function readEntryBuffer(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(told(err));
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', (e) => reject(told(e)));
    });
  });
}

// A file that is there is never written into (it can be a hard link to the
// shared store, contentStore.js): a new one, renamed over it
async function placeNew(target, write) {
  try {
    return await write(target);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const tmp = path.join(path.dirname(target), `.havihub-${crypto.randomBytes(8).toString('hex')}.tmp`);
  try {
    await write(tmp);
    await gamefs.renameOver(tmp, target);
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}

const streamEntryTo = (zip, entry, target) => placeNew(target, (to) => streamNew(zip, entry, to));
function streamNew(zip, entry, target) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(told(err));
      const ws = fs.createWriteStream(target, { flags: 'wx' });
      let made = false;
      ws.on('open', () => (made = true));
      stream.pipe(ws);
      ws.on('close', resolve);
      let failed = false;
      const fail = (e) => {
        if (failed) return;
        failed = true;
        stream.destroy();
        // (half a file, when it is one made here, doesn't stay)
        const end = () => (made ? fsp.rm(target, { force: true }).catch(() => {}) : Promise.resolve()).then(() => reject(told(e)));
        ws.removeListener('close', resolve);
        if (ws.closed) end();
        else ws.once('close', end);
        ws.destroy();
      };
      ws.on('error', fail);
      stream.on('error', fail);
    });
  });
}

// Iterate entries sequentially. visitor(entry, helpers) may return true to stop.
// helpers.read() -> Buffer, helpers.extractTo(path)
async function walk(file, visitor) {
  const zip = await openZip(file);
  try {
    await new Promise((resolve, reject) => {
      zip.on('entry', async (entry) => {
        try {
          const stop = await visitor(entry, {
            read: () => readEntryBuffer(zip, entry),
            extractTo: (target) => streamEntryTo(zip, entry, target),
          });
          if (stop === true) {
            resolve();
            return;
          }
          zip.readEntry();
        } catch (e) {
          reject(e);
        }
      });
      zip.on('end', resolve);
      zip.on('error', (e) => reject(told(e)));
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

async function listEntries(file) {
  const names = [];
  await walk(file, (e) => {
    names.push(e.fileName);
  });
  return names;
}

// Read a set of entries by name (case-insensitive). Returns Map(name -> Buffer).
async function readEntries(file, wanted, { maxSize = 16 * 1024 * 1024 } = {}) {
  const want = new Map(wanted.map((w) => [w.toLowerCase(), w]));
  const out = new Map();
  await walk(file, async (entry, h) => {
    const key = want.get(entry.fileName.toLowerCase());
    if (key && entry.uncompressedSize <= maxSize) {
      out.set(key, await h.read());
      want.delete(entry.fileName.toLowerCase());
    }
    return want.size === 0;
  });
  return out;
}

async function readEntry(file, name, opts) {
  const m = await readEntries(file, [name], opts);
  return m.get(name) || null;
}

// Before taking anything out: what it says it holds (yauzl stops an entry that
// holds more than it says) must fit on the disk, and not be a "zip bomb", a
// small file that becomes a huge one. Worlds and mods are compressed already:
// they grow a few times, never two hundred.
const BOMB_BYTES = 2 * 1024 ** 3;
const BOMB_RATIO = 200;
async function checkRoom(file, prefix, dest) {
  let total = 0;
  await walk(file, (e) => {
    if (e.fileName.startsWith(prefix)) total += e.uncompressedSize;
  });
  const { size } = await fsp.stat(file);
  if (total > BOMB_BYTES && total > size * BOMB_RATIO) throw new UserError('Ese archivo no es seguro: ocupa muchísimo más de lo que dice. No se abrió.');
  await needRoom(dest, total);
}

// `total` more bytes fit on the disk where `dest` is
async function needRoom(dest, total, { copying = false } = {}) {
  let dir = dest;
  let disk = null;
  while (!(disk = await fsp.statfs(dir).catch(() => null)) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  // (some network drives don't say how big they are: 0)
  if (!disk || !(disk.blocks > 0) || total <= disk.bavail * disk.bsize) return;
  throw copying ? new UserError('No hay espacio suficiente en el disco para copiar el perfil.') : new UserError('No hay espacio suficiente en el disco para descomprimir ese archivo.');
}

// Extract entries whose name starts with `prefix` into destDir (prefix stripped).
// accept(rel), if given, decides file by file (it may be async); a text it
// gives is the path the file goes in with, instead of its own. onSkip(name): a
// file that stays out for its name (one Windows would refuse, or a trap).
async function extractPrefix(file, prefix, destDir, { onFile, accept, onSkip } = {}) {
  const root = path.resolve(destDir);
  await checkRoom(file, prefix, root);
  let count = 0;
  await walk(file, async (entry, h) => {
    throwIfCancelled();
    if (!entry.fileName.startsWith(prefix)) return;
    const raw = entry.fileName.slice(prefix.length);
    if (!raw) return;
    // zip-slip guard: ../, absolute, drive and UNC paths, device names and links
    const rel = safeRelPath(raw);
    if (!rel) {
      if (onSkip && !/[/\\]$/.test(raw)) onSkip(raw);
      return;
    }
    let target = path.join(root, ...rel.split('/'));
    try {
      await assertInside(root, target);
    } catch {
      return;
    }
    if (/[/\\]$/.test(entry.fileName)) {
      await fsp.mkdir(target, { recursive: true });
      return;
    }
    const as = accept ? await accept(rel) : true;
    if (!as) return;
    // (looked at again below, before anything is written)
    if (typeof as === 'string') target = path.join(root, ...as.split('/'));
    // metadata (.index/*.pw.toml) must name a file of its own folder
    if (/\.pw\.toml$/i.test(rel)) {
      if (entry.uncompressedSize > 256 * 1024) return;
      const buf = await h.read();
      if (!isPlainFileName(tomlFileName(buf.toString('utf8')))) return;
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await assertInside(root, target);
      await placeNew(target, (to) => fsp.writeFile(to, buf, { flag: 'wx' }));
      count++;
      if (onFile) onFile(rel);
      return;
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await assertInside(root, target);
    await h.extractTo(target);
    count++;
    if (onFile) onFile(rel);
  });
  return count;
}

// Create a zip from items: { abs, name } (file on disk), { name, buffer }, { name, dir: true },
// { name, stream } (a function that opens one).
// A file with `root` (the game folder it comes from) is read through
// util/gamefs.js: if it became a link (or anything but a plain file inside
// the game folder) in the meantime, it goes in empty. With `strict` (copies
// that must have everything), one that is there and can't be read is an error.
// Written beside its place and put in it once it is whole: what was there (the
// person's earlier export) stays if this one fails or is cancelled.
async function writeZip(dest, items) {
  const part = path.join(path.dirname(dest), `.havihub-${crypto.randomBytes(8).toString('hex')}.part`);
  try {
    await writeNewZip(part, items);
    throwIfCancelled();
    await gamefs.renameOver(part, dest);
  } catch (e) {
    if (e && ['ENOSPC', 'EDQUOT'].includes(e.code)) throw new UserError('No queda espacio en el disco. Libera un poco y vuelve a intentarlo.', undefined, { code: e.code });
    throw e;
  } finally {
    await fsp.rm(part, { force: true }).catch(() => {});
  }
}

function writeNewZip(dest, items) {
  const signal = currentSignal();
  let stop;
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    // (yazl doesn't listen to a file that fails while it is read)
    const heard = (stream) => stream.on('error', (e) => zip.emit('error', e));
    for (const it of items) {
      if (it.buffer) zip.addBuffer(it.buffer, it.name);
      else if (it.dir) zip.addEmptyDirectory(it.name);
      else if (it.stream) zip.addReadStreamLazy(it.name, {}, (cb) => cb(null, heard(it.stream())));
      else if (it.root) {
        zip.addReadStreamLazy(it.name, {}, (cb) => {
          gamefs
            .openRead(it.root, it.abs)
            .then(async (o) => {
              if (!o && it.strict && (await gamefs.stillThere(it.root, it.abs))) throw unreadable(it.name);
              cb(null, heard(o ? o.fh.createReadStream() : Readable.from([])));
            })
            .catch((e) => cb(e));
        });
      } else zip.addFile(it.abs, it.name);
    }
    zip.end();
    const ws = fs.createWriteStream(dest, { flags: 'wx' });
    zip.outputStream.pipe(ws);
    // (told once the file is closed: Windows doesn't delete one that is open)
    let failed = null;
    ws.on('close', () => (failed ? reject(failed) : resolve()));
    const fail = (e) => {
      failed = failed || e;
      if (ws.closed) reject(failed);
      else ws.destroy();
    };
    ws.on('error', fail);
    zip.outputStream.on('error', fail);
    zip.on('error', fail);
    stop = () => fail(cancelledError());
    if (signal && signal.aborted) stop();
    else if (signal) signal.addEventListener('abort', stop, { once: true });
  }).finally(() => signal && signal.removeEventListener('abort', stop));
}

const unreadable = (name) => new UserError('No se pudo leer {name}', { name }, { code: 'UNREADABLE' });

// Recursively collect files under dir as zip items (names relative to dir).
// Links are left out (they are not followed). root: the game folder `dir`
// is in, when it is in one: then `dir` itself must be a real folder inside
// it, and the files are read through gamefs (see writeZip).
// strict: a folder that can't be read is an error, not one with nothing.
async function collectFiles(dir, prefix = '', exclude = () => false, root = null, { strict = false } = {}) {
  const items = [];
  if (root) {
    const st = await fsp.lstat(dir).catch(() => null);
    if (!st || !st.isDirectory() || !(await gamefs.safeDir(root, dir))) return items;
  }
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let ents = [];
    try {
      ents = await fsp.readdir(cur, { withFileTypes: true });
    } catch (e) {
      // (gone meanwhile: the game's temporary folders)
      if (strict && e.code !== 'ENOENT') throw unreadable(path.relative(dir, cur) || path.basename(dir));
      continue;
    }
    for (const e of ents) {
      const abs = path.join(cur, e.name);
      const rel = path.relative(dir, abs).split(path.sep).join('/');
      if (exclude(rel, e)) continue;
      // (a name whose bytes are not text can't be asked for again)
      if (strict && e.name.includes('\uFFFD') && !(await fsp.lstat(abs).catch(() => null))) throw unreadable(rel);
      if (e.isDirectory()) stack.push(abs);
      else if (e.isFile()) items.push({ abs, name: prefix + rel, ...(root ? { root } : {}), ...(strict ? { strict } : {}) });
    }
  }
  return items;
}

module.exports = { openZip, walk, listEntries, readEntries, readEntry, extractPrefix, writeZip, collectFiles, needRoom };
