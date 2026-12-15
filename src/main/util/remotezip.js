// A zip on a server, read without downloading it: its list of files and the
// few of them wanted, through HTTP range requests (a modpack's index is some
// kilobytes; the whole pack, with its extra files, can be a hundred
// megabytes). Only for a server that answers ranges (206); otherwise it
// fails with code NO_RANGES, and the caller downloads the file instead.
const { Readable, PassThrough } = require('node:stream');
const yauzl = require('yauzl');
const http = require('./http');

function noRanges(url) {
  const e = new Error(`the server does not send parts of ${url}`);
  e.code = 'NO_RANGES';
  return e;
}

// bytes [start, end) of url, as a stream
async function range(url, start, end) {
  const res = await http.request(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (res.status !== 206) {
    if (res.body) res.body.cancel().catch(() => {});
    throw noRanges(url);
  }
  return Readable.fromWeb(res.body);
}

// The file's size, from the answer to a range of one byte
async function sizeOf(url) {
  const res = await http.request(url, { headers: { Range: 'bytes=0-0' } });
  if (res.body) await res.body.cancel().catch(() => {});
  const m = res.status === 206 ? /\/(\d+)$/.exec(res.headers.get('content-range') || '') : null;
  if (!m) throw noRanges(url);
  return Number(m[1]);
}

// Reads by blocks, each asked for once: the zip library reads the list of
// files entry by entry, a few dozen bytes at a time (a request each, for a
// pack of 4000 files, would be minutes)
const BLOCK = 512 * 1024;

class HttpReader extends yauzl.RandomAccessReader {
  constructor(url, size) {
    super();
    this.url = url;
    this.size = size;
    this.blocks = new Map();
  }

  block(i) {
    if (!this.blocks.has(i)) {
      const start = i * BLOCK;
      const end = Math.min(this.size, start + BLOCK);
      const got = range(this.url, start, end).then(async (s) => {
        const parts = [];
        for await (const c of s) parts.push(c);
        return Buffer.concat(parts);
      });
      got.catch(() => this.blocks.delete(i));
      this.blocks.set(i, got);
    }
    return this.blocks.get(i);
  }

  async bytes(start, end) {
    const parts = [];
    for (let i = Math.floor(start / BLOCK); i * BLOCK < end; i++) {
      const b = await this.block(i);
      const from = Math.max(start - i * BLOCK, 0);
      const to = Math.min(end - i * BLOCK, b.length);
      parts.push(b.subarray(from, to));
    }
    return Buffer.concat(parts);
  }

  _readStreamForRange(start, end) {
    const out = new PassThrough();
    this.bytes(start, end).then(
      (b) => out.end(b),
      (e) => out.destroy(e),
    );
    return out;
  }
}

function readAll(zip, entry, maxSize) {
  return new Promise((resolve, reject) => {
    if (entry.uncompressedSize > maxSize) return reject(new Error(`${entry.fileName} is too big`));
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const parts = [];
      let n = 0;
      stream.on('data', (d) => {
        n += d.length;
        if (n > maxSize) stream.destroy(new Error(`${entry.fileName} is too big`));
        else parts.push(d);
      });
      stream.on('end', () => resolve(Buffer.concat(parts)));
      stream.on('error', reject);
    });
  });
}

// { names: every file in it, files: { name: Buffer } for the wanted ones it has }
async function readRemoteZip(url, wanted = [], { maxSize = 16 * 1024 * 1024 } = {}) {
  const size = await sizeOf(url);
  const reader = new HttpReader(url, size);
  const zip = await new Promise((resolve, reject) =>
    yauzl.fromRandomAccessReader(reader, size, { lazyEntries: true, autoClose: false, decodeStrings: true, strictFileNames: false }, (err, z) => (err ? reject(err) : resolve(z))),
  );
  try {
    const names = [];
    const files = {};
    await new Promise((resolve, reject) => {
      zip.on('entry', (entry) => {
        names.push(entry.fileName);
        if (!wanted.includes(entry.fileName)) return zip.readEntry();
        readAll(zip, entry, maxSize).then((b) => {
          files[entry.fileName] = b;
          zip.readEntry();
        }, reject);
      });
      zip.on('end', resolve);
      zip.on('error', reject);
      zip.readEntry();
    });
    return { names, files };
  } finally {
    zip.close();
  }
}

module.exports = { readRemoteZip };
