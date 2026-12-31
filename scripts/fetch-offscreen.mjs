// Gets build/helper/qoffscreen.dll: Qt's own plugin to work without a screen,
// of the very build of Qt that the game engine brings (src/main/prism/offscreen.js),
// signed by The Qt Company. Prism Launcher's package leaves it out, and Qt's
// installer isn't something to run in a build, so it is read from inside the
// package of Qt that PyQt publishes on PyPI: only that file (some 50 KB of 78 MB),
// checked against its SHA-256.
//   node scripts/fetch-offscreen.mjs
// (With Node alone: it runs where the packages of npm aren't installed.)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { QT, PLUGIN } = createRequire(import.meta.url)('../src/main/prism/offscreen.js');

const URL_ = 'https://files.pythonhosted.org/packages/f6/56/62457dd9b5738f65b9fb4ac6b3120bc0bfa0bc335857fdd456b94b0a6079/pyqt6_qt6-6.11.2-py3-none-win_amd64.whl';
const ENTRY = 'PyQt6/Qt6/plugins/platforms/qoffscreen.dll';
const SHA256 = '95391476bba1d0b50cc822b93d7509341024cc7c18cd615f82e471a3e3a61caa';

const file = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'build', 'helper', PLUGIN);
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function range(url, value) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${value}` } });
      if (res.status !== 206) throw new Error(`${res.status} ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

// one file from inside a zip on a server: its list of files (at the end), and then that one
async function entryOf(url, name) {
  const tail = await range(url, '-65557');
  const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error(`${url} is not a zip`);
  const at = tail.readUInt32LE(end + 16);
  const list = await range(url, `${at}-${at + tail.readUInt32LE(end + 12) - 1}`);
  for (let i = 0; i + 46 <= list.length && list.readUInt32LE(i) === 0x02014b50; ) {
    const [n, extra, comment] = [28, 30, 32].map((o) => list.readUInt16LE(i + o));
    if (list.toString('utf8', i + 46, i + 46 + n) === name) {
      const start = list.readUInt32LE(i + 42);
      const size = list.readUInt32LE(i + 20);
      // (its own header repeats the name, with other extra fields: at most 64 KB)
      const part = await range(url, `${start}-${start + 30 + n + 65535 + size}`);
      const from = 30 + part.readUInt16LE(26) + part.readUInt16LE(28);
      const data = part.subarray(from, from + size);
      return list.readUInt16LE(i + 10) === 8 ? zlib.inflateRawSync(data) : data;
    }
    i += 46 + n + extra + comment;
  }
  return null;
}

if (!URL_.includes(`-${QT}-`)) throw new Error(`The engine's Qt is ${QT}: the address and the SHA-256 here are of another one.`);
if (!fs.existsSync(file) || sum(fs.readFileSync(file)) !== SHA256) {
  const got = await entryOf(URL_, ENTRY);
  if (!got || sum(got) !== SHA256) throw new Error(`${ENTRY} is not the expected file`);
  fs.writeFileSync(file, got);
}
console.log('ready', file, fs.statSync(file).size, 'bytes');
