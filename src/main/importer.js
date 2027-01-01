// Import instances (with their groups, images, accounts and skins) from an
// existing Prism Launcher / PolyMC / MultiMC installation into Havi Hub's
// own data folder. Copying is the default; moving frees the space instantly
// when both folders are on the same drive.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { PrismContext, dataDirCandidates, isPrismDataDir } = require('./prism/paths');
const { Instances } = require('./prism/instances');
const groups = require('./prism/groups');
const unfinished = require('./prism/unfinished');
const kept = require('./prism/kept');
const { IniFile } = require('./util/ini');
const { exists, listDir, readFolder, isMissing, uniqueDirName, makeUniqueDir, isInside, readJson, writeJson, parseLenientJson, safeName, onDisk } = require('./util/fsx');
const { renameOver } = require('./util/gamefs');
const { needRoom } = require('./util/zip');
const { mergeAccounts } = require('./engine');
const cfImport = require('./importers/curseforge');
const mrImport = require('./importers/modrinth');
// launchers whose profiles are folders with a file describing each: read the
// same way (importers/*.js)
const FOLDER_SOURCES = {
  curseforge: { reader: cfImport, label: 'CurseForge', none: 'Ahí no hay perfiles. Elige la carpeta "Instances" de CurseForge.' },
  atlauncher: { reader: require('./importers/atlauncher'), label: 'ATLauncher', none: 'Ahí no hay perfiles. Elige la carpeta de ATLauncher que tiene "instances".' },
  ftb: { reader: require('./importers/ftb'), label: 'FTB App', none: 'Ahí no hay perfiles. Elige la carpeta ".ftba" de la FTB App.' },
  technic: { reader: require('./importers/technic'), label: 'Technic', none: 'Ahí no hay modpacks. Elige la carpeta ".technic".' },
};
const { followProfile } = require('./sync');
const { writeMetadata } = require('./prism/content');
const { isPlainFileName } = require('./util/safepath');
const { hashFile } = require('./util/hash');
const { fileUrl } = require('./urls');
const { throwIfCancelled } = require('./util/cancel');
const { cleanEnv, parseEnv } = require('../shared/envvars');
const { riskyLaunchSettings, dropLaunchSettings, isRiskyEnv } = require('./prism/launchsettings');
const { UserError, tr, textOf } = require('../shared/usertext');

const LOADER_INFO = {
  fabric: { uid: 'net.fabricmc.fabric-loader', name: 'Fabric' },
  quilt: { uid: 'org.quiltmc.quilt-loader', name: 'Quilt' },
  forge: { uid: 'net.minecraftforge', name: 'Forge' },
  neoforge: { uid: 'net.neoforged', name: 'NeoForge' },
};
const SOURCE_LABEL = { curseforge: 'CurseForge', modrinth: 'Modrinth', atlauncher: 'ATLauncher', ftb: 'FTB App', technic: 'Technic' };

const ICON_EXTS = ['png', 'svg', 'jpg', 'jpeg', 'webp', 'gif', 'ico'];

// The general settings brought from another Prism Launcher: how games start
// (Java, memory, arguments, variables, commands, native libraries, window,
// console, play time). Havi Hub's own (theme, language, folders, keys) stay.
const GLOBAL_KEYS = [
  'JavaPath', 'AutomaticJavaSwitch', 'AutomaticJavaDownload', 'IgnoreJavaCompatibility',
  'MinMemAlloc', 'MaxMemAlloc', 'PermGen', 'LowMemWarning', 'JvmArgs', 'Env',
  'PreLaunchCommand', 'WrapperCommand', 'PostExitCommand',
  'UseNativeGLFW', 'CustomGLFWPath', 'UseNativeOpenAL', 'CustomOpenALPath', 'OnlineFixes',
  'EnableFeralGamemode', 'EnableMangoHud', 'UseDiscreteGpu', 'UseZink',
  'LaunchMaximized', 'MinecraftWinWidth', 'MinecraftWinHeight',
  'ShowConsole', 'AutoCloseConsole', 'RecordGameTime', 'ShowGameTime', 'ShowGlobalGameTime',
];

// how the import dialog names them (see globalGroups)
const GLOBAL_GROUP = {
  JavaPath: 'java', AutomaticJavaSwitch: 'java', AutomaticJavaDownload: 'java', IgnoreJavaCompatibility: 'java',
  MinMemAlloc: 'memory', MaxMemAlloc: 'memory', PermGen: 'memory', LowMemWarning: 'memory',
  JvmArgs: 'args', Env: 'env', PreLaunchCommand: 'commands', WrapperCommand: 'commands', PostExitCommand: 'commands',
};

function otherLauncherDirs() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [path.join(appdata, 'PolyMC'), path.join(appdata, 'MultiMC')];
  }
  if (process.platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'PolyMC')];
  return [path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'PolyMC'), path.join(home, '.local', 'share', 'multimc')];
}

// strict (what is going to be copied): anything that can't be read is an
// error, never left out
async function walkFiles(dir, { strict = false } = {}) {
  const files = [];
  const dirs = [];
  let bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const ent of await (strict ? readFolder : listDir)(cur)) {
      const full = path.join(cur, ent.name);
      const unreadable = (code) => new UserError('No se pudo leer {name}', { name: ent.name }, { code });
      // (Linux: a name whose bytes are not text can't be asked for again)
      if (strict && ent.name.includes('\uFFFD') && !(await fsp.lstat(full).catch(() => null))) throw unreadable('ENOENT');
      if (ent.isDirectory()) {
        stack.push(full);
        dirs.push(full);
      } else if (ent.isFile()) {
        const st = await fsp.stat(full).catch((e) => {
          if (strict && !isMissing(e)) throw unreadable(e.code);
          return null;
        });
        if (st) {
          files.push({ full, size: st.size });
          bytes += st.size;
        }
      } else if (ent.isSymbolicLink()) files.push({ full, size: 0, link: true });
    }
  }
  return { files, dirs, bytes };
}

class Importer {
  constructor({ ctxProvider, appConfig, tasks, emit, allowRoot }) {
    this.ctxProvider = ctxProvider;
    this.appConfig = appConfig;
    this.tasks = tasks;
    this.emit = emit;
    this.allowRoot = allowRoot || (() => {});
  }

  label(dir) {
    const base = path.basename(dir).toLowerCase();
    if (base.includes('polymc')) return 'PolyMC';
    if (base.includes('multimc')) return 'MultiMC';
    return 'Prism Launcher';
  }

  async detect() {
    const own = this.ctxProvider() ? path.resolve(this.ctxProvider().dataDir) : '';
    const seen = new Set();
    const out = [];
    const extra = (process.env.HAVIHUB_IMPORT_DIRS || '').split(path.delimiter).filter(Boolean);
    // (the tests, with the network stand-in: only their own folders, never
    // the launchers of the computer they run on)
    const dirs = process.env.HAVIHUB_MOCK_NET ? extra : [...extra, ...dataDirCandidates(), ...otherLauncherDirs()];
    for (const dir of dirs) {
      const abs = path.resolve(dir);
      if (seen.has(abs.toLowerCase()) || abs === own || !(await isPrismDataDir(abs))) continue;
      seen.add(abs.toLowerCase());
      let count = 0;
      try {
        const ctx = new PrismContext(abs, null);
        for (const d of (await ctx.dirs()).instanceDirs) {
          for (const ent of await listDir(d)) if (ent.isDirectory() && (await exists(path.join(d, ent.name, 'instance.cfg')))) count++;
        }
      } catch {
        /* unreadable */
      }
      out.push({ dataDir: abs, label: this.label(abs), count, shared: await this.isShared(abs) });
    }
    return out;
  }

  // true when Havi Hub already uses this installation's profiles folder
  async isShared(srcDir) {
    const ctx = this.ctxProvider();
    if (!ctx) return false;
    try {
      const own = (await ctx.dirs()).primaryInstanceDir;
      const theirs = (await new PrismContext(path.resolve(srcDir), null).dirs()).primaryInstanceDir;
      return path.resolve(own).toLowerCase() === path.resolve(theirs).toLowerCase();
    } catch {
      return false;
    }
  }

  async refuseShared(srcDir) {
    if (await this.isShared(srcDir)) {
      const e = new UserError('Ya compartes tus perfiles con este Prism Launcher: no hace falta importarlos.');
      e.code = 'SHARED';
      throw e;
    }
  }

  async list(srcDir) {
    await this.refuseShared(srcDir);
    if (!(await isPrismDataDir(srcDir))) {
      const e = new UserError('Esa carpeta no es de Prism Launcher: no tiene prismlauncher.cfg ni instances.');
      e.code = 'BAD_SOURCE';
      throw e;
    }
    const src = new PrismContext(path.resolve(srcDir), null);
    const d = await src.dirs();
    this.allowRoot([src.dataDir, ...d.instanceDirs, d.iconsDir]);
    const { instances, groups: groupNames } = await new Instances(src, this.appConfig).list();
    const ctx = this.ctxProvider();
    const ownIds = new Set();
    if (ctx) for (const dir of (await ctx.dirs()).instanceDirs) for (const ent of await listDir(dir)) ownIds.add(ent.name);
    const accounts = await readJson(src.accountsFile(), { accounts: [] });
    const skinsIndex = await readJson(path.join(d.skinsDir, 'index.json'), { skins: [] });
    return {
      dataDir: src.dataDir,
      label: this.label(src.dataDir),
      instances: instances.filter((i) => !i.broken).map((i) => ({ ...i, exists: ownIds.has(i.id) })),
      groups: groupNames,
      accounts: (accounts.accounts || []).filter((a) => a.profile && a.profile.name).map((a) => ({ name: a.profile.name, type: a.type || 'MSA' })),
      skins: Array.isArray(skinsIndex.skins) ? skinsIndex.skins.length : 0,
      settings: await this.globalGroups(src, ctx),
    };
  }

  async sizes(srcDir, ids) {
    const src = new PrismContext(path.resolve(srcDir), null);
    const insts = new Instances(src, this.appConfig);
    const out = {};
    for (const id of ids) {
      try {
        out[id] = (await walkFiles(await insts.locate(id))).bytes;
      } catch {
        out[id] = null;
      }
    }
    return out;
  }

  // opts: { srcDir, ids, move, accounts, skins, groups, shared, globals }
  async run(opts) {
    const ctx = this.ctxProvider();
    if (!ctx) throw new UserError('La carpeta de datos no está disponible.');
    await this.refuseShared(opts.srcDir);
    const src = new PrismContext(path.resolve(opts.srcDir), null);
    const srcInstances = new Instances(src, this.appConfig);
    const srcDirs = await src.dirs();
    const ownDirs = await ctx.dirs();
    await fsp.mkdir(ownDirs.primaryInstanceDir, { recursive: true });
    const srcGroups = opts.groups !== false ? await groups.loadGroupsSafe(src) : null;
    const label = this.label(src.dataDir);

    return this.tasks.run(tr('Importando desde {from}', { from: label }), { kind: 'import' }, async (task) => {
      const plan = [];
      let totalBytes = 0;
      task.progress(0, tr('Calculando tamaño…'));
      for (const id of opts.ids || []) {
        const root = await srcInstances.locate(id);
        if (!opts.move) totalBytes += (await walkFiles(root)).bytes;
        plan.push({ id, root });
      }
      let doneBytes = 0;
      const imported = [];
      const failed = [];
      for (const item of plan) {
        task.check(); // stopped: the profiles already copied stay, the rest is skipped
        // (moved, it takes the name itself: Windows doesn't rename onto a folder)
        const destId = await (opts.move ? uniqueDirName : makeUniqueDir)(ownDirs.primaryInstanceDir, item.id);
        await new Instances(ctx, this.appConfig).newId(destId);
        const dest = path.join(ownDirs.primaryInstanceDir, destId);
        task.progress(totalBytes ? doneBytes / totalBytes : imported.length / plan.length, item.id);
        const onBytes = (n) => {
          doneBytes += n;
          task.progress(totalBytes ? doneBytes / totalBytes : 0, `${item.id} · ${Math.round(doneBytes / 1048576)} / ${Math.round(totalBytes / 1048576)} MB`);
        };
        try {
          if (opts.move) {
            await moveTree(item.root, dest, { onBytes, onTotal: (n) => (totalBytes += n) });
            await followProfile(this.appConfig, item.root, dest, destId);
            // its restore points and history, from when the profiles were shared
            const { prismDir } = this.appConfig.get().sharedInstances || {};
            if (prismDir && path.resolve(prismDir) === src.dataDir) await kept.follow({ dataDir: ctx.dataDir, appConfig: this.appConfig }, 'prism', item.id, destId);
          } else {
            await unfinished.begin(dest, { copy: true });
            await copyTree(item.root, dest, { skip: new Set([unfinished.NOTE]), onBytes });
          }
          await this.fixInstance(dest, src, srcDirs, ownDirs, opts.shared !== false);
          if (srcGroups) {
            const g = srcGroups.map.get(item.id);
            if (g) await groups.setInstanceGroup(ctx, destId, g);
          }
          if (opts.move && srcGroups) await groups.removeInstance(src, item.id).catch(() => {});
          await unfinished.end(dest);
          imported.push({ from: item.id, id: destId });
        } catch (e) {
          if (!opts.move) await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
          if (task.cancelled()) {
            this.emit('instances:changed', {});
            throw e;
          }
          failed.push({ id: item.id, error: textOf(e) });
        }
      }
      let accounts = 0;
      let accountIds = [];
      if (opts.accounts) {
        try {
          const data = parseLenientJson(await fsp.readFile(src.accountsFile(), 'utf8'));
          const list = (data.accounts || []).filter((a) => a.profile && a.profile.id);
          if (list.length) {
            await mergeAccounts(ctx.accountsFile(), list);
            accounts = list.length;
            accountIds = list.map((a) => a.profile.id);
          }
        } catch {
          /* no accounts */
        }
      }
      let skins = 0;
      if (opts.skins) skins = await this.copySkins(srcDirs.skinsDir, ownDirs.skinsDir).catch(() => 0);
      let globals = 0;
      if (opts.globals !== false) globals = await this.copyGlobals(src, ctx, opts.shared !== false).catch(() => 0);
      // Game files Prism already downloaded (assets, libraries, Java…): linked,
      // not copied, so the first launch doesn't download them again
      let shared = 0;
      if (opts.shared !== false) {
        shared = await this.linkShared(src.dataDir, ctx.dataDir, (n) => task.progress(1, tr('Reusando archivos del juego ya descargados… {n}', { n }))).catch(() => 0);
      }
      task.progress(1, '');
      this.emit('instances:changed', {});
      if (accounts) this.emit('accounts:changed', {});
      if (skins) this.emit('skins:changed', {});
      return { imported, failed, accounts, accountIds, skins, shared, globals };
    });
  }

  // A path inside the other installation (its own Java, say) points to the
  // same file in Havi Hub's folder when those files were brought too
  movePath(p, src, ctx, linked) {
    if (!p || !linked || !isInside(p, src.dataDir) || !fs.existsSync(p)) return p;
    return path.join(ctx.dataDir, path.relative(src.dataDir, p));
  }

  // the other installation's global settings that differ from Havi Hub's: [key, value]
  async globalChanges(src, ctx, linked, from, to) {
    const out = [];
    for (const key of GLOBAL_KEYS) {
      if (!from.has(key)) continue;
      let v = from.get(key);
      if (key === 'JavaPath') v = this.movePath(v, src, ctx, linked);
      if (key === 'Env') v = cleanEnv(v);
      if (to && String(to.get(key)) === String(v)) continue;
      out.push([key, v]);
    }
    return out;
  }

  async copyGlobals(src, ctx, linked) {
    const from = await src.loadCfg();
    const to = await ctx.loadCfg();
    const changes = await this.globalChanges(src, ctx, linked, from, to);
    if (changes.length)
      await ctx.editCfg((cfg) => {
        for (const [key, v] of changes) cfg.set(key, v);
      });
    return changes.length;
  }

  // What importing the global settings would bring, as the dialog names it
  // ('java', 'memory', 'args', 'env', 'commands', 'other'): nothing when they
  // are the same as Havi Hub's or only empty ones
  async globalGroups(src, ctx) {
    try {
      const from = await src.loadCfg();
      const to = ctx ? await ctx.loadCfg().catch(() => null) : null;
      const groups = new Set();
      for (const [key, v] of await this.globalChanges(src, ctx || src, true, from, to)) {
        const empty = (x) => x === undefined || x === null || String(x) === '' || (key === 'Env' && /^(\{\s*\}|\[\s*\])?$/.test(String(x).trim()));
        if (empty(v) && (!to || empty(to.get(key)))) continue;
        groups.add(GLOBAL_GROUP[key] || 'other');
      }
      return ['java', 'memory', 'args', 'env', 'commands', 'other'].filter((g) => groups.has(g));
    } catch {
      return [];
    }
  }

  // ------------------------------------------------ other launchers
  async detectAll() {
    const prism = await this.detect().catch(() => []);
    const seen = new Set();
    const out = { prism };
    for (const [source, { reader, label }] of Object.entries(FOLDER_SOURCES)) {
      out[source] = [];
      for (const c of reader.candidates()) {
        const root = await reader.resolveRoot(c);
        if (!root || seen.has(root.toLowerCase()) || !(await exists(root))) continue;
        seen.add(root.toLowerCase());
        const list = await reader.listProfiles(root).catch(() => []);
        if (list.length) out[source].push({ dir: root, label, count: list.length });
      }
    }
    const modrinth = [];
    for (const c of mrImport.candidates()) {
      const root = await mrImport.resolveRoot(c);
      if (!root || seen.has(root.toLowerCase()) || !(await mrImport.isApp(root))) continue;
      seen.add(root.toLowerCase());
      try {
        const { profiles } = await mrImport.readApp(root);
        if (profiles.length) modrinth.push({ dir: root, label: 'Modrinth', count: profiles.length });
      } catch (e) {
        modrinth.push({ dir: root, label: 'Modrinth', count: 0, error: textOf(e) });
      }
    }
    return { ...out, modrinth };
  }

  // Profiles of another launcher's installation, normalized
  async externalProfiles(source, dir) {
    if (Object.hasOwn(FOLDER_SOURCES, source)) {
      const { reader, none } = FOLDER_SOURCES[source];
      const root = await reader.resolveRoot(dir);
      const profiles = root && (await exists(root)) ? await reader.listProfiles(root) : [];
      if (!profiles.length) throw Object.assign(new UserError(none), { code: 'BAD_SOURCE' });
      return { root, profiles, shared: reader.sharedDirs(root), skip: reader.SKIP };
    }
    if (source === 'modrinth') {
      const root = await mrImport.resolveRoot(dir);
      if (!(await mrImport.isApp(root))) throw Object.assign(new UserError('Esa carpeta no es de la app de Modrinth: no tiene app.db ni profiles.'), { code: 'BAD_SOURCE' });
      const { configDir, profiles, launch } = await mrImport.readApp(root);
      return { root, profiles, launch, shared: mrImport.sharedDirs(configDir), skip: mrImport.SKIP };
    }
    throw new Error(`Origen desconocido: ${source}`);
  }

  async listFrom(source, dir) {
    if (source === 'prism') return { source, ...(await this.list(dir)) };
    const { root, profiles } = await this.externalProfiles(source, dir);
    this.allowRoot([root, ...profiles.map((p) => p.dir), ...profiles.filter((p) => p.image).map((p) => path.dirname(p.image))]);
    const ctx = this.ctxProvider();
    const own = new Set();
    if (ctx) {
      const { instances } = await new Instances(ctx, this.appConfig).list().catch(() => ({ instances: [] }));
      for (const i of instances) own.add(String(i.name).toLowerCase());
    }
    return {
      source,
      dataDir: root,
      label: SOURCE_LABEL[source],
      groups: [...new Set(profiles.map((p) => p.group).filter(Boolean))],
      accounts: [],
      skins: 0,
      instances: profiles.map((p) => ({
        id: p.id,
        name: p.name,
        mcVersion: p.mcVersion,
        loader: p.loader ? { id: p.loader.id, name: LOADER_INFO[p.loader.id].name, version: p.loader.version } : null,
        icon: p.image ? fileUrl(p.image) : null,
        group: p.group || '',
        lastLaunch: p.lastPlayed || 0,
        exists: own.has(String(p.name).toLowerCase()),
        incomplete: Boolean(p.incomplete),
      })),
    };
  }

  async sizesFrom(source, dir, ids) {
    if (source === 'prism') return this.sizes(dir, ids);
    const { profiles } = await this.externalProfiles(source, dir);
    const out = {};
    for (const id of ids) {
      const p = profiles.find((x) => x.id === id);
      out[id] = p ? (await walkFiles(p.dir).catch(() => ({ bytes: null }))).bytes : null;
    }
    return out;
  }

  // What the chosen profiles of another launcher would run on this computer
  // when they start, besides the game (prism/launchsettings.js): [{ key, value }],
  // each with the names of the profiles that have it. The person chooses
  // whether it comes along (opts.launchSettings below).
  async launchSettingsFrom({ source, srcDir, ids }) {
    if (source === 'prism' || !source) return [];
    const { profiles, launch } = await this.externalProfiles(source, srcDir);
    const found = new Map(); // "key=value" → { key, value, names }
    const add = (f, name) => {
      const k = `${f.key}=${f.value}`;
      if (!found.has(k)) found.set(k, { ...f, names: [] });
      if (name) found.get(k).names.push(name);
    };
    const chosen = profiles.filter((p) => (ids || []).includes(p.id));
    for (const p of chosen) for (const f of riskyLaunchSettings(this.convertedCfg(new IniFile(), p, source, launch))) if (!ordinary(p).includes(f.key)) add(f, p.name);
    // (every game's, which go to Havi Hub's general ones)
    if (chosen.length && launch) for (const [name, value] of Object.entries(launch.env || {})) if (isRiskyEnv(name)) add({ key: `Env ${name}`, value });
    return [...found.values()].map(({ key, value, names }) => ({ key: names.length ? `${key} · ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}` : key, value }));
  }

  // opts: { source, srcDir, ids, groups, shared, launchSettings } (+ the Prism
  // options). launchSettings: 'keep' to bring what launchSettingsFrom found;
  // otherwise it stays behind.
  async runFrom(opts) {
    if (opts.source === 'prism' || !opts.source) return this.run(opts);
    const ctx = this.ctxProvider();
    if (!ctx) throw new UserError('La carpeta de datos no está disponible.');
    const { profiles, shared, skip, launch } = await this.externalProfiles(opts.source, opts.srcDir);
    const chosen = profiles.filter((p) => (opts.ids || []).includes(p.id));
    const ownDirs = await ctx.dirs();
    await fsp.mkdir(ownDirs.primaryInstanceDir, { recursive: true });
    const instances = new Instances(ctx, this.appConfig);
    const label = SOURCE_LABEL[opts.source];
    return this.tasks.run(tr('Importando desde {from}', { from: label }), { kind: 'import' }, async (task) => {
      task.progress(0, tr('Calculando tamaño…'));
      let totalBytes = 0;
      for (const p of chosen) {
        // a profile synced by Havi Hub is a link to the shared folder: copy what it points to
        p.dir = await fsp.realpath(p.dir).catch(() => p.dir);
        p.bytes = (await walkFiles(p.dir).catch(() => ({ bytes: 0 }))).bytes;
        totalBytes += p.bytes;
      }
      let doneBytes = 0;
      const imported = [];
      const failed = [];
      for (const p of chosen) {
        const destId = await makeUniqueDir(ownDirs.primaryInstanceDir, safeName(p.name, p.id));
        await instances.newId(destId);
        const dest = path.join(ownDirs.primaryInstanceDir, destId);
        const game = path.join(dest, 'minecraft');
        try {
          await unfinished.begin(dest, { copy: true });
          await copyTree(p.dir, game, {
            skip: new Set([...skip, '.havihub']),
            onBytes: (n) => {
              doneBytes += n;
              task.progress(totalBytes ? doneBytes / totalBytes : 0, `${p.name} · ${Math.round(doneBytes / 1048576)} / ${Math.round(totalBytes / 1048576)} MB`);
            },
          });
          // mods another launcher keeps turned off in a folder of their own: "<name>.disabled" in mods
          for (const [from, to] of p.disabledDirs || []) await this.bringDisabled(path.join(p.dir, from), path.join(game, to)).catch(() => {});
          await this.writeConverted(dest, p, opts.source, launch, { launchSettings: opts.launchSettings });
          if (p.image) {
            const img = await fsp.readFile(p.image).catch(() => null);
            if (img && img.length) await instances.setImage(destId, img).catch(() => {});
          }
          if (opts.source === 'curseforge' && this.appConfig.get().writePrismMetadata !== false) await this.writeCurseMetadata(game, p).catch(() => {});
          if (opts.groups !== false && p.group) await groups.setInstanceGroup(ctx, destId, p.group).catch(() => {});
          await unfinished.end(dest);
          imported.push({ from: p.id, id: destId });
        } catch (e) {
          await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
          if (task.cancelled()) {
            this.emit('instances:changed', {});
            throw e;
          }
          failed.push({ id: p.name, error: textOf(e) });
        }
      }
      const env = Object.fromEntries(Object.entries((launch && launch.env) || {}).filter(([name]) => opts.launchSettings === 'keep' || !isRiskyEnv(name)));
      if (imported.length && Object.keys(env).length) await this.addGlobalEnv(ctx, env).catch(() => {});
      let linked = 0;
      if (opts.shared !== false) {
        for (const [from, name] of shared) {
          linked += await this.linkInto(from, path.join(ctx.dataDir, name), (n) => task.progress(1, tr('Reusando archivos del juego ya descargados… {n}', { n }))).catch(() => 0);
        }
      }
      task.progress(1, '');
      this.emit('instances:changed', {});
      return { imported, failed, accounts: 0, skins: 0, shared: linked };
    });
  }

  // Variables another launcher used for every game join the general ones of
  // Ajustes → Minecraft; one already there keeps its value
  async addGlobalEnv(ctx, env) {
    await ctx.editCfg((cfg) => {
      const current = Object.fromEntries(parseEnv(cfg.get('Env', '')).map((r) => [r.name, r.value]));
      const merged = { ...env, ...current };
      if (Object.keys(merged).length === Object.keys(current).length) return false;
      cfg.set('Env', cleanEnv(JSON.stringify(merged)));
      return true;
    });
  }

  // instance.cfg + mmc-pack.json for a profile from another launcher.
  // launch: what that launcher used for every profile (only the values the
  // person changed); a profile's own setting wins over it. What would run
  // something else on this computer only comes with launchSettings: 'keep'.
  async writeConverted(dest, p, source, launch = {}, { launchSettings } = {}) {
    const cfg = this.convertedCfg(await IniFile.load(path.join(dest, 'instance.cfg')), p, source, launch);
    if (launchSettings !== 'keep') dropLaunchSettings(cfg, { except: ordinary(p) });
    await cfg.save(path.join(dest, 'instance.cfg'));
    const components = [{ uid: 'net.minecraft', version: p.mcVersion, important: true }];
    if (p.loader && LOADER_INFO[p.loader.id]) components.push({ uid: LOADER_INFO[p.loader.id].uid, version: p.loader.version });
    await writeJson(path.join(dest, 'mmc-pack.json'), { components, formatVersion: 1 }, 4);
  }

  // cfg with the settings of a profile from another launcher
  convertedCfg(cfg, p, source, launch) {
    cfg.set('ConfigVersion', '1.3');
    cfg.set('InstanceType', 'OneSix');
    cfg.set('name', p.name);
    cfg.set('iconKey', 'default');
    if (p.lastPlayed) cfg.set('lastLaunchTime', String(Math.round(p.lastPlayed)));
    if (p.played) cfg.set('totalTimePlayed', String(Math.round(p.played)));
    const g = launch || {};
    const memory = p.memory || g.memory || 0;
    if (memory) {
      cfg.set('OverrideMemory', true);
      cfg.set('MaxMemAlloc', String(memory));
    }
    const args = String(p.jvmArgs || '').trim() || String(g.jvmArgs || '').trim();
    if (args) {
      cfg.set('OverrideJavaArgs', true);
      cfg.set('JvmArgs', args);
    }
    if (p.javaPath) {
      cfg.set('OverrideJavaLocation', true);
      cfg.set('AutomaticJava', false);
      cfg.set('JavaPath', p.javaPath);
    }
    // the other launcher's variables for every game go to the general ones
    // (importExternal); a profile gets a list of its own only when it had one,
    // and then with those too, since the engine uses one list or the other
    if (p.env && Object.keys(p.env).length) {
      cfg.set('OverrideEnv', true);
      cfg.set('Env', cleanEnv(JSON.stringify({ ...(g.env || {}), ...p.env })));
    }
    const res = p.resolution || g.resolution || null;
    const full = p.fullscreen === true || (p.fullscreen !== false && g.fullscreen === true);
    if (res || full) {
      cfg.set('OverrideWindow', true);
      if (res) {
        cfg.set('MinecraftWinWidth', res[0]);
        cfg.set('MinecraftWinHeight', res[1]);
      }
      if (full) cfg.set('LaunchMaximized', true);
    }
    const ph = p.hooks || {};
    const gh = g.hooks || {};
    const hooks = { pre: ph.pre || gh.pre || '', wrapper: ph.wrapper || gh.wrapper || '', post: ph.post || gh.post || '' };
    if (hooks.pre || hooks.wrapper || hooks.post) {
      cfg.set('OverrideCommands', true);
      cfg.set('PreLaunchCommand', hooks.pre);
      cfg.set('WrapperCommand', hooks.wrapper);
      cfg.set('PostExitCommand', hooks.post);
    }
    if (p.modpack) {
      cfg.set('ManagedPack', true);
      cfg.set('ManagedPackType', p.modpack.provider || (source === 'curseforge' ? 'flame' : 'modrinth'));
      cfg.set('ManagedPackID', String(p.modpack.projectId));
      cfg.set('ManagedPackVersionID', String(p.modpack.fileId || p.modpack.versionId || ''));
      cfg.set('ManagedPackName', p.modpack.name || p.name);
      if (p.modpack.version) cfg.set('ManagedPackVersionName', p.modpack.version);
    }
    return cfg;
  }

  // CurseForge knows which project each file comes from: keep that, so the
  // mods show their name, author and image and can be updated
  async writeCurseMetadata(game, p) {
    for (const a of p.addons || []) {
      if (!isPlainFileName(a.fileName)) continue;
      for (const folder of ['mods', 'resourcepacks']) {
        let file = path.join(game, folder, a.fileName);
        let name = a.fileName;
        if (!(await exists(file)) && (await exists(`${file}.disabled`))) {
          file = `${file}.disabled`;
          name = `${a.fileName}.disabled`;
        }
        if (!(await exists(file))) continue;
        const hash = a.sha1 || (await hashFile(file, 'sha1').catch(() => ''));
        await writeMetadata(path.join(game, folder, '.index'), {
          slug: a.slug || a.name,
          name: a.name,
          filename: name.replace(/\.disabled$/, ''),
          side: 'both',
          loaders: [],
          mcVersions: a.gameVersions.filter((v) => /^\d/.test(v)),
          releaseType: a.releaseType,
          versionNumber: a.versionNumber,
          hash,
          hashFormat: 'sha1',
          provider: 'curseforge',
          projectId: a.projectId,
          fileId: a.fileId,
          dependencies: [],
        });
        break;
      }
    }
  }

  // A folder of turned-off mods (ATLauncher's disabledmods) into the mods
  // folder, each as "<name>.disabled"; one already there stays
  async bringDisabled(from, to) {
    const files = (await listDir(from)).filter((e) => e.isFile() && isPlainFileName(e.name));
    if (!files.length) return;
    await fsp.mkdir(to, { recursive: true });
    for (const e of files) {
      const name = e.name.endsWith('.disabled') ? e.name : `${e.name}.disabled`;
      const target = path.join(to, name);
      if ((await exists(target)) || (await exists(path.join(to, name.replace(/\.disabled$/, ''))))) continue;
      await fsp.copyFile(path.join(from, e.name), target);
    }
  }

  // Hard links (or copies) files the other launcher already downloaded
  async linkInto(from, to, onProgress) {
    if (!(await exists(from))) return 0;
    let n = 0;
    const { files } = await walkFiles(from);
    for (const f of files) {
      if (f.link) continue;
      const target = path.join(to, path.relative(from, f.full));
      if (await exists(target)) continue;
      await fsp.mkdir(path.dirname(target), { recursive: true });
      try {
        await fsp.link(f.full, target);
      } catch {
        await fsp.copyFile(f.full, target).catch(() => {});
      }
      n++;
      if (onProgress && n % 500 === 0) onProgress(n);
    }
    return n;
  }

  // Make the copy independent from the old installation. A Java the profile
  // picked from the old installation's own folder is the same one in Havi
  // Hub's when the game files were brought (linked); otherwise it stays where
  // it is.
  async fixInstance(dest, src, srcDirs, ownDirs, linked) {
    const cfgPath = path.join(dest, 'instance.cfg');
    const cfg = await IniFile.load(cfgPath);
    let changed = false;
    const java = cfg.get('JavaPath');
    const moved = this.movePath(java, src, this.ctxProvider(), linked);
    if (java && moved !== java) {
      cfg.set('JavaPath', moved);
      changed = true;
    }
    const key = cfg.get('iconKey');
    if (key && key !== 'default') {
      for (const ext of ICON_EXTS) {
        const from = path.join(srcDirs.iconsDir, `${key}.${ext}`);
        if (await exists(from)) {
          const to = path.join(ownDirs.iconsDir, `${key}.${ext}`);
          if (!(await exists(to))) {
            await fsp.mkdir(ownDirs.iconsDir, { recursive: true });
            await fsp.copyFile(from, to);
          }
          break;
        }
      }
    }
    if (changed) await cfg.save(cfgPath);
  }

  async linkShared(fromRoot, toRoot, onProgress) {
    let n = 0;
    for (const name of ['assets', 'libraries', 'meta', 'java']) {
      const from = path.join(fromRoot, name);
      if (!(await exists(from))) continue;
      const { files } = await walkFiles(from);
      for (const f of files) {
        if (f.link) continue;
        const target = path.join(toRoot, name, path.relative(from, f.full));
        if (await exists(target)) continue;
        await fsp.mkdir(path.dirname(target), { recursive: true });
        try {
          await fsp.link(f.full, target);
        } catch {
          await fsp.copyFile(f.full, target).catch(() => {});
        }
        n++;
        if (onProgress && n % 500 === 0) onProgress(n);
      }
    }
    return n;
  }

  async copySkins(fromDir, toDir) {
    if (!(await exists(fromDir))) return 0;
    await fsp.mkdir(toDir, { recursive: true });
    let n = 0;
    for (const ent of await listDir(fromDir)) {
      if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.png')) continue;
      const to = path.join(toDir, ent.name);
      if (await exists(to)) continue;
      await fsp.copyFile(path.join(fromDir, ent.name), to);
      n++;
    }
    const srcIndex = await readJson(path.join(fromDir, 'index.json'), null);
    if (srcIndex && Array.isArray(srcIndex.skins)) {
      const ownFile = path.join(toDir, 'index.json');
      const own = (await readJson(ownFile, null)) || { skins: [] };
      if (!Array.isArray(own.skins)) own.skins = [];
      const names = new Set(own.skins.map((s) => s.name));
      for (const s of srcIndex.skins) if (s && s.name && !names.has(s.name)) own.skins.push(s);
      await writeJson(ownFile, own, 4);
    }
    return n;
  }
}

// What of a profile's launch settings needs no question: the Java chosen for
// it in the other launcher, installed on this computer (not one that is in
// the profile's own folder, where a pack could have put it)
function ordinary(p) {
  const java = String(p.javaPath || '');
  return java && path.isAbsolute(java) && !isInside(java, p.dir) ? ['JavaPath'] : [];
}

// Copies a folder tree, all of it or an error (then what is at `to` is not
// whole: the caller takes it out); top-level names in `skip` are left out
async function copyTree(from, to, { skip = new Set(), onBytes, onTotal } = {}) {
  const tree = await walkFiles(from, { strict: true });
  const goes = (p) => !skip.has(path.relative(from, p).split(path.sep)[0]);
  const files = tree.files.filter((f) => goes(f.full));
  const total = files.reduce((n, f) => n + f.size, 0);
  if (onTotal) onTotal(total);
  await needRoom(to, total, { copying: true });
  for (const f of files) {
    throwIfCancelled();
    const target = path.join(to, path.relative(from, f.full));
    await fsp.mkdir(path.dirname(target), { recursive: true });
    if (f.link) await copyLink(f.full, target, from, to);
    else await fsp.copyFile(f.full, target);
    if (onBytes) onBytes(f.size);
  }
  for (const d of tree.dirs) if (goes(d)) await fsp.mkdir(path.join(to, path.relative(from, d)), { recursive: true });
}

// A link of the tree `from` in its copy at `to`: it leads to the same place
// (worlds on another disk), or to the copy's own when it was inside the tree
async function copyLink(link, target, from, to) {
  const text = await fsp.readlink(link);
  const at = path.resolve(path.dirname(link), text);
  const own = isInside(at, from);
  if (own && !path.isAbsolute(text) && process.platform !== 'win32') return fsp.symlink(text, target);
  const st = await fsp.stat(link).catch(() => null);
  // (Windows: a junction needs no permission, a link to a file does)
  return fsp.symlink(own ? path.join(to, path.relative(from, at)) : at, target, st && st.isFile() ? 'file' : 'junction');
}

// Everything in `from` is in its copy at `to`, with its size: something else
// (its game, another launcher) may have changed it while it was copied
async function sameTree(from, to) {
  const [a, b] = await Promise.all([walkFiles(from, { strict: true }), walkFiles(to, { strict: true })]);
  const there = new Map(b.files.map((f) => [path.relative(to, f.full), f]));
  for (const f of a.files) {
    const c = there.get(path.relative(from, f.full));
    if (!c || c.size !== f.size || Boolean(c.link) !== Boolean(f.link)) throw new UserError('Algo cambió en el perfil mientras se movía, así que se quedó donde estaba. Cierra los otros programas que lo usan e inténtalo de nuevo.');
  }
}

// A folder moved to a new place. To another disk it is a copy: the original
// goes only once all of it is there, and a copy that fails leaves nothing.
async function moveTree(from, to, opts = {}) {
  try {
    await fsp.rename(from, to);
    return;
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
  }
  const parent = path.dirname(from);
  const old = path.join(parent, await uniqueDirName(parent, `${path.basename(from)}.havihub-old`));
  try {
    await unfinished.begin(to, { copy: true });
    await copyTree(from, to, opts);
    await sameTree(from, to);
    await onDisk(to);
    await unfinished.end(to);
    // (it leaves its place in one step, which Windows refuses while a file in it is open)
    await renameOver(from, old);
  } catch (e) {
    await fsp.rm(to, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  // (cut half way, what is left is no profile)
  await unfinished.remove(old).catch((e) => console.error('move', e.message));
}

module.exports = { Importer, walkFiles, copyTree, moveTree, LOADER_INFO };
