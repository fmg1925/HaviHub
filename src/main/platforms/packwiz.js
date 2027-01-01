// packwiz modpacks (https://packwiz.infra.link): a pack.toml on the web, an
// index.toml next to it listing every file, and a small .pw.toml for each mod
// saying where it downloads from. Havi Hub reads it and builds the same pack
// as a Modrinth one (.mrpack): mods by their download address and hash, the
// rest of the files (config…) as the pack's own folder. Installing and
// updating then go the way they go for a Modrinth pack (modpacks.js,
// packupdate.js), with the update's preview and its backup.
// The pack's version is its index's hash: a new index is a new version.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const TOML = require('smol-toml');
const http = require('../util/http');
const zip = require('../util/zip');
const { safeRelPath, resolveRelInside } = require('../util/safepath');
const { UserError, tr, textOf } = require('../../shared/usertext');

const MAX_TOML = 2 * 1024 * 1024;
const LOADERS = [
  ['fabric', 'fabric-loader'],
  ['quilt', 'quilt-loader'],
  ['neoforge', 'neoforge'],
  ['forge', 'forge'],
];
const HASHES = new Set(['sha1', 'sha256', 'sha512', 'md5']);

// what was given: a pack.toml's address (https), or a page next to it
function packUrl(input) {
  let u;
  try {
    u = new URL(String(input || '').trim());
  } catch {
    throw new UserError('Pega la dirección del pack.toml del modpack (empieza con https://).');
  }
  if (u.protocol !== 'https:') throw new UserError('La dirección del modpack tiene que empezar con https://');
  // a GitHub page of the file: its raw contents
  const gh = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(u.pathname);
  if (u.hostname === 'github.com' && gh) return `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3]}`;
  if (!u.pathname.endsWith('.toml')) u.pathname = u.pathname.replace(/\/?$/, '/pack.toml');
  return u.href;
}

async function fetchToml(url, what) {
  // (also the one a profile says it was made from, and where its pack.toml says the index is)
  if (!/^https:\/\//i.test(url)) throw new UserError('La dirección del modpack tiene que empezar con https://');
  let buf;
  try {
    buf = await http.getBuffer(url, { max: MAX_TOML });
  } catch (e) {
    if (e.code === 'CANCELLED') throw e;
    throw new UserError('No se pudo descargar {what} del modpack ({why})', { what, why: e.status ? `HTTP ${e.status}` : e.message });
  }
  try {
    return { buf, data: TOML.parse(buf.toString('utf8')) };
  } catch {
    throw new UserError('El {what} del modpack no se pudo leer', { what });
  }
}

const hashOf = (buf, algo) => crypto.createHash(algo).update(buf).digest('hex');
const cut = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');

// The pack.toml alone (for the update check): { name, version, mcVersion, loader, indexHash }
async function readHead(url) {
  const { data } = await fetchToml(url, 'pack.toml');
  const idx = data.index || {};
  if (!idx.file) throw new UserError('Ese archivo no es un pack.toml de packwiz');
  const versions = data.versions || {};
  let loader = null;
  for (const [id, key] of LOADERS) if (versions[key] || versions[id]) loader = { id, version: cut(String(versions[key] || versions[id]), 40) };
  return {
    url,
    name: cut(data.name, 128) || 'packwiz',
    author: cut(data.author, 128),
    version: cut(String(data.version || ''), 64),
    mcVersion: cut(String(versions.minecraft || ''), 40),
    loader,
    index: { url: new URL(String(idx.file), url).href, format: String(idx['hash-format'] || 'sha256').toLowerCase(), hash: String(idx.hash || '').toLowerCase() },
    indexHash: String(idx.hash || '').toLowerCase(),
  };
}

// Everything the pack lists: { head, mods: [mrpack file entry], files: [{ path, url, algo, hash }], skipped }
// skipped: [{ path, reason }], with `passing` when it may come if it is asked
// for again (the web didn't answer), else the `name` of its file if it says one
async function readPack(input, { curseforge, onProgress } = {}) {
  const head = await readHead(packUrl(input));
  if (!head.mcVersion) throw new UserError('El pack.toml no dice para qué versión de Minecraft es');
  const { buf, data } = await fetchToml(head.index.url, 'index.toml');
  if (head.index.hash && HASHES.has(head.index.format) && hashOf(buf, head.index.format) !== head.index.hash) throw new UserError('Los archivos del modpack no coinciden entre sí. Quizá su autor lo está actualizando: prueba en un rato.');
  const defAlgo = String(data['hash-format'] || head.index.format || 'sha256').toLowerCase();
  const list = Array.isArray(data.files) ? data.files : [];
  const mods = [];
  const files = [];
  const skipped = [];
  let done = 0;
  await http.pool(list, 'downloads', async (f) => {
    const rel = safeRelPath(String(f.file || ''));
    if (!rel) return;
    const url = new URL(rel, head.index.url).href;
    if (!f.metafile) {
      const algo = String(f['hash-format'] || defAlgo).toLowerCase();
      files.push({ path: rel, url, algo: HASHES.has(algo) ? algo : '', hash: String(f.hash || '').toLowerCase() });
    } else {
      const entry = await metaEntry(rel, url, { curseforge }).catch((e) => {
        if (e.code === 'CANCELLED') throw e;
        return { failed: textOf(e), passing: !e.lasting, name: e.file };
      });
      if (entry.server) skipped.push({ path: rel, reason: 'server' });
      else if (entry.failed) skipped.push({ path: rel, reason: entry.failed, passing: entry.passing, name: entry.name });
      else mods.push(entry);
    }
    done++;
    if (onProgress) onProgress(done / list.length);
  });
  mods.sort((a, b) => a.path.localeCompare(b.path));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { head, mods, files, skipped };
}

// One .pw.toml: where its file goes and where it downloads from
async function metaEntry(rel, url, { curseforge }) {
  const { data } = await fetchToml(url, rel);
  if (data.side === 'server') return { server: true };
  const name = safeRelPath(String(data.filename || ''));
  if (!name || name.includes('/')) throw new UserError('El modpack trae un archivo con un nombre que no se puede usar', undefined, { lasting: true });
  // (it will be the same the next time)
  const never = (e) => Object.assign(e, { lasting: true, file: name });
  const where = path.posix.join(path.posix.dirname(rel), name);
  const dl = data.download || {};
  const algo = String(dl['hash-format'] || '').toLowerCase();
  const hash = String(dl.hash || '').toLowerCase();
  const hashes = HASHES.has(algo) && hash ? { [algo]: hash } : {};
  let downloads = dl.url ? [String(dl.url)] : [];
  const upd = data.update || {};
  if (!downloads.length && String(dl.mode || '') === 'metadata:curseforge' && upd.curseforge) {
    if (!curseforge || !curseforge.hasKey()) throw never(new UserError('Necesitas una API key de CurseForge (Ajustes → Addons)'));
    const file = await curseforge.file(String(upd.curseforge['project-id']), String(upd.curseforge['file-id'])).catch((e) => {
      throw e.status === 404 ? never(new UserError('CurseForge ya no tiene este archivo')) : e;
    });
    const f = file && file.files && file.files[0];
    if (!f || !f.url) throw never(new UserError('Su autor no permite descargarlo desde otras apps'));
    downloads = [f.url];
    if (!hashes.sha1 && f.hashes && f.hashes.sha1) hashes.sha1 = f.hashes.sha1;
  }
  downloads = downloads.filter((u) => /^https:\/\//i.test(u));
  if (!downloads.length) throw never(new UserError('No dice de dónde descargarlo'));
  return {
    path: where,
    downloads,
    hashes,
    env: { client: 'required', server: data.side === 'client' ? 'unsupported' : 'required' },
    name: cut(data.name, 128),
    ...(upd.modrinth ? { modrinth: { id: String(upd.modrinth['mod-id'] || ''), version: String(upd.modrinth.version || '') } } : {}),
    ...(upd.curseforge ? { curseforge: { id: String(upd.curseforge['project-id'] || ''), file: String(upd.curseforge['file-id'] || '') } } : {}),
  };
}

// The pack as a .mrpack at `dest` (its own files downloaded into it)
async function buildMrpack(pack, dest, { onProgress } = {}) {
  const work = await fsp.mkdtemp(path.join(path.dirname(dest), 'pw-'));
  try {
    const items = [];
    let done = 0;
    await http.pool(pack.files, 'downloads', async (f) => {
      const abs = await resolveRelInside(work, f.path);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await http.download(f.url, abs, f.algo && f.hash ? { hash: f.hash, hashAlgo: f.algo } : {});
      items.push({ abs, name: `overrides/${f.path}` });
      done++;
      if (onProgress) onProgress(done / Math.max(1, pack.files.length));
    });
    const deps = { minecraft: pack.head.mcVersion };
    if (pack.head.loader) deps[LOADERS.find(([id]) => id === pack.head.loader.id)[1]] = pack.head.loader.version;
    const index = {
      formatVersion: 1,
      game: 'minecraft',
      versionId: pack.head.version || pack.head.indexHash.slice(0, 12),
      name: pack.head.name,
      summary: pack.head.author ? tr('packwiz · por {a}', { a: pack.head.author }) : 'packwiz',
      files: pack.mods.map(({ path: p, downloads, hashes, env }) => ({ path: p, downloads, hashes, env })),
      dependencies: deps,
    };
    await zip.writeZip(dest, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify(index, null, 1)) }, ...items.sort((a, b) => a.name.localeCompare(b.name))]);
    return dest;
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { packUrl, readHead, readPack, buildMrpack };
