// The pictures Havi Hub is given: a profile's, a group's, a skin. Someone can
// choose an empty file, one that was cut half way or a program renamed to
// .png, so what is kept is read first:
//   - it has to be a PNG, JPG, WebP or GIF from its first bytes to its last,
//     whatever its name says;
//   - what follows the picture's end, and the texts inside a PNG, are left
//     out: a picture is saved, never something carried along with it;
//   - and its size is known before anything decodes it: a file of 30 KB can
//     say it is 16000x16000 and take 1 GB of memory (a "decompression bomb").
const zlib = require('node:zlib');
const { UserError } = require('../../shared/usertext');
const { openPlain } = require('./gamefs');

const MAX_SIDE = 16384;
const MAX_PIXELS = 8192 * 8192; // the biggest square the image window saves
const MAX_BYTES = 256 * 1024 * 1024;

const PNG_SIGN = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// the parts of a PNG that draw it (animated ones included); the rest is text and data of other programs
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  if (zlib.crc32) return zlib.crc32(buf);
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Each reader returns { ext, width, height, data } or null when the picture isn't whole.
function readPng(buf) {
  if (buf.length < 57 || !buf.subarray(0, 8).equals(PNG_SIGN)) return null;
  const parts = [PNG_SIGN];
  let width = 0;
  let height = 0;
  let pixels = false;
  for (let p = 8; p + 12 <= buf.length; ) {
    const len = buf.readUInt32BE(p);
    const end = p + 12 + len;
    if (end > buf.length) return null;
    const type = buf.toString('latin1', p + 4, p + 8);
    // one header, the first: with another, each program takes its own size
    if (p === 8 ? type !== 'IHDR' || len !== 13 : type === 'IHDR') return null;
    if (PNG_KEEP.has(type)) {
      if (crc32(buf.subarray(p + 4, end - 4)) !== buf.readUInt32BE(end - 4)) return null;
      parts.push(buf.subarray(p, end));
    }
    if (type === 'IHDR') {
      width = buf.readUInt32BE(p + 8);
      height = buf.readUInt32BE(p + 12);
    } else if (type === 'IDAT') pixels = true;
    else if (type === 'IEND') return pixels ? { ext: 'png', width, height, data: Buffer.concat(parts) } : null;
    p = end;
  }
  return null;
}

function readJpg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let size = null;
  let scan = false;
  let p = 2;
  while (p + 1 < buf.length) {
    if (buf[p] !== 0xff) {
      p++; // the picture's own data
      continue;
    }
    const m = buf[p + 1];
    if (m === 0xff) p++;
    else if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) p += 2;
    else if (m === 0xd9) return size && scan ? { ext: 'jpg', ...size, data: buf.subarray(0, p + 2) } : null;
    else {
      if (p + 4 > buf.length) break;
      const len = buf.readUInt16BE(p + 2);
      if (len < 2 || p + 2 + len > buf.length) break;
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m) && len >= 8) {
        if (size) return null; // (one size, as in readPng)
        size = { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7) };
      }
      if (m === 0xda) scan = true;
      p += 2 + len;
    }
  }
  // some programs leave out the end mark: every viewer shows those
  return size && scan ? { ext: 'jpg', ...size, data: buf } : null;
}

function readGif(buf) {
  if (buf.length < 14 || !/^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return null;
  const size = { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  const table = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  // a run of blocks, each with its length first, up to an empty one
  const blocks = (at) => {
    let p = at;
    while (p < buf.length && buf[p]) p += buf[p] + 1;
    return p + 1;
  };
  let frames = 0;
  let p = 13 + table(buf[10]);
  while (p < buf.length) {
    if (buf[p] === 0x3b) return frames ? { ext: 'gif', ...size, data: buf.subarray(0, p + 1) } : null;
    if (buf[p] === 0x21) p = blocks(p + 2);
    else if (buf[p] === 0x2c && p + 10 < buf.length) {
      p = blocks(p + 11 + table(buf[p + 9]));
      if (p > buf.length) return null;
      frames++;
    } else return null;
  }
  return frames ? { ext: 'gif', ...size, data: buf } : null;
}

function readWebp(buf) {
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return null;
  const end = buf.readUInt32LE(4) + 8;
  if (end < 30 || end > buf.length) return null;
  const kind = buf.toString('latin1', 12, 16);
  let size = null;
  if (kind === 'VP8X') size = { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  else if (kind === 'VP8L' && buf[20] === 0x2f) {
    const b = buf.readUInt32LE(21);
    size = { width: (b & 0x3fff) + 1, height: ((b >>> 14) & 0x3fff) + 1 };
  } else if (kind === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) size = { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  return size && { ext: 'webp', ...size, data: buf.subarray(0, end) };
}

const READERS = [readPng, readJpg, readWebp, readGif];

// A picture to keep: { ext, width, height, data }, or an error that says what is wrong with it
function readImage(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!buf.length) throw new UserError('Esa imagen está vacía. Elige otra.');
  if (buf.length > MAX_BYTES) throw new UserError('Esa imagen es demasiado grande. Elige una más pequeña.');
  let img = null;
  for (const read of READERS) if ((img = read(buf))) break;
  if (!img || !img.width || !img.height) throw new UserError('Ese archivo no es una imagen o está dañado. Usa un PNG, JPG, WebP o GIF.');
  if (img.width > MAX_SIDE || img.height > MAX_SIDE || img.width * img.height > MAX_PIXELS) throw new UserError('Esa imagen es demasiado grande. Elige una más pequeña.');
  return img;
}

// A small PNG (a skin) whose pixels are all there, not only its header
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function wholePng(data) {
  const w = data.readUInt32BE(16);
  const h = data.readUInt32BE(20);
  const bits = data[24] * (CHANNELS[data[25]] || 0);
  if (!bits) return false;
  const idat = [];
  for (let p = 8; p + 12 <= data.length; p += 12 + data.readUInt32BE(p)) if (data.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(data.subarray(p + 8, p + 8 + data.readUInt32BE(p)));
  const need = (Math.ceil((w * bits) / 8) + 1) * h; // (an interlaced one takes a little more)
  try {
    return zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: need * 2 + 1024 }).length >= need;
  } catch {
    return false;
  }
}

// ---- before decoding a file here, in the main process ----
// Its size from its header, without reading it whole; null: not a picture this knows
async function sizeOf(file) {
  const o = await openPlain(file);
  if (!o) return null;
  try {
    const buf = Buffer.alloc(Math.min(o.st.size, 1024 * 1024));
    const { bytesRead } = await o.fh.read(buf, 0, buf.length, 0);
    return headerSize(buf.subarray(0, bytesRead), o.st.size);
  } catch {
    return null;
  } finally {
    await o.fh.close().catch(() => {});
  }
}

function headerSize(buf, bytes = buf.length) {
  let size = null;
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) size = { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  else if (buf.length >= 10 && buf.toString('latin1', 0, 4) === 'GIF8') size = { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  else if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let p = 2; p + 9 <= buf.length && buf[p] === 0xff; ) {
      const m = buf[p + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
        size = { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7) };
        break;
      }
      p += m === 0xff ? 1 : 2 + buf.readUInt16BE(p + 2);
    }
  }
  return size && { ...size, bytes };
}

// Whether decoding it is safe. A huge screenshot is (a game can take one of
// 16K), and its file is big too; a bomb is a small file with a huge size.
function safeToDecode(size) {
  if (!size) return false;
  const pixels = size.width * size.height;
  if (!pixels) return false;
  return pixels <= MAX_PIXELS || (pixels <= MAX_SIDE * MAX_SIDE && size.bytes * 100 >= pixels);
}

module.exports = { readImage, wholePng, sizeOf, headerSize, safeToDecode, MAX_BYTES, MAX_PIXELS, MAX_SIDE };
