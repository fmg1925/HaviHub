// HTTP helpers. Uses Electron's net.fetch when available (respects the system
// proxy), falling back to Node's global fetch (tests / CLI scripts).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { renameOver } = require('./gamefs');
const { currentSignal, currentTask, throwIfCancelled, cancelledError, pausedError } = require('./cancel');
const { UserError, tr } = require('../../shared/usertext');

const USER_AGENT = `HaviHub/${typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0'} (Minecraft launcher)`;

let fetchImpl = null;
function getFetch() {
  if (fetchImpl) return fetchImpl;
  try {
    const electron = require('electron');
    if (electron && typeof electron === 'object' && electron.net && typeof electron.net.fetch === 'function') {
      fetchImpl = electron.net.fetch.bind(electron.net);
      return fetchImpl;
    }
  } catch {
    /* not in electron */
  }
  fetchImpl = globalThis.fetch.bind(globalThis);
  return fetchImpl;
}

// For tests
let customFetch = false;
function setFetch(fn) {
  fetchImpl = fn;
  customFetch = Boolean(fn);
}

// One request that does not follow a redirect: a 3xx comes back as it is,
// with its Location. Electron's net.fetch cannot do this (with
// redirect: 'manual' it fails with "Redirect was cancelled"), so in Electron
// it goes through net.request, which reports each redirect and lets it be
// stopped there.
function fetchNoRedirect(url, { method, headers, body, signal }) {
  let net = null;
  try {
    const electron = customFetch ? null : require('electron');
    if (electron && typeof electron === 'object' && electron.net && typeof electron.net.request === 'function') net = electron.net;
  } catch {
    /* not in electron */
  }
  if (!net) return getFetch()(url, { method, headers, body, signal, redirect: 'manual' });
  return new Promise((resolve, reject) => {
    const req = net.request({ url, method, redirect: 'manual' });
    for (const [k, v] of Object.entries(headers || {})) req.setHeader(k, v);
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(value);
    };
    const onAbort = () => {
      req.abort();
      settle(reject, Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('redirect', (status, _method, location) => {
      settle(resolve, new Response(null, { status, headers: { location } }));
      req.abort();
    });
    req.on('response', (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers || {})) for (const x of [].concat(v)) h.append(k, String(x));
      const empty = method === 'HEAD' || [204, 205, 304].includes(res.statusCode);
      settle(resolve, new Response(empty ? null : Readable.toWeb(res), { status: res.statusCode, headers: h }));
    });
    req.on('error', (e) => settle(reject, e));
    if (body !== undefined && body !== null) req.write(body);
    req.end();
  });
}

// Rules for particular servers: extra headers (CurseForge's file servers ask
// for the API key since July 2026) and a clearer error for a refused request.
//   { headers(url) → object | null, explain(status, url) → Error | null }
let hostRules = { headers: () => null, explain: () => null };
function setHostRules(rules) {
  hostRules = { headers: (rules && rules.headers) || (() => null), explain: (rules && rules.explain) || (() => null) };
}
function extraHeaders(url) {
  try {
    return hostRules.headers(url) || null;
  } catch {
    return null;
  }
}

// Who an address belongs to, as the person knows it
function siteOf(url) {
  const host = hostOf(url) || String(url);
  const of = (...names) => names.some((n) => host === n || host.endsWith(`.${n}`));
  if (of('modrinth.com')) return 'Modrinth';
  if (of('curseforge.com', 'forgecdn.net', 'curse.tools', 'mcimirror.top')) return 'CurseForge';
  if (of('github.com', 'githubusercontent.com')) return 'GitHub';
  if (of('mojang.com', 'minecraft.net', 'minecraftservices.com')) return 'Mojang';
  return host;
}

// A request that got no answer: the logs keep the address and the reason, the
// person reads who didn't answer and what to do
const noAnswer = (url, reason, code = 'NETWORK') =>
  new UserError('No se pudo conectar: {url} ({reason})', { url, reason: reason || '' }, {
    code,
    // (a secure page is only good between two dates: with the computer's clock wrong, none is)
    i18n: /CERT_DATE_INVALID|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|certificate (?:has expired|is not yet valid)/i.test(String(reason))
      ? tr('No se pudo conectar con {site}. Revisa que la fecha y la hora de tu PC estén bien.', { site: siteOf(url) })
      : tr('No se pudo conectar con {site}. Revisa tu internet o prueba en unos minutos.', { site: siteOf(url) }),
  });

class HttpError extends Error {
  constructor(status, url, body) {
    super(`HTTP ${status} - ${url}`);
    const site = siteOf(url);
    this.i18n = status === 404 || status === 410 ? tr('No existe o ya no está en {site}.', { site }) : tr('{site} no respondió bien. Prueba en unos minutos.', { site });
    this.status = status;
    this.url = url;
    this.body = body;
    this.code = 'HTTP_' + status;
  }
}

// a wait that ends when the work is cancelled
function pause(ms, stop) {
  return new Promise((resolve, reject) => {
    if (stop && stop.aborted) return reject(cancelledError());
    const onStop = () => {
      clearTimeout(timer);
      reject(cancelledError());
    };
    const timer = setTimeout(() => {
      if (stop) stop.removeEventListener('abort', onStop);
      resolve();
    }, ms);
    if (stop) stop.addEventListener('abort', onStop, { once: true });
  });
}

// A server that said "too many requests": until when nobody asks it anything
// (a retry each on its own would only make it say so for longer)
const MAX_WAIT = 60000;
const restUntil = new Map(); // host → time
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};
// how long it asks to wait, in ms: retry-after (seconds or a date), or
// x-ratelimit-reset (seconds left; some send the time itself, and Modrinth
// sends it with every answer: only a 429 is about it); 0: it doesn't say
function askedWait(res) {
  const after = res.headers.get('retry-after');
  const reset = res.status === 429 ? Number(res.headers.get('x-ratelimit-reset')) : 0;
  let ms = Number(after) * 1000 || (after ? Date.parse(after) - Date.now() : 0);
  if (!(ms > 0) && reset > 0) ms = reset > 1e9 ? reset * 1000 - Date.now() : reset * 1000;
  return ms > 0 ? Math.min(ms, MAX_WAIT) : 0;
}
async function hostRest(url, stop) {
  const host = hostOf(url);
  for (let left = (restUntil.get(host) || 0) - Date.now(); left > 0; left = (restUntil.get(host) || 0) - Date.now()) await pause(left, stop);
  restUntil.delete(host);
}

// CurseForge's first file server (edge.forgecdn.net) says 404 to a request for
// part of a file; the one it sends to, which has the file, does send parts.
// So where a file really is gets asked for without a range, and is kept a while
// (a zip read by parts asks many times)
const PLACE_FOR = 10 * 60 * 1000;
const places = new Map(); // url → { at, until }
async function placeOf(url, { headers, signal }) {
  let at = url;
  for (let hop = 0; hop < 8; hop++) {
    const res = await fetchNoRedirect(at, { method: 'HEAD', headers: { ...headers, ...(extraHeaders(at) || {}) }, signal });
    if (res.body) res.body.cancel().catch(() => {});
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!to) break;
    const next = new URL(to, at);
    if (next.protocol !== 'https:') return url;
    at = next.toString();
  }
  return at;
}
function knownPlace(url) {
  const p = places.get(url);
  if (p && p.until > Date.now()) return p.at;
  places.delete(url);
  return url;
}

// Addresses come from packs, profiles and servers too. Electron's fetch also opens
// file: ones, and on Windows file://server/… signs in to that server as the person
const isWeb = (url) => /^https?:\/\//i.test(String(url));
const notWeb = () => new UserError('El enlace de descarga no es válido');

async function request(asked, { method = 'GET', headers = {}, body, json, timeout = 30000, retries = 2, signal, redirect } = {}) {
  if (!isWeb(asked)) throw notWeb();
  // requests made by a task stop when the task is cancelled
  const stop = signal || currentSignal();
  if (stop && stop.aborted) throw cancelledError();
  const h = { 'User-Agent': USER_AGENT, ...headers };
  const part = method === 'GET' && !redirect && Boolean(h.Range);
  let url = part ? knownPlace(asked) : asked;
  let payload = body;
  if (json !== undefined) {
    payload = JSON.stringify(json);
    h['Content-Type'] = 'application/json';
  }
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await hostRest(url, stop);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const onStop = () => ctrl.abort();
    if (stop) stop.addEventListener('abort', onStop, { once: true });
    try {
      let res;
      const extra = redirect ? null : extraHeaders(url);
      if (redirect === 'manual') res = await fetchNoRedirect(url, { method, headers: h, body: payload, signal: ctrl.signal });
      else if (!extra) res = await getFetch()(url, { method, headers: h, body: payload, signal: ctrl.signal, ...(redirect ? { redirect } : {}) });
      else {
        // A request that carries a server's own headers follows redirects itself,
        // so that those headers reach that server and no other.
        let at = url;
        for (let hop = 0; ; hop++) {
          res = await fetchNoRedirect(at, { method, headers: { ...h, ...(extraHeaders(at) || {}) }, body: payload, signal: ctrl.signal });
          const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
          if (!to) break;
          if (hop >= 8) throw new HttpError(res.status, url, 'too many redirects');
          at = new URL(to, at).toString();
          if (!isWeb(at)) throw new HttpError(res.status, url, 'not a web address');
        }
      }
      if (part && res.status === 404 && url === asked) {
        const { Range: _range, 'If-Range': _ifRange, ...plain } = h;
        const at = await placeOf(url, { headers: plain, signal: ctrl.signal });
        if (at !== url) {
          if (res.body) res.body.cancel().catch(() => {});
          while (places.size >= 50) places.delete(places.keys().next().value);
          places.set(asked, { at, until: Date.now() + PLACE_FOR });
          url = at;
          attempt--; // (not a failure: the same, asked where it is)
          clearTimeout(timer);
          if (stop) stop.removeEventListener('abort', onStop);
          continue;
        }
      }
      clearTimeout(timer);
      if (stop) stop.removeEventListener('abort', onStop);
      if (res.status === 429 || res.status >= 500) {
        lastErr = new HttpError(res.status, url, await textOf(res, stop));
        const wait = askedWait(res) || 800 * (attempt + 1);
        if (res.status === 429) restUntil.set(hostOf(url), Math.max(restUntil.get(hostOf(url)) || 0, Date.now() + wait));
        if (attempt < retries) {
          if (res.status !== 429) await pause(Math.min(wait, 5000), stop);
          continue;
        }
        throw lastErr;
      }
      return res;
    } catch (e) {
      clearTimeout(timer);
      if (stop) stop.removeEventListener('abort', onStop);
      if (stop && stop.aborted) throw cancelledError();
      lastErr = e;
      if (e instanceof HttpError || (e && e.code === 'CANCELLED')) throw e;
      if (attempt < retries) {
        await pause(600 * (attempt + 1), stop);
        continue;
      }
    }
  }
  throw noAnswer(url, lastErr && lastErr.message);
}

// An answer's body, whole: `max` bytes at most, given up when nothing arrives
// for `idle` ms, and at once when the task is cancelled (request's own timer
// ends with the headers)
const MAX_JSON = 64 * 1024 * 1024;
const MAX_BODY = 256 * 1024 * 1024;
async function readBody(res, { max = MAX_BODY, idle = 30000, signal, url = '' } = {}) {
  if (!res.body || typeof res.body.getReader !== 'function') return Buffer.from(await res.arrayBuffer());
  const stop = signal || currentSignal();
  const reader = res.body.getReader();
  let fail;
  const broken = new Promise((_, reject) => (fail = reject));
  broken.catch(() => {});
  const onStop = () => fail(cancelledError());
  let timer;
  try {
    if (stop && stop.aborted) throw cancelledError();
    if (stop) stop.addEventListener('abort', onStop, { once: true });
    const parts = [];
    let got = 0;
    for (;;) {
      clearTimeout(timer);
      timer = setTimeout(() => fail(noAnswer(url, 'timeout')), idle);
      const { done, value } = await Promise.race([reader.read(), broken]);
      if (done) return Buffer.concat(parts);
      got += value.length;
      if (got > max) throw new UserError('El archivo es demasiado grande');
      parts.push(Buffer.from(value));
    }
  } catch (e) {
    reader.cancel().catch(() => {}); // drops the connection
    if (e instanceof UserError) throw e;
    // cut half way: said like any other failed request
    throw noAnswer(url, e && e.message);
  } finally {
    clearTimeout(timer);
    if (stop) stop.removeEventListener('abort', onStop);
  }
}
const textOf = async (res, signal) => (await readBody(res, { max: 1024 * 1024, idle: 5000, signal }).catch(() => Buffer.alloc(0))).toString('utf8');
const bodyOpts = (url, { timeout = 30000, signal } = {}, max) => ({ url, signal, max, idle: Math.min(timeout, 30000) });
// (a hotel's sign-in page, or an answer cut short, instead of what was asked for)
function parse(buf, url) {
  try {
    return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw Object.assign(new UserError('{host} respondió algo que no se entiende. Si tu red pide iniciar sesión en una página, hazlo; si no, prueba en unos minutos.', { host: hostOf(url) }), { code: 'NETWORK' });
  }
}

async function getJson(url, opts = {}) {
  const res = await request(url, opts);
  if (!res.ok) throw new HttpError(res.status, url, await textOf(res, opts.signal));
  return parse(await readBody(res, bodyOpts(url, opts, MAX_JSON)), url);
}

async function postJson(url, json, opts = {}) {
  const res = await request(url, { ...opts, method: opts.method || 'POST', json });
  if (!res.ok) throw new HttpError(res.status, url, await textOf(res, opts.signal));
  const buf = await readBody(res, bodyOpts(url, opts, MAX_JSON));
  return buf.length ? parse(buf, url) : null;
}

// max: the most bytes it may have (a picture's address can lead to anything)
async function getBuffer(url, { max = 0, ...opts } = {}) {
  const res = await request(url, opts);
  if (!res.ok) throw new HttpError(res.status, url);
  return readBody(res, bodyOpts(url, opts, max || MAX_BODY));
}
const MAX_PICTURE = 32 * 1024 * 1024;

// How many files are downloaded at once and how many are written to disk at
// once, for the whole app (Ajustes > Descargas; fewer for a bad connection or
// a slow disk), and how long a download may go without receiving anything
// before it is started again.
const limits = { downloads: 6, writes: 6, stallMs: 45000 };

function semaphore(getMax) {
  let active = 0;
  const waiting = [];
  const release = () => {
    active--;
    const next = waiting.shift();
    if (next) next();
  };
  return async function run(fn) {
    if (active >= Math.max(1, getMax())) await new Promise((resolve) => waiting.push(resolve));
    active++;
    try {
      return await fn();
    } finally {
      release();
    }
  };
}
const downloadSlot = semaphore(() => limits.downloads);
const writeSlot = semaphore(() => limits.writes);

function setLimits({ downloads, writes, stallSeconds, stallMsForTests } = {}) {
  const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  limits.downloads = clamp(downloads, 1, 32, limits.downloads);
  limits.writes = clamp(writes, 1, 32, limits.writes);
  limits.stallMs = clamp(stallSeconds, 10, 600, limits.stallMs / 1000) * 1000;
  // tests only: a stall window shorter than the settings allow
  if (Number.isFinite(stallMsForTests)) limits.stallMs = stallMsForTests;
}

function getLimits() {
  return { downloads: limits.downloads, writes: limits.writes, stallSeconds: limits.stallMs / 1000 };
}

// The part file of each download going on: two downloads of the same file at
// once never share one. A name an earlier run left is used again (emptied).
const parts = new Set();
function takePart(dest, as = dest) {
  const base = path.resolve(dest);
  const known = path.resolve(as);
  for (let n = 1; ; n++) {
    const file = n === 1 ? `${base}.part` : `${base}.${n}.part`;
    const key = `${known}|${n}`.toLowerCase();
    if (parts.has(key)) continue;
    parts.add(key);
    return { file, key };
  }
}

// A finished file takes the place of `dest` in one step: until then what was
// there stays, whatever fails. Windows can refuse for a moment while another
// program has the file open: a few tries.
async function putInPlace(from, dest) {
  try {
    await fsp.rename(from, dest);
  } catch (e) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
    // (nor over a read-only file, which is one that could be deleted)
    if (process.platform === 'win32' && (await fsp.lstat(dest).then((st) => st.isFile(), () => false))) await fsp.chmod(dest, 0o666).catch(() => {});
    await renameOver(from, dest);
  }
  // two hard links to one file (contentStore.js): rename does nothing and both names stay
  await fsp.rm(from, { force: true }).catch(() => {});
}

// what the disk says no to: asking the server again would not help
const DISK = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EMFILE', 'ENFILE', 'ENOENT', 'EEXIST', 'EISDIR', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'EFBIG', 'EBUSY']);

// Download to a file with progress and optional hash verification: into a
// part file beside it, checked, then put in place in one step. Waits for a
// free download slot; one that receives nothing for a while (limits.stallMs)
// or is cut half way is started again, twice at most. Inside a task it can be
// paused: it stops where it is, keeps what it received and asks the server for
// the rest when the task goes on (from the start if the server can't do that).
// ownSlot: it doesn't take one of the slots of the person's own downloads.
// allowFile: url may be a file: address (only for one Havi Hub itself fetched)
// as: the file's own path, when dest goes through an open folder (gamefs.js hold)
async function download(url, dest, opts = {}) {
  if (!/^https:/i.test(url) && !(opts.allowFile && /^file:/i.test(url))) throw new UserError('El enlace de descarga no es válido');
  const signal = opts.signal || currentSignal();
  const task = opts.signal ? null : currentTask();
  if (task && task.markPausable) task.markPausable();
  const part = takePart(dest, opts.as);
  // what the server said of the file being received, to go on with that one
  const seen = { tag: '', total: 0 };
  let resume = false;
  try {
    for (let attempt = 0; ;) {
      try {
        if (task && task.waitIfPaused) await task.waitIfPaused();
        return await (opts.ownSlot ? (fn) => fn() : downloadSlot)(() => downloadOnce(url, dest, { ...opts, signal, task, resume, tmp: part.file, seen }));
      } catch (e) {
        if (e && e.code === 'PAUSED') {
          resume = true;
          continue;
        }
        if (signal && signal.aborted) throw cancelledError();
        const again = e && (e.code === 'STALLED' || e.code === 'CUT' || e.code === 'RESTART');
        if (!again || attempt >= 2) throw e;
        if (e.code === 'CUT') await pause(600 * (attempt + 1), signal);
        attempt++;
        resume = false;
      }
    }
  } finally {
    await fsp.rm(part.file, { force: true }).catch(() => {});
    parts.delete(part.key);
  }
}

const mismatch = (dest) => new UserError('{file} llegó dañado. Prueba otra vez.', { file: path.basename(dest) }, { code: 'HASH_MISMATCH' });

async function downloadOnce(url, dest, { onProgress, hash, hashAlgo = 'sha1', headers, signal, task = null, resume = false, tmp, seen }) {
  const check = () => {
    if (signal && signal.aborted) throw cancelledError();
  };
  check();
  // paused while it waited for a free slot: give the slot back
  if (task && task.paused && task.paused()) throw pausedError();
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  // a file that is already on this computer (platforms/blocked.js): copied, and the copy checked
  if (/^file:/i.test(url)) {
    await fsp.rm(tmp, { force: true });
    await writeSlot(async () => {
      await fsp.copyFile(fileURLToPath(url), tmp, fs.constants.COPYFILE_EXCL);
      if (hash) {
        const hasher = crypto.createHash(hashAlgo);
        await pipeline(fs.createReadStream(tmp), hasher);
        if (hasher.digest('hex').toLowerCase() !== String(hash).toLowerCase()) throw mismatch(dest);
      }
      check();
      await putInPlace(tmp, dest);
    });
    const { size } = await fsp.stat(dest);
    if (onProgress) onProgress(size, size);
    return { size };
  }
  // after a pause: what was already received stays, the server is asked for the
  // rest of that same file (told by its ETag or date, or checked by its hash)
  let have = 0;
  if (resume && (hash || seen.tag))
    have = await fsp.lstat(tmp).then(
      (st) => (st.isFile() ? st.size : 0),
      () => 0,
    );
  if (!have) await fsp.rm(tmp, { force: true });
  const range = have ? { Range: `bytes=${have}-`, ...(seen.tag ? { 'If-Range': seen.tag } : {}) } : null;
  const res = await request(url, { headers: range ? { ...(headers || {}), ...range } : headers, timeout: 120000, signal });
  // the rest it sends is not the one asked for (or it says there is none): from the start
  const at = /^bytes (\d+)-\d+\/(\d+|\*)$/i.exec(res.headers.get('content-range') || '');
  const tag = res.headers.get('etag') || '';
  const other = /^"/.test(seen.tag) && tag && tag !== seen.tag; // another file by now
  const fits = !other && res.status === 206 && have > 0 && at && Number(at[1]) === have && (at[2] === '*' || !seen.total || Number(at[2]) === seen.total);
  // it had all arrived when it was paused
  const whole = !other && res.status === 416 && have > 0 && (!seen.total || seen.total === have) && res.headers.get('content-range') === `bytes */${have}`;
  if (have && !fits && !whole && (res.status === 206 || res.status === 416)) {
    if (res.body) await res.body.cancel().catch(() => {});
    throw Object.assign(new Error('range'), { code: 'RESTART' });
  }
  if (whole && res.body) await res.body.cancel().catch(() => {});
  if (!whole && (!res.ok || (res.status === 206 && !have))) throw hostRules.explain(res.status, url) || new HttpError(res.status, url);
  const going = Boolean(fits || whole);
  if (!going && have) {
    have = 0; // the server sends it all again
    await fsp.rm(tmp, { force: true });
  }
  const packed = Boolean(res.headers.get('content-encoding')); // its length is not the file's
  const length = packed ? 0 : Number(res.headers.get('content-length')) || 0;
  const total = whole ? have : fits ? seen.total || Number(at[2]) || (length && length + have) : length; // 0: it doesn't say
  if (!going) {
    seen.tag = packed ? '' : (/^"/.test(tag) && tag) || res.headers.get('last-modified') || '';
    seen.total = total;
  }
  const hasher = hash ? crypto.createHash(hashAlgo) : null;
  if (hasher && going) for await (const c of fs.createReadStream(tmp, { end: have - 1 })) hasher.update(c);
  let received = have;
  const body = whole || !res.body ? Readable.from([]) : Readable.fromWeb(res.body);
  // paused: stop here, keeping the part on disk
  let paused = false;
  const offPause =
    task && task.onPause
      ? task.onPause(() => {
          paused = true;
          body.destroy(pausedError());
        })
      : null;
  if (task && task.paused && task.paused()) {
    // paused while the server was answering
    paused = true;
    body.destroy(pausedError());
  }
  // nothing received for a while: the connection is stuck
  let stall = null;
  const stalled = () => {
    const e = new UserError('La descarga se quedó detenida ({file})', { file: path.basename(dest) });
    e.code = 'STALLED';
    body.destroy(e);
  };
  const armStall = () => {
    clearTimeout(stall);
    stall = setTimeout(stalled, limits.stallMs);
  };
  armStall();
  body.on('data', (chunk) => {
    armStall();
    received += chunk.length;
    if (hasher) hasher.update(chunk);
    if (onProgress) onProgress(received, total);
  });
  const onAbort = () => body.destroy(cancelledError());
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  }
  try {
    // a new file: never written through something left at its name (a
    // link a game put in its mods folder; removed before the body flows)
    const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
    // going on with our own part file, never through a link left at its name
    const flags = going ? fs.constants.O_WRONLY | fs.constants.O_APPEND | NOFOLLOW : fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW;
    await pipeline(body, fs.createWriteStream(tmp, { flags }));
  } catch (e) {
    if (signal && signal.aborted) throw cancelledError();
    if (paused) throw pausedError();
    if ((e && e.code === 'STALLED') || DISK.has(e && e.code)) throw e;
    throw noAnswer(url, e && e.message, 'CUT');
  } finally {
    clearTimeout(stall);
    if (offPause) offPause();
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  // fewer bytes than it said, and nothing else to tell it by
  if (total && !hasher && received !== total) throw noAnswer(url, `${received}/${total}`, 'CUT');
  if (hasher && hasher.digest('hex').toLowerCase() !== String(hash).toLowerCase()) throw mismatch(dest);
  await writeSlot(async () => {
    check();
    await putInPlace(tmp, dest);
  });
  return { size: received };
}

// Run async jobs with a concurrency limit. When one fails no other begins, and
// the error comes once those under way ended: whoever gets it takes out what
// was made, and one still going would put its file there again.
async function pool(items, limit, fn) {
  // 'downloads': as many as the download setting allows
  if (limit === 'downloads') limit = limits.downloads;
  const results = new Array(items.length);
  let next = 0;
  let failed = null;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    try {
      while (!failed && next < items.length) {
        throwIfCancelled();
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    } catch (e) {
      failed = failed || { e };
    }
  });
  await Promise.all(workers);
  if (failed) throw failed.e;
  return results;
}

module.exports = { request, getJson, postJson, getBuffer, readBody, MAX_PICTURE, download, putInPlace, pool, HttpError, USER_AGENT, setFetch, setHostRules, setLimits, getLimits, writeSlot };
