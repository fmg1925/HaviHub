// havihub:// — how the page gets its files: its own (app), pictures and files
// from the allowed folders (local, scaled down to the size they are drawn at)
// and small previews of screenshots (thumb).
const { protocol, nativeImage } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { pathFromUrl } = require('../urls');
const { Thumbs } = require('../thumbs');
const { isInside } = require('../util/fsx');
const state = require('./state');
const env = require('./env');
const { ownDir } = require('./system');

let thumbs = null; // screenshot previews (thumbs.js)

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

function registerProtocol() {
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
      if (!state.allowedRoots.some((r) => r && isInside(file, r))) return new Response('forbidden', { status: 403 });
      // instance pictures are asked for at the size they are drawn (a 4K photo
      // behind a 50 px icon would otherwise be decoded whole, every time)
      const max = Number(url.searchParams.get('w'));
      if (IMAGE_SIZES.has(max) && !process.env.HAVIHUB_NO_SCALED && /\.(png|jpe?g)$/i.test(file)) {
        try {
          if (!thumbs) thumbs = new Thumbs(path.join(ownDir('cache'), 'thumbs'), nativeImage);
          const data = await thumbs.scaled(file, max);
          if (data) return new Response(data, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' } });
        } catch {
          // fall through to the file itself
        }
      }
    } else if (url.host === 'thumb') {
      // a cached small JPEG of a screenshot (the gallery)
      file = pathFromUrl(request.url);
      if (!state.allowedRoots.some((r) => r && isInside(file, r))) return new Response('forbidden', { status: 403 });
      try {
        if (!thumbs) thumbs = new Thumbs(path.join(ownDir('cache'), 'thumbs'), nativeImage);
        const data = await thumbs.get(file);
        return new Response(data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' } });
      } catch {
        return new Response('not found', { status: 404 });
      }
    } else return new Response('not found', { status: 404 });
    try {
      const data = await fsp.readFile(file);
      return new Response(data, {
        headers: { 'Content-Type': mimeOf(file), 'Access-Control-Allow-Origin': '*', 'Cache-Control': url.host === 'app' ? 'no-cache' : 'max-age=3600' },
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}

module.exports = { registerProtocol };
