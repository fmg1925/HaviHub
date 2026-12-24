// Zip helpers built on yauzl (read) and yazl (write).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const yauzl = require('yauzl');
const yazl = require('yazl');
const { Readable } = require('node:stream');
const gamefs = require('./gamefs');
const { UserError } = require('../../shared/usertext');
const { safeRelPath, assertInside, isPlainFileName, tomlFileName } = require('./safepath');

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: false, decodeStrings: true }, (err, zip) => {
      if (err) reject(err);
      else resolve(zip);
    });
  });
}

function readEntryBuffer(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  });
}

function streamEntryTo(zip, entry, target) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const ws = fs.createWriteStream(target);
      stream.pipe(ws);
      ws.on('finish', resolve);
      ws.on('error', reject);
      stream.on('error', reject);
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
      zip.on('error', reject);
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
async function needRoom(dest, total) {
  let dir = dest;
  let disk = null;
  while (!(disk = await fsp.statfs(dir).catch(() => null)) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  // (some network drives don't say how big they are: 0)
  if (disk && disk.blocks > 0 && total > disk.bavail * disk.bsize) throw new UserError('No hay espacio suficiente en el disco para extraer ese archivo.');
}

// Extract entries whose name starts with `prefix` into destDir (prefix stripped).
// accept(rel), if given, decides file by file (it may be async).
async function extractPrefix(file, prefix, destDir, { onFile, accept } = {}) {
  const root = path.resolve(destDir);
  await checkRoom(file, prefix, root);
  let count = 0;
  await walk(file, async (entry, h) => {
    if (!entry.fileName.startsWith(prefix)) return;
    const raw = entry.fileName.slice(prefix.length);
    if (!raw) return;
    // zip-slip guard: ../, absolute, drive and UNC paths, device names and links
    const rel = safeRelPath(raw);
    if (!rel) return;
    const target = path.join(root, ...rel.split('/'));
    try {
      await assertInside(root, target);
    } catch {
      return;
    }
    if (/[/\\]$/.test(entry.fileName)) {
      await fsp.mkdir(target, { recursive: true });
      return;
    }
    if (accept && !(await accept(rel))) return;
    // metadata (.index/*.pw.toml) must name a file of its own folder
    if (/\.pw\.toml$/i.test(rel)) {
      if (entry.uncompressedSize > 256 * 1024) return;
      const buf = await h.read();
      const fn = tomlFileName(buf.toString('utf8'));
      if (fn !== null && !isPlainFileName(fn)) return;
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await assertInside(root, target);
      await fsp.writeFile(target, buf);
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
// the game folder) in the meantime, it goes in empty.
function writeZip(dest, items) {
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
            .then((o) => cb(null, heard(o ? o.fh.createReadStream() : Readable.from([]))))
            .catch((e) => cb(e));
        });
      } else zip.addFile(it.abs, it.name);
    }
    zip.end();
    // never written through a link left where the zip goes
    const ws = fs.createWriteStream(dest, { flags: fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0) });
    zip.outputStream.pipe(ws);
    ws.on('close', resolve);
    ws.on('error', reject);
    zip.outputStream.on('error', reject);
    zip.on('error', (e) => {
      ws.destroy();
      reject(e);
    });
  });
}

// Recursively collect files under dir as zip items (names relative to dir).
// Links are left out (they are not followed). root: the game folder `dir`
// is in, when it is in one: then `dir` itself must be a real folder inside
// it, and the files are read through gamefs (see writeZip).
async function collectFiles(dir, prefix = '', exclude = () => false, root = null) {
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
    } catch {
      continue;
    }
    for (const e of ents) {
      const abs = path.join(cur, e.name);
      const rel = path.relative(dir, abs).split(path.sep).join('/');
      if (exclude(rel, e)) continue;
      if (e.isDirectory()) stack.push(abs);
      else if (e.isFile()) items.push(root ? { abs, name: prefix + rel, root } : { abs, name: prefix + rel });
    }
  }
  return items;
}

module.exports = { openZip, walk, listEntries, readEntries, readEntry, extractPrefix, writeZip, collectFiles, needRoom };
