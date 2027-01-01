// Small JPEG previews of screenshots for the gallery, cached on disk by file
// path + date + size. Windows and macOS give us the system's own thumbnail
// (fast, off the main thread); elsewhere the image is decoded and scaled here,
// one at a time so a burst of requests never blocks the app for long.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { UserError } = require('../shared/usertext');
const { sizeOf, safeToDecode, MAX_PIXELS } = require('./util/image');
const { openPlain } = require('./util/gamefs');
const { writeFileAtomic, listDir } = require('./util/fsx');

// decoded whole here, in the main process, only up to this many pixels
// (four bytes each); the page shows a bigger one from its file
const fits = (size) => safeToDecode(size) && size.width * size.height <= MAX_PIXELS;

const SHOT = 480; // the width of a screenshot's preview

class Thumbs {
  constructor(cacheDir, nativeImage) {
    this.dir = cacheDir;
    this.nativeImage = nativeImage;
    this.inflight = new Map();
    this.queue = Promise.resolve();
  }

  // where the preview of a file as it is now (st) is kept
  cached(file, st, size, ext) {
    const key = crypto.createHash('sha1').update(`${file}|${Math.round(st.mtimeMs)}|${st.size}|${size}`).digest('hex');
    return { key, out: path.join(this.dir, key.slice(0, 2), `${key}.${ext}`) };
  }

  // a screenshot that was deleted (st: what it was): its preview goes too
  async forget(file, st) {
    await fsp.rm(this.cached(file, st, SHOT, 'jpg').out, { force: true }).catch(() => {});
  }

  // The old previews go, and the oldest beyond maxBytes: any that is needed
  // again is made again
  async prune({ maxBytes = 200 * 1024 * 1024, maxAge = 60 * 24 * 3600 * 1000 } = {}) {
    const all = [];
    for (const d of await listDir(this.dir)) {
      if (!d.isDirectory() || !/^[0-9a-f]{2}$/.test(d.name)) continue;
      for (const e of await listDir(path.join(this.dir, d.name))) {
        if (!e.isFile() || !/\.(jpg|png)$/.test(e.name)) continue;
        const file = path.join(this.dir, d.name, e.name);
        const st = await fsp.stat(file).catch(() => null);
        if (st) all.push({ file, at: st.mtimeMs, size: st.size });
      }
    }
    all.sort((a, b) => b.at - a.at);
    let bytes = 0;
    for (const f of all) {
      bytes += f.size;
      if (bytes > maxBytes || Date.now() - f.at > maxAge) await fsp.rm(f.file, { force: true }).catch(() => {});
    }
  }

  async get(file, width = SHOT) {
    const st = await fsp.stat(file);
    const { key, out } = this.cached(file, st, width, 'jpg');
    try {
      return await fsp.readFile(out);
    } catch {
      // not cached yet
    }
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = this.make(file, out, width).finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  // A smaller PNG of an instance's picture (transparency kept), no bigger than
  // `max` on its long side. Resolves to null when the file is already that
  // small or is not something we can scale (GIF, WebP…): serve it as it is.
  async scaled(file, max) {
    const st = await fsp.stat(file);
    const { key, out } = this.cached(file, st, `s${max}`, 'png');
    if (!this.asIs) this.asIs = new Set();
    if (this.asIs.has(key)) return null;
    try {
      return await fsp.readFile(out);
    } catch {
      // not cached yet
    }
    if (this.inflight.has(key)) return this.inflight.get(key);
    const decode = () =>
      new Promise((resolve) =>
        setImmediate(() => {
          try {
            const full = this.nativeImage.createFromPath(file);
            if (full.isEmpty()) return resolve(null);
            const { width: w, height: h } = full.getSize();
            if (Math.max(w, h) <= max) return resolve(null);
            const small = w >= h ? full.resize({ width: max, quality: 'best' }) : full.resize({ height: max, quality: 'best' });
            resolve(small.isEmpty() ? null : small.toPNG());
          } catch {
            resolve(null);
          }
        }),
      );
    const job = (async () => {
      // (a small file that says it is huge would fill the memory: the page
      // gets it as it is, and its own process decides)
      let buf = null;
      if (fits(await sizeOf(file))) {
        this.queue = this.queue.then(decode, decode);
        buf = await this.queue;
      }
      if (!buf) {
        if (this.asIs.size > 2000) this.asIs.clear();
        this.asIs.add(key);
        return null;
      }
      await writeFileAtomic(out, buf).catch(() => {});
      return buf;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  async make(file, out, width) {
    const size = await sizeOf(file);
    if (!safeToDecode(size)) throw new UserError('No se pudo leer esa imagen. Prueba con otra.');
    let img = null;
    if (process.platform === 'win32' || process.platform === 'darwin') {
      try {
        img = await this.nativeImage.createThumbnailFromPath(file, { width, height: Math.round((width * 9) / 16) });
      } catch {
        img = null;
      }
    }
    if (!img || img.isEmpty()) {
      if (!fits(size)) throw new UserError('No se pudo leer esa imagen. Prueba con otra.');
      const decode = () =>
        new Promise((resolve) =>
          setImmediate(() => {
            const full = this.nativeImage.createFromPath(file);
            if (full.isEmpty()) return resolve(null);
            const { width: w } = full.getSize();
            resolve(w > width ? full.resize({ width, quality: 'good' }) : full);
          }),
        );
      this.queue = this.queue.then(decode, decode);
      img = await this.queue;
    }
    if (!img || img.isEmpty()) throw new UserError('No se pudo leer esa imagen. Prueba con otra.');
    const buf = img.toJPEG(84);
    await writeFileAtomic(out, buf).catch(() => {});
    return buf;
  }
}

// Width and height from a PNG header (Minecraft saves its screenshots as PNG)
async function pngSize(file) {
  const o = await openPlain(file);
  if (!o) return null;
  try {
    const b = Buffer.alloc(24);
    await o.fh.read(b, 0, 24, 0);
    if (b.readUInt32BE(0) !== 0x89504e47) return null;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  } catch {
    return null;
  } finally {
    await o.fh.close().catch(() => {});
  }
}

function thumbUrl(absPath, version) {
  return `havihub://thumb/${encodeURIComponent(absPath)}${version ? `?v=${Math.round(version)}` : ''}`;
}

module.exports = { Thumbs, pngSize, thumbUrl };
