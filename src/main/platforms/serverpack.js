// "Mods para servidor": of a profile's mods, the ones a dedicated server also
// needs, and a .zip with them and the configuration the server reads, so a
// server can be set up from a modpack (or a profile made by hand) without
// looking up mod by mod which ones are client-only.
//
// What says where a mod runs, strongest first:
//   1. the jar itself: Fabric / Quilt "environment": "client", Forge's
//      clientSideOnly, NeoForge's displayTest = IGNORE_SERVER_VERSION;
//   2. Modrinth (server_side of the project, found by the file's hash or by
//      the profile's metadata), then CurseForge (a file marked only "Client");
//   3. what Prism's metadata wrote when the mod was installed;
//   4. a short list of well known client-only mods, for jars no platform knows.
// A mod nothing says anything about goes to the server, marked as not
// confirmed: a missing mod stops a server, an extra one rarely does.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { modrinth } = require('./modrinth');
const { curseforge } = require('./curseforge');
const zip = require('../util/zip');
const { hashFile, curseFingerprint } = require('../util/hash');
const { exists, listDir, isCrashDump, isInside } = require('../util/fsx');
const { isPlainFileName } = require('../util/safepath');
const { gameDirOf } = require('../prism/instances');
const { readMetadata, readModInfo } = require('../prism/content');
const { IniFile } = require('../util/ini');
const { UserError, tr } = require('../../shared/usertext');

const SUPPORTED = new Set(['required', 'optional']);

// Mod ids / project slugs of mods that only run in the game. Compared without
// "-", "_" or spaces, so "sodium-extra", "sodium_extra" and "sodiumextra" match.
const CLIENT_ONLY = new Set(
  [
    'sodium', 'sodium-extra', 'reeses-sodium-options', 'iris', 'oculus', 'embeddium', 'rubidium', 'magnesium', 'indium', 'nvidium',
    'optifine', 'optifabric', 'continuity', 'entityculling', 'moreculling', 'cullleaves', 'enhancedblockentities', 'immediatelyfast', 'badoptimizations',
    'dynamic-fps', 'fpsreducer', 'lambdynlights', 'dynamiclights', 'sodiumdynamiclights', 'ryoamiclights',
    'modmenu', 'betterf3', 'controlling', 'mousetweaks', 'zoomify', 'okzoomer', 'logicalzoom', 'borderlessmining', 'fullbrightnesstoggle',
    'notenoughanimations', 'skinlayers3d', '3dskinlayers', 'capes', 'chatheads', 'betterpingdisplay', 'toastcontrol', 'tooltipfix', 'legendarytooltips', 'enchdesc',
    'ambientsounds', 'presencefootsteps', 'soundphysics', 'sound-physics-remastered', 'drippyloadingscreen', 'fancymenu', 'yungsmenutweaks', 'blur', 'puzzle', 'polytone',
    'citresewn', 'cit-resewn', 'entity-texture-features', 'entity-model-features', 'animatica', 'fabrishot', 'replaymod', 'worldeditcui', 'bettermounthud',
  ].map((s) => s.replace(/[-_\s]/g, '')),
);
const norm = (s) => String(s || '').toLowerCase().replace(/[-_\s]/g, '');

// Folders of the profile a server also reads (configuration and scripts).
// The global data packs folder of Prism, when it has one, is added on top.
const SERVER_FOLDERS = ['config', 'defaultconfigs', 'kubejs', 'scripts', 'openloader', 'global_packs', 'paxi'];
// …except what inside them is only for the game
const CLIENT_PATHS = ['kubejs/assets', 'kubejs/client_scripts', 'config/fancymenu', 'config/drippyloadingscreen'];

// Where each loader's server comes from (written in the .zip's instructions)
const LOADER_SERVER = {
  fabric: 'https://fabricmc.net/use/server/',
  quilt: 'https://quiltmc.org/install/server/',
  forge: 'https://files.minecraftforge.net/',
  neoforge: 'https://neoforged.net/',
};

// signals: { jar, modrinth: { client, server } | null, curseforge, metaSide, ids: [] }
// -> { server: boolean, source: 'jar' | 'modrinth' | 'curseforge' | 'metadata' | 'list' | 'unknown', sure }
function classifyMod(s) {
  const mr = s.modrinth || null;
  if (s.jar === 'client') return { server: false, source: 'jar', sure: true };
  if (mr && mr.server === 'unsupported') return { server: false, source: 'modrinth', sure: true };
  if (mr && SUPPORTED.has(mr.server)) return { server: true, source: 'modrinth', sure: true };
  if (s.curseforge === 'client') return { server: false, source: 'curseforge', sure: true };
  if (s.curseforge === 'server' || s.curseforge === 'both') return { server: true, source: 'curseforge', sure: true };
  if (s.metaSide === 'client') return { server: false, source: 'metadata', sure: true };
  if (s.metaSide === 'server') return { server: true, source: 'metadata', sure: true };
  if ((s.ids || []).some((id) => id && CLIENT_ONLY.has(norm(id)))) return { server: false, source: 'list', sure: true };
  if (s.jar === 'server') return { server: true, source: 'jar', sure: true };
  return { server: true, source: 'unknown', sure: false };
}

// The steps to start the server, in Spanish and in English (the .zip goes to
// whoever runs the server, whatever language Havi Hub is in)
function readme({ name, mcVersion, loader, included, left }) {
  const l = loader && LOADER_SERVER[loader.id] ? loader : null;
  const loaderLine = l ? `${l.name} ${l.version}` : loader ? `${loader.name} ${loader.version}` : 'Vanilla';
  const list = (arr) => (arr.length ? arr.map((m) => `  - ${m.name} (${m.fileName})`).join('\n') : '  -');
  return [
    `${name} — servidor / server`,
    '',
    `Minecraft ${mcVersion || '?'} · ${loaderLine}`,
    '',
    '== Español ==',
    `1. Instala un servidor de ${loaderLine} para Minecraft ${mcVersion || '?'}${l ? ` (${LOADER_SERVER[l.id]})` : ''}.`,
    '2. Copia el contenido de este .zip en la carpeta del servidor (mods/, config/…).',
    '3. Inicia el servidor una vez, acepta el EULA en eula.txt y vuelve a iniciarlo.',
    'Los mods marcados como "sin confirmar" no dicen dónde funcionan; si el servidor no arranca por uno de ellos, quítalo de mods/.',
    '',
    '== English ==',
    `1. Install a ${loaderLine} server for Minecraft ${mcVersion || '?'}${l ? ` (${LOADER_SERVER[l.id]})` : ''}.`,
    '2. Copy the contents of this .zip into the server folder (mods/, config/…).',
    '3. Start the server once, accept the EULA in eula.txt and start it again.',
    'Mods marked "not confirmed" don\'t say where they run; if the server fails to start because of one, remove it from mods/.',
    '',
    `== Mods del servidor / Server mods (${included.length}) ==`,
    list(included.map((m) => ({ ...m, name: m.sure ? m.name : `${m.name} [sin confirmar / not confirmed]` }))),
    '',
    `== Solo cliente, no incluidos / Client-only, left out (${left.length}) ==`,
    list(left),
    '',
  ].join('\n');
}

class ServerPack {
  constructor({ instances, tasks }) {
    this.instances = instances;
    this.tasks = tasks;
  }

  // The profile's enabled mods with what each source says about them
  async scan(id) {
    const inst = await this.instances.get(id);
    const game = gameDirOf(inst.root);
    const modsDir = path.join(game, 'mods');
    const meta = await readMetadata(path.join(modsDir, '.index'));
    const mods = [];
    for (const e of await listDir(modsDir)) {
      if (!e.isFile() || !/\.(jar|zip)$/i.test(e.name)) continue; // .disabled ones stay out, as in the game
      const abs = path.join(modsDir, e.name);
      const info = await readModInfo(abs).catch(() => ({}));
      const m = meta.get(e.name.toLowerCase()) || null;
      mods.push({ abs, fileName: e.name, info, meta: m, name: (m && m.name) || info.name || e.name.replace(/\.(jar|zip)$/i, '') });
    }
    return { inst, game, mods };
  }

  // What Modrinth and CurseForge say about each mod (offline: nothing)
  async platformSignals(mods) {
    const out = new Map(mods.map((m) => [m.fileName, { modrinth: null, curseforge: '', slug: '' }]));
    let offline = false;
    // Modrinth: by the file's hash (finds mods from any source), then by metadata
    try {
      const sha1 = new Map();
      for (const m of mods) sha1.set(await hashFile(m.abs, 'sha1'), m);
      const byHash = await modrinth.versionsByHash([...sha1.keys()], 'sha1');
      const projectOf = new Map();
      for (const [h, v] of Object.entries(byHash)) if (sha1.has(h)) projectOf.set(sha1.get(h).fileName, v.projectId);
      for (const m of mods) if (!projectOf.has(m.fileName) && m.meta && m.meta.provider === 'modrinth' && m.meta.projectId) projectOf.set(m.fileName, m.meta.projectId);
      const ids = [...new Set(projectOf.values())];
      // the metadata may name a project by its slug: index both
      const projects = new Map();
      for (const p of ids.length ? await modrinth.projects(ids) : []) {
        projects.set(p.id, p);
        if (p.slug) projects.set(p.slug, p);
      }
      for (const [fileName, pid] of projectOf) {
        const p = projects.get(pid);
        if (p) Object.assign(out.get(fileName), { modrinth: { client: p.clientSide, server: p.serverSide }, slug: p.slug || '' });
      }
    } catch (e) {
      if (e && e.code === 'CANCELLED') throw e;
      offline = true;
    }
    // CurseForge, for what Modrinth didn't settle: the file's own "Client" / "Server" marks
    const rest = mods.filter((m) => {
      const mr = out.get(m.fileName).modrinth;
      return !mr || !(mr.server === 'unsupported' || SUPPORTED.has(mr.server));
    });
    if (rest.length && curseforge.available()) {
      try {
        const byFileId = new Map();
        const unknown = [];
        for (const m of rest) {
          if (m.meta && m.meta.provider === 'curseforge' && m.meta.fileId) byFileId.set(String(m.meta.fileId), m);
          else unknown.push(m);
        }
        for (const f of byFileId.size ? await curseforge.filesByIds([...byFileId.keys()]) : []) {
          const m = byFileId.get(String(f.id));
          if (m) out.get(m.fileName).curseforge = f.env || '';
        }
        if (unknown.length) {
          const fps = new Map();
          for (const m of unknown) fps.set(await curseFingerprint(m.abs), m);
          for (const r of await curseforge.fingerprints([...fps.keys()])) {
            const m = fps.get(r.file.files[0].fingerprint);
            if (m) out.get(m.fileName).curseforge = r.file.env || '';
          }
        }
      } catch (e) {
        if (e && e.code === 'CANCELLED') throw e;
      }
    }
    return { signals: out, offline };
  }

  // What the export would carry: each mod with whether it goes to the server
  // and why, and the configuration folders found
  async preview(id) {
    const { inst, game, mods } = await this.scan(id);
    const { signals, offline } = await this.platformSignals(mods);
    const list = mods.map((m) => {
      const p = signals.get(m.fileName);
      const metaSide = m.meta && (m.meta.side === 'client' || m.meta.side === 'server') ? m.meta.side : '';
      const c = classifyMod({ jar: m.info.env || '', modrinth: p.modrinth, curseforge: p.curseforge, metaSide, ids: [m.info.modId, m.meta && m.meta.slug, p.slug] });
      return { fileName: m.fileName, name: m.name, version: (m.meta && m.meta.versionNumber) || m.info.version || '', provider: (m.meta && m.meta.provider) || '', ...c };
    });
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const folders = await this.configFolders(inst, game);
    return { name: inst.name, mcVersion: inst.mcVersion, loader: inst.loader ? { id: inst.loader.id, name: inst.loader.name, version: inst.loader.version } : null, mods: list, folders, offline };
  }

  // The folders a server reads that this profile has (relative to its game folder)
  async configFolders(inst, game) {
    const found = [];
    for (const f of SERVER_FOLDERS) if (await exists(path.join(game, f))) found.push(f);
    const cfg = await IniFile.load(path.join(inst.root, 'instance.cfg')).catch(() => null);
    const global = cfg ? String(cfg.get('GlobalDataPacksPath', '') || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
    // only a folder inside the profile, never ../ or an absolute path
    if (global && !global.split('/').includes('..') && !/^[a-z]:/i.test(global) && !found.some((f) => global === f || global.startsWith(`${f}/`)) && (await exists(path.join(game, global)))) found.push(global);
    return found;
  }

  // mods: the file names chosen in the dialog; without it, what preview suggests.
  // Only enabled mods of the profile's mods folder count, whatever is asked.
  async export(id, dest, { mods: chosen } = {}) {
    const inst = await this.instances.get(id);
    return this.tasks.run(tr('Exportando {name} (servidor)', { name: inst.name }), { kind: 'export', instanceId: id }, async (task) => {
      task.progress(0, tr('Buscando qué mods van en el servidor…'));
      const game = gameDirOf(inst.root);
      // (where it is now: a mod of an open game could change it, or a file in it, for a link)
      const realGame = await fsp.realpath(game).catch(() => game);
      const mods = await fsp.realpath(path.join(game, 'mods')).catch(() => path.join(realGame, 'mods'));
      const root = isInside(mods, realGame) ? realGame : mods; // (the person's own, on another disk)
      const pv = await this.preview(id);
      const wanted = Array.isArray(chosen) ? new Set(chosen.filter((n) => typeof n === 'string' && isPlainFileName(n))) : null;
      const included = [];
      const left = [];
      for (const m of pv.mods) ((wanted ? wanted.has(m.fileName) : m.server) ? included : left).push(m);
      if (!included.length && !pv.folders.length) throw new UserError('Este perfil no tiene mods ni configuración para un servidor.');
      task.progress(0.5, tr('Creando el archivo…'));
      const items = included.map((m) => ({ abs: path.join(mods, m.fileName), name: `mods/${m.fileName}`, root, strict: true }));
      for (const folder of pv.folders) {
        const skip = (rel) => {
          const full = `${folder}/${rel}`;
          return CLIENT_PATHS.some((c) => full === c || full.startsWith(`${c}/`)) || rel.endsWith('.part') || rel.split('/').includes('.cache') || isCrashDump(full);
        };
        items.push(...(await zip.collectFiles(path.join(game, folder), `${folder}/`, skip, game)));
      }
      items.push({ name: 'LEEME-SERVIDOR.txt', buffer: Buffer.from(readme({ name: inst.name, mcVersion: pv.mcVersion, loader: pv.loader, included, left }), 'utf8') });
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await zip.writeZip(dest, items);
      return { dest, mods: included.length, left: left.length };
    });
  }
}

module.exports = { ServerPack, classifyMod, CLIENT_ONLY, SERVER_FOLDERS };
