// Everything this computer knows that can help fill in Havi Hub's lists of
// notes (mods, modpacks and servers), in one zip the person saves and
// passes on as they like; nothing is sent by itself.
//
//   LEEME.txt          what each file is
//   mod-notes.json     the notes about mods and modpacks in review: found in
//                      games and written by the person (modreview.js), in
//                      the format of shared/mod-notes.json
//   server-notes.json  the notes about servers the person wrote
//                      (serverreview.js), in the format of
//                      shared/server-notes.json
//   mods.json          every mod of every profile, once (by its SHA-1): its
//                      project, the signs in its code (jarinfo.js) and what
//                      it did in the recorded games (activity.js): the
//                      servers it connected to, the programs it started and
//                      the files it used outside the game and the system
//   modpacks.json      the profiles made from a modpack: which one, and the
//                      mods they have now
//
// What could say who the person is stays out: their folder is written as ~
// and their user name as <usuario> (modreview.js tidyPath), the local
// network's addresses are left out, and profiles are named only by their
// modpack.
const os = require('node:os');
const { hashFile } = require('./util/hash');
const { tidyPath, isLocal } = require('./modreview');
const { cleanText } = require('../shared/limits');

// at most this many of each kind of thing a mod did
const MAX_TARGETS = 50;

const README = `Havi Hub: datos para las listas de avisos
==========================================

Este archivo lo creó Havi Hub en tu PC. No se envió a ninguna parte: tú decides a quién pasarlo.
Sirve para llenar las listas de avisos de Havi Hub (mods, modpacks y servidores).

- mod-notes.json: los avisos sobre mods y modpacks en revisión: los que Havi Hub detectó en tus
  partidas y los que escribiste tú. Mismo formato que src/shared/mod-notes.json. A los detectados
  les falta la fuente (evidence).
- server-notes.json: los avisos sobre servidores que escribiste tú. Mismo formato que
  src/shared/server-notes.json.
- mods.json: cada mod de tus perfiles, una vez (por su SHA-1): su proyecto en Modrinth o
  CurseForge, las señales de su código que Havi Hub revisó y lo que hizo en las partidas grabadas
  (activa la Actividad del perfil para grabarlas): a qué servidores se conectó, qué programas
  inició y qué archivos usó fuera del juego y del sistema.
- modpacks.json: los perfiles hechos desde un modpack: cuál es y los mods que tienen ahora (pueden
  incluir mods que añadiste tú).

Tu carpeta personal aparece como ~ y tu nombre de usuario como <usuario>. No van las direcciones
de tu red local ni los nombres de tus perfiles.
`;

const hostPort = (target) => {
  const s = String(target || '');
  const i = s.lastIndexOf(':');
  return i > 0 && /^\d+$/.test(s.slice(i + 1)) ? [s.slice(0, i).replace(/^\[|\]$/g, ''), s.slice(i + 1)] : [s, ''];
};

// what a mod did in the recorded games: { net, exec, files }, from the
// items of every record (activity.js), added up
function addActivity(into, it, home) {
  const classes = Array.isArray(it.classes) ? it.classes.slice(0, 3).map((c) => cleanText(c, 200)) : [];
  const n = Number(it.n) || 1;
  const bytes = Number(it.bytes) || 0;
  let list;
  let key;
  let row;
  if (it.kind === 'net') {
    const [host, port] = hostPort(it.target);
    if (!host || isLocal(host)) return;
    list = into.net;
    key = `${host}:${port}`;
    row = { host: cleanText(host, 253), port: port ? Number(port) : null };
  } else if (it.kind === 'exec') {
    list = into.exec;
    key = tidyPath(it.target, home);
    row = { program: key };
  } else if ((it.kind === 'read' || it.kind === 'write') && (it.place === 'home' || it.place === 'other')) {
    list = into.files;
    key = `${it.kind}:${tidyPath(it.target, home)}`;
    row = { kind: it.kind, place: it.place, path: tidyPath(it.target, home) };
  } else return;
  const cur = list.get(key);
  if (cur) {
    cur.n += n;
    if (bytes) cur.bytes = (cur.bytes || 0) + bytes;
    for (const c of classes) if (!cur.classes.includes(c) && cur.classes.length < 3) cur.classes.push(c);
  } else if (list.size < MAX_TARGETS) list.set(key, { ...row, n, ...(bytes ? { bytes } : {}), classes });
}

// projects of a mod of a profile (content.js item)
function projectOf(item) {
  const m = item.meta;
  if (!m || (m.provider !== 'modrinth' && m.provider !== 'curseforge')) return {};
  return { [m.provider]: { id: cleanText(m.projectId, 64), ...(m.slug ? { slug: cleanText(m.slug, 128) } : {}) } };
}

// The files of the export ([{ name, buffer }]). deps: { instances,
// content, activity, jarinfo, modreview, serverreview }; task: progress
async function buildExport(deps, { home = os.homedir(), now = Date.now(), task = null } = {}) {
  const { instances, content, activity, jarinfo, modreview, serverreview } = deps;
  const mods = new Map(); // sha1 (or file name) → entry
  const packs = [];
  const signs = jarinfo ? await jarinfo.load().catch(() => ({})) : {};
  const list = instances ? (await instances.list()).instances.filter((i) => !i.broken) : [];
  for (let i = 0; i < list.length; i++) {
    const inst = list[i];
    if (task) task.progress(i / Math.max(1, list.length), cleanText(inst.name, 64));
    const { items } = await content.list(inst.id, 'mods').catch(() => ({ items: [] }));
    const byFile = new Map();
    for (const it of items) {
      if (it.isDir || !/\.jar(\.disabled)?$/i.test(it.baseName)) continue;
      const sha1 = await hashFile(it.path, 'sha1').catch(() => '');
      const key = sha1 || `file:${it.baseName.toLowerCase()}`;
      let e = mods.get(key);
      if (!e) {
        const info = sha1 ? signs[sha1] : null;
        e = {
          name: cleanText(it.name || it.baseName, 128),
          version: cleanText(it.version, 64),
          file: cleanText(it.baseName, 200),
          ...(it.modId ? { modId: cleanText(it.modId, 128) } : {}),
          ...(sha1 ? { sha1 } : {}),
          ...projectOf(it),
          // what Havi Hub found in its code (security.js), if it looked
          code: info ? { risk: info.risk || 'none', signs: Array.isArray(info.signs) ? info.signs : [] } : null,
          activity: { net: new Map(), exec: new Map(), files: new Map() },
          profiles: 0,
        };
        mods.set(key, e);
      }
      e.profiles++;
      byFile.set(it.baseName, e);
    }
    // what its mods did in the recorded games
    const records = activity ? await activity.list(inst.id).catch(() => []) : [];
    for (const r of records) for (const it of r.items || []) {
      const e = it.file && byFile.get(it.file);
      if (e) addActivity(e.activity, it, home);
    }
    // a profile made from a modpack: which one, and its mods now
    const m = inst.managed;
    if (m && m.id) {
      packs.push({
        name: cleanText(m.name, 128),
        source: m.type === 'flame' ? 'curseforge' : 'modrinth',
        id: cleanText(m.id, 64),
        version: cleanText(m.versionName, 64),
        versionId: cleanText(m.versionId, 64),
        mods: [...byFile.values()].map((e) => ({ name: e.name, ...(e.sha1 ? { sha1: e.sha1 } : { file: e.file }) })),
      });
    }
  }
  const asList = (map) => [...map.values()].sort((a, b) => b.n - a.n);
  const modsOut = [...mods.values()]
    .map(({ activity: a, ...e }) => {
      const did = { net: asList(a.net), exec: asList(a.exec), files: asList(a.files) };
      return { ...e, ...(did.net.length || did.exec.length || did.files.length ? { activity: did } : {}) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const json = (v) => Buffer.from(JSON.stringify(v, null, 2) + '\n');
  const generated = new Date(now).toISOString();
  return [
    { name: 'LEEME.txt', buffer: Buffer.from(README) },
    { name: 'mod-notes.json', buffer: json(modreview ? await modreview.exportList() : { version: 1, mods: [] }) },
    { name: 'server-notes.json', buffer: json(serverreview ? await serverreview.exportList() : { version: 1, servers: [] }) },
    { name: 'mods.json', buffer: json({ generated, mods: modsOut }) },
    { name: 'modpacks.json', buffer: json({ generated, modpacks: packs }) },
  ];
}

module.exports = { buildExport, addActivity };
