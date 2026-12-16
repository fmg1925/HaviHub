// Folders to sort a profile's mods, resource packs and shaders: only a way to
// see them (the files stay where the game reads them). Kept in
// <game>/.havihub/folders.json: the folders, in order, and which folder each
// item is in, by its project ("mods|modrinth:AANobbMI", so an update keeps
// it) or, without one, by its file.
const path = require('node:path');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { UserError } = require('../../shared/usertext');

const KINDS = ['mods', 'resourcepacks', 'shaderpacks'];
const MAX_FOLDERS = 60;
const MAX_NAME = 40;
const file = (game) => path.join(game, '.havihub', 'folders.json');

function clean(data) {
  const folders = [];
  const ids = new Set();
  for (const f of Array.isArray(data && data.folders) ? data.folders : []) {
    if (!f || typeof f.id !== 'string' || ids.has(f.id) || typeof f.name !== 'string' || !f.name.trim()) continue;
    if (!KINDS.includes(f.kind)) continue;
    ids.add(f.id);
    folders.push({ id: f.id, name: f.name.trim().slice(0, MAX_NAME), kind: f.kind });
  }
  const items = {};
  for (const [k, v] of Object.entries((data && data.items) || {})) if (ids.has(v) && typeof k === 'string') items[k] = v;
  return { folders: folders.slice(0, MAX_FOLDERS * KINDS.length), items };
}

async function read(game) {
  try {
    return clean(JSON.parse(await fsp.readFile(file(game), 'utf8')));
  } catch {
    return { folders: [], items: {} };
  }
}

async function write(game, data) {
  await fsp.mkdir(path.dirname(file(game)), { recursive: true });
  const tmp = `${file(game)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(clean(data), null, 2));
  await fsp.rename(tmp, file(game));
}

const itemKey = (kind, key) => `${kind}|${key}`;

function checkName(data, kind, name, except) {
  const n = String(name || '').trim().slice(0, MAX_NAME);
  if (!n) throw new UserError('Ponle un nombre a la carpeta');
  if (data.folders.some((f) => f.kind === kind && f.id !== except && f.name.toLowerCase() === n.toLowerCase())) throw new UserError('Ya hay una carpeta con ese nombre');
  return n;
}

async function create(game, kind, name) {
  if (!KINDS.includes(kind)) throw new UserError('Aquí no se pueden hacer carpetas');
  const data = await read(game);
  const n = checkName(data, kind, name);
  if (data.folders.filter((f) => f.kind === kind).length >= MAX_FOLDERS) throw new UserError('Ya hay demasiadas carpetas');
  const folder = { id: crypto.randomUUID(), name: n, kind };
  data.folders.push(folder);
  await write(game, data);
  return folder;
}

async function rename(game, id, name) {
  const data = await read(game);
  const f = data.folders.find((x) => x.id === id);
  if (!f) return null;
  f.name = checkName(data, f.kind, name, id);
  await write(game, data);
  return f;
}

// the folder goes; what was in it stays, without a folder
async function remove(game, id) {
  const data = await read(game);
  data.folders = data.folders.filter((f) => f.id !== id);
  await write(game, data);
}

// keys: the items' keys (deps.keyOf); folderId null takes them out
async function move(game, kind, keys, folderId) {
  const data = await read(game);
  if (folderId && !data.folders.some((f) => f.id === folderId && f.kind === kind)) throw new UserError('Esa carpeta ya no existe');
  for (const k of keys.slice(0, 5000)) {
    if (folderId) data.items[itemKey(kind, k)] = folderId;
    else delete data.items[itemKey(kind, k)];
  }
  await write(game, data);
}

// the folders of a kind, in order, and the folder of each key
function forKind(data, kind) {
  const folders = data.folders.filter((f) => f.kind === kind);
  const of = (key) => data.items[itemKey(kind, key)] || null;
  return { folders, of };
}

module.exports = { KINDS, read, create, rename, remove, move, forKind, itemKey };
