// havihub:// — how the page gets its files: its own (app), pictures and files
// from the allowed folders (local, scaled down to the size they are drawn at)
// and small previews of screenshots (thumb).
const { protocol, nativeImage } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { Readable } = require('node:stream');
const { pathFromUrl } = require('../urls');
const { Thumbs } = require('../thumbs');
const { exists, isInside } = require('../util/fsx');
const { readPlain, openPlain } = require('../util/gamefs');
const { rangeOf, TYPES } = require('../videos');
const { sizeOf } = require('../util/image');
const state = require('./state');
const env = require('./env');
const { ownDir } = require('./system');

const MAX_FILE = 64 * 1024 * 1024;

let thumbs = null; // screenshot previews (thumbs.js)
function previews() {
  if (!thumbs) thumbs = new Thumbs(path.join(ownDir('cache'), 'thumbs'), nativeImage);
  return thumbs;
}

function mimeOf(p) {
  const ext = path.extname(p).toLowerCase();
  return (
    {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
      '.woff': 'font/woff',
      '.json': 'application/json',
      '.txt': 'text/plain; charset=utf-8',
    }[ext] || 'application/octet-stream'
  );
}

// Of the person's folders only pictures are given, by their name or, for one with
// no known ending, by what they are: never the accounts or the settings
const PICTURE = /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i;
async function isPicture(file) {
  return PICTURE.test(file) || Boolean(await sizeOf(file).catch(() => null));
}

// Whether a file is in a folder the page may show things from. Profiles kept
// right in a disk or in the person's folder: only what is inside a profile
async function mayShow(file) {
  if (state.allowedRoots.some((r) => r && isInside(file, r))) return true;
  for (const r of state.wideRoots) {
    if (!isInside(file, r)) continue;
    const [name] = path.relative(path.resolve(r), path.resolve(file)).split(path.sep);
    if (name && (await exists(path.join(r, name, 'instance.cfg')))) return true;
  }
  return false;
}

// A video a mod exported, by its number in the list (../videos.js), in parts as
// the player asks for them: one of them can take gigabytes
async function video(key, range) {
  const videos = state.services && state.services.videos;
  const file = videos && /^[0-9a-f]{20}$/.test(key) ? await videos.fileOf(key) : '';
  const opened = file ? await openPlain(file) : null;
  if (!opened) return new Response('not found', { status: 404 });
  const { fh, st } = opened;
  const part = rangeOf(range, st.size);
  const headers = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (part === 'bad' || !st.size) {
    await fh.close();
    return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
  }
  const [from, to] = part || [0, st.size - 1];
  headers['Content-Length'] = String(to - from + 1);
  if (part) headers['Content-Range'] = `bytes ${from}-${to}/${st.size}`;
  return new Response(Readable.toWeb(fh.createReadStream({ start: from, end: to })), { status: part ? 206 : 200, headers });
}

function registerProtocol() {
  setTimeout(() => previews().prune().catch((e) => console.error('previews', e.message)), 2 * 60 * 1000).unref();
  const IMAGE_SIZES = new Set([128, 640, 1024]);
  protocol.handle('havihub', async (request) => {
    const url = new URL(request.url);
    let file;
    if (url.host === 'app') {
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      file = path.join(env.RENDERER_DIR, rel);
      if (!isInside(file, env.RENDERER_DIR)) return new Response('forbidden', { status: 403 });
    } else if (url.host === 'local') {
      file = pathFromUrl(request.url);
      if (!(await mayShow(file))) return new Response('forbidden', { status: 403 });
      if (!(await isPicture(file))) return new Response('forbidden', { status: 403 });
      // instance pictures are asked for at the size they are drawn (a 4K photo
      // behind a 50 px icon would otherwise be decoded whole, every time)
      const max = Number(url.searchParams.get('w'));
      if (IMAGE_SIZES.has(max) && !process.env.HAVIHUB_NO_SCALED && /\.(png|jpe?g)$/i.test(file)) {
        try {
          const data = await previews().scaled(file, max);
          if (data) return new Response(data, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' } });
        } catch {
          // fall through to the file itself
        }
      }
    } else if (url.host === 'thumb') {
      // a cached small JPEG of a screenshot (the gallery)
      file = pathFromUrl(request.url);
      if (!(await mayShow(file))) return new Response('forbidden', { status: 403 });
      try {
        const data = await previews().get(file);
        return new Response(data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' } });
      } catch {
        return new Response('not found', { status: 404 });
      }
    } else if (url.host === 'video') return video(url.pathname.slice(1), request.headers.get('range'));
    else return new Response('not found', { status: 404 });
    try {
      // (its own files are inside the app's package, which only readFile opens)
      const data = url.host === 'app' ? await fsp.readFile(file) : await readPlain(file, MAX_FILE);
      if (!data) return new Response('not found', { status: 404 });
      return new Response(data, {
        headers: { 'Content-Type': mimeOf(file), 'Access-Control-Allow-Origin': '*', 'Cache-Control': url.host === 'app' ? 'no-cache' : 'max-age=3600' },
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}

module.exports = { registerProtocol, isPicture, mayShow, previews };
