// API: the profiles (instances) — making, naming, grouping and picturing
// them, their settings and version, starting and stopping them, shortcuts,
// export and import, repair, and the ones synced with CurseForge / Modrinth.
const { app, shell, nativeImage } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const http = require('../../util/http');
const { safeName } = require('../../util/fsx');
const { pathFromUrl } = require('../../urls');
const groups = require('../../prism/groups');
const { gameDirOf } = require('../../prism/instances');
const sharepack = require('../../platforms/sharepack');
const sharedpacks = require('../../prism/sharedpacks');
const { createDesktopShortcut } = require('../../prism/shortcuts');
const { profileFor } = require('../../prism/accounts');
const { cleanEnv } = require('../../../shared/envvars');
const { envOverrides } = require('../../prism/envrepair');
const { stripSandbox, withSandbox, prefixOf } = require('../../sandbox');
const { LIMITS, inRange, cleanText } = require('../../../shared/limits.js');
const { keepCopies } = require('../../prism/worldcopies');
const { UserError } = require('../../../shared/usertext');
const state = require('../state');
const env = require('../env');
const { selfCommand } = require('../system');
const { need, forgetKept } = require('../services');
const { emit } = require('../events');
const away = require('../away');
const { repairInstance } = require('../repair');
const { refuseOpen } = require('../gameopen');
const { pickFiles, saveDialog, toBuffer, trash, openPath, refuseOpenWorlds } = require('../helpers');
const os = require('node:os');
const crashdoctor = require('../../crashdoctor');
const { IniFile } = require('../../util/ini');
const { headerSize, safeToDecode } = require('../../util/image');
const { resolveRelInside, safeRelPath } = require('../../util/safepath');

// Starting a profile: its account, then the engine. extraEnv: variables for
// the game, only from Havi Hub's own code (a benchmark, app/bench.js)
async function launchInstance(id, opts = {}, { extraEnv } = {}) {
  // (the games open from before are still being looked for just after opening)
  await state.openGames;
  // the packs put in every profile, for one made after them (prism/sharedpacks.js)
  if (state.ctx && state.ctx.dataDir) {
    const inst = await need('instances').get(id).catch(() => null);
    if (inst) await sharedpacks.sync(state.ctx.dataDir, { id, gameDir: gameDirOf(inst.root) }).catch((e) => console.error('shared packs', e.message));
  }
  const instSettings = await need('instances').getSettings(id).catch(() => ({}));
  const ownAccount = String(instSettings.UseAccountForInstance) === 'true';
  // a crash is shown by Havi Hub (its log), not by the engine's console
  if (String(instSettings.OverrideConsole) === 'true' && String(instSettings.ShowConsoleOnError) !== 'false') await need('instances').setSettings(id, { ShowConsoleOnError: false }).catch(() => {});
  // (null: they could not be read, which the engine says better)
  const accounts = opts.offline ? [] : await need('accounts').list().catch(() => null);
  const { profile, using } = profileFor(accounts, { profile: opts.profile, ownAccount, ownId: String(instSettings.InstanceAccountId || '') });
  // nobody signed in: the engine would only say so in its own window, so Havi
  // Hub asks for the sign-in first (the page starts the game after it)
  if (!opts.offline && !ownAccount && accounts && !accounts.length) {
    const e = new UserError('Inicia sesión con tu cuenta de Microsoft para jugar.');
    e.code = 'NO_ACCOUNT';
    throw e;
  }
  // an account signed in with another Microsoft app: the engine would refuse
  // it with its own window, so Havi Hub asks for the sign-in first
  // (or one Microsoft refused to renew: the engine would stop to ask the same)
  if (using && (using.needsLogin || using.renewRefused)) {
    const e = new UserError('{name} tiene que iniciar sesión de nuevo.', { name: using.name });
    e.code = 'NEEDS_LOGIN';
    e.data = { account: using.name };
    throw e;
  }
  // a profile whose games are recorded (what its mods read, write and
  // connect to: activity.js) starts with the agent that records them
  let recording = null;
  // (already open: its game's record goes on, activity.js has one for each
  // profile. One that is closing is waited for)
  if (!(await need('launcher').ready(id))) return { already: true };
  if (!extraEnv && state.services.activity) {
    recording = await state.services.activity.prepare(id, require('../../bench').toolOptions).catch((e) => {
      console.error('activity', e.message);
      return null;
    });
  }
  // (a benchmark and a recorded game need Havi Hub open: it collects what they found)
  away.expect(id, { mayQuit: !extraEnv && !recording });
  const r = await need('launcher')
    .launch(id, { ...opts, profile, extraEnv: extraEnv || recording || undefined })
    .catch((e) => {
      away.forget(id);
      throw e;
    });
  // the start went to an engine already open: nothing will be recorded
  if (r.already && recording) await state.services.activity.cancel(id).catch(() => {});
  if (r.already) away.forget(id);
  // an engine with windows of its own says how the start goes: nothing to wait for
  else if (!r.hidden) await away.go(id);
  return r;
}

// the game's folders the page may ask to open
const OPEN_SUB = /^[a-z][a-z0-9_-]{0,31}$/i;

// The crash doctor (crashdoctor.js): what it needs to know about a profile
// (the Java packages of each mod, to tell whose a line of the error is: a jar
// not looked into before takes a moment, and the answer doesn't wait long)
const LOOK_MS = 10000;
async function codeOf(items) {
  const { security, jarinfo } = state.services;
  const late = Date.now() + LOOK_MS;
  const out = new Map();
  for (const i of items) {
    if (Date.now() > late) break;
    if (i.isDir || i.enabled === false || !i.path) continue;
    const sha1 = await security.sha1(i.path).catch(() => null);
    const info = sha1 && (await jarinfo.get(i.path, sha1).catch(() => null));
    if (info) out.set(i, { packages: info.packages || [], inside: (info.nested || []).map((n) => n && n.id).filter(Boolean) });
  }
  return out;
}

async function doctorFacts(id) {
  const items = (await need('content').list(id, 'mods').catch(() => ({ items: [] }))).items || [];
  const code = await codeOf(items).catch(() => new Map());
  const mods = items.map((i) => {
    const c = code.get(i) || { packages: [], inside: [] };
    return { name: i.name, modId: i.modId, provides: [...(i.provides || []), ...c.inside], fileName: i.fileName, enabled: i.enabled, mtime: i.mtime, packages: c.packages };
  });
  const inst = await need('instances').get(id).catch(() => null);
  return { mods, loader: (inst && inst.loader && inst.loader.id) || '', memoryMb: await memoryOf(id), totalMemoryMb: Math.round(os.totalmem() / 1048576) };
}

// the most memory a profile's game gets: its own, or Havi Hub's for every profile (0: not set)
async function memoryOf(id) {
  const own = await need('instances').getSettings(id).catch(() => ({}));
  const global = state.ctx && state.ctx.dataDir ? await IniFile.load(path.join(state.ctx.dataDir, 'prismlauncher.cfg')).catch(() => null) : null;
  return Number(String(own.OverrideMemory) === 'true' ? own.MaxMemAlloc : global ? global.get('MaxMemAlloc', '') : '') || 0;
}

// the texts of a .zip for the Minecraft Launcher, as the page translated them
const PLAIN_TEXTS = ['needLauncher', 'needInstaller', 'notFound', 'done', 'already', 'readmeName', 'readme'];
function plainTexts(texts) {
  const out = {};
  for (const k of PLAIN_TEXTS) out[k] = cleanMultiline(texts && texts[k], k === 'readme' ? 4000 : 300);
  return out;
}
function cleanMultiline(v, max) {
  return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max) : '';
}

// A group's name is a key in the settings: any word works but this one,
// which JavaScript keeps for itself
function groupName(name) {
  const n = cleanText(name, LIMITS.groupName);
  if (n === '__proto__') throw new UserError('Ese nombre no se puede usar. Elige otro.');
  return n;
}

const handlers = {
  // why a game closed, in plain words (null when it can't tell)
  'crash.diagnose': async (id, rel) => {
    const inst = await need('instances').get(String(id || ''));
    const text = await crashdoctor.readCrash(gameDirOf(inst.root), String(rel || ''));
    return crashdoctor.diagnose(text, await doctorFacts(inst.id));
  },
  // the one-click fixes it offers (the others are a page away)
  'crash.fix': async (id, action = {}) => {
    const inst = await need('instances').get(String(id || ''));
    if (need('launcher').isRunning(inst.id)) throw new UserError('Cierra el juego antes');
    if (action.kind === 'disable') {
      const items = (await need('content').list(inst.id, 'mods')).items || [];
      const it = items.find((i) => i.fileName === action.fileName);
      if (!it) throw new UserError('Ese mod ya no está en el perfil.');
      if (it.enabled) await need('content').setEnabled(inst.id, 'mods', it.fileName, false);
      return { done: 'disable', name: it.name };
    }
    if (action.kind === 'memory') {
      const total = Math.round(os.totalmem() / 1048576);
      const mb = Math.round(Number(action.mb));
      if (!Number.isFinite(mb) || mb < 512 || mb > Math.max(1024, total * 0.85)) throw new UserError('Esa cantidad de memoria no se puede usar en este equipo.');
      const own = await need('instances').getSettings(inst.id).catch(() => ({}));
      const min = Math.min(Number(own.MinMemAlloc) || 512, mb);
      await need('instances').setSettings(inst.id, { OverrideMemory: true, MaxMemAlloc: mb, MinMemAlloc: min });
      return { done: 'memory', mb };
    }
    if (action.kind === 'trashConfig') {
      const rel = safeRelPath(String(action.rel || ''));
      if (!rel || !/^(config|defaultconfigs)\//.test(rel)) throw new UserError('Ese archivo no se puede quitar desde aquí.');
      const file = await resolveRelInside(gameDirOf(inst.root), rel);
      await trash(file);
      return { done: 'trashConfig', rel };
    }
    throw new UserError('No se puede hacer eso desde aquí.');
  },

  // ---- instances ----
  'instances.list': async () => need('instances').list(),
  'instances.get': async (id) => need('instances').get(id),
  'instances.counts': async (id) => need('instances').counts(id),
  'instances.create': async (opts) => {
    let imagePng = toBuffer(opts.imagePng);
    // a picture from the web (a server's icon)
    if (!imagePng && opts.iconUrl && /^https:\/\//.test(opts.iconUrl)) imagePng = await http.getBuffer(opts.iconUrl, { max: http.MAX_PICTURE }).catch(() => undefined);
    const id = await need('instances').create({ ...opts, name: cleanText(opts.name, LIMITS.instanceName), group: groupName(opts.group), imagePng });
    emit('instances:changed', {});
    return id;
  },
  'instances.rename': async (id, name) => {
    await need('instances').rename(id, cleanText(name, LIMITS.instanceName));
    emit('instances:changed', {});
  },
  'instances.setGroup': async (id, group) => {
    await need('instances').setGroup(id, groupName(group));
    emit('instances:changed', {});
  },
  'instances.createGroup': async (name) => {
    const n = groupName(name);
    if (!n) throw new UserError('El grupo necesita un nombre');
    const extra = new Set(state.config.get().extraGroups || []);
    extra.add(n);
    await state.config.replaceKey('extraGroups', [...extra]);
    emit('instances:changed', {});
  },
  'instances.renameGroup': async (from, to) => {
    const t = groupName(to);
    if (!t) throw new UserError('El grupo necesita un nombre');
    // (both would become one, with no way back)
    if (t !== from && (await need('instances').list()).groups.includes(t)) throw new UserError('Ya existe un grupo con ese nombre');
    await groups.renameGroup(state.ctx, from, t);
    await state.config.replaceKey('extraGroups', (state.config.get().extraGroups || []).map((g) => (g === from ? t : g)));
    await need('instances').renameGroupImage(from, t);
    emit('instances:changed', {});
  },
  'instances.deleteGroup': async (name) => {
    await groups.deleteGroup(state.ctx, name);
    await state.config.replaceKey('extraGroups', (state.config.get().extraGroups || []).filter((g) => g !== name));
    await need('instances').resetGroupImage(name);
    emit('instances:changed', {});
  },
  // the picture on a group's card: a picture of the user's or an icon made in the editor
  'instances.setGroupImage': async (name, bytes, opts) => {
    const n = groupName(name);
    if (!n) throw new UserError('El grupo necesita un nombre');
    await need('instances').setGroupImage(n, toBuffer(bytes), opts || {});
    emit('instances:changed', {});
  },
  'instances.resetGroupImage': async (name) => {
    await need('instances').resetGroupImage(cleanText(name, LIMITS.groupName));
    emit('instances:changed', {});
  },
  'instances.setImage': async (id, bytes, opts) => {
    await need('instances').setImage(id, toBuffer(bytes), opts || {});
    emit('instances:changed', {});
  },
  'instances.resetImage': async (id) => {
    await need('instances').resetImage(id);
    emit('instances:changed', {});
  },
  'instances.clone': async (id, opts) => {
    const o = opts || {};
    need('modpacks').refuseHalf(id);
    if (o.copyWorlds !== false) await refuseOpenWorlds(id);
    const newId = await need('instances').clone(id, { ...o, name: cleanText(o.name, LIMITS.instanceName), group: o.group ? groupName(o.group) : o.group });
    emit('instances:changed', {});
    return newId;
  },
  // Deleted for good, on Linux and Windows alike (not to the trash): the page
  // asks twice first (dialogs/DeleteProfilesDialog.jsx). The copies of worlds
  // the person made are kept (prism/worldcopies.js): gives back where, if any
  'instances.remove': async (id) => {
    await refuseOpen(id, new UserError('Cierra el juego antes de eliminar el perfil'));
    // still being installed: that stops, and takes its folder with it
    if (need('modpacks').isMaking(id)) {
      await need('modpacks').stopMaking(id);
      if (!(await need('instances').locate(id).catch(() => null))) return { copies: null };
    }
    await need('tasks').stopIn(String(id));
    // a synced instance only loses its link: the shared folder stays for the others
    const root = await need('instances').locate(id);
    const name = await need('instances').get(id).then((i) => i.name, () => id);
    const copies = await keepCopies({ game: gameDirOf(root), name, dataDir: state.ctx.dataDir });
    await need('sync').forgetInstance(id, gameDirOf(root)).catch(() => {});
    await need('instances').remove(id);
    // what it was given in the sandbox, and the changed files let through in it
    await state.config.forgetProfile(String(id)).catch((e) => console.error('settings', e.message));
    require('../sandbox').forgetProfile(id).catch((e) => console.error('sandbox', e.message));
    // its history, the record of its games and its worlds' restore points go with it
    if (state.ctx) await sharedpacks.forgetProfile(state.ctx.dataDir, String(id)).catch((e) => console.error('shared packs', e.message));
    forgetKept(String(id));
    if (state.services.worldpoints) state.services.worldpoints.clear(String(id)).catch(() => {});
    emit('instances:changed', {});
    return { copies };
  },
  // the profile's wrapper command as the person wrote it (without the sandbox)
  // profiles with environment variables of their own (they don't use the general ones)
  'instances.envOverrides': async () => {
    const { instances } = await need('instances').list();
    return envOverrides(instances.filter((i) => !i.broken));
  },
  // a profile goes back to the general variables (its own list is kept, unused)
  'instances.useGlobalEnv': async (id) => {
    await need('instances').setSettings(id, { OverrideEnv: false });
    emit('instances:changed', {});
  },
  'instances.gameOptions': async (id) => need('instances').gameOptions(id),
  'instances.setGameOptions': async (id, patch) => {
    // the game writes its own options when it closes, over these
    if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes de cambiar sus opciones.');
    if (!patch || typeof patch !== 'object' || Object.keys(patch).length > 2000) throw new UserError('No se pudieron guardar las opciones del juego');
    return need('instances').setGameOptions(id, patch);
  },
  'instances.getSettings': async (id) => {
    const o = await need('instances').getSettings(id);
    if (o && 'WrapperCommand' in o) o.WrapperCommand = stripSandbox(o.WrapperCommand);
    return o;
  },
  'instances.setSettings': async (id, patch) => {
    const p = { ...(patch || {}) };
    if ('name' in p) {
      p.name = cleanText(p.name, LIMITS.instanceName);
      if (!p.name) throw new UserError('El nombre no puede estar vacío');
    }
    for (const [k, v] of Object.entries(p)) p[k] = inRange(k, typeof v === 'string' && v.length > LIMITS.textarea ? v.slice(0, LIMITS.textarea) : v);
    if ('Env' in p && p.Env !== undefined) p.Env = cleanEnv(p.Env);
    // the sandbox stays in front of the wrapper command (it is set again at each start anyway)
    if (typeof p.WrapperCommand === 'string') {
      const before = await need('instances').getSettings(id).catch(() => ({}));
      p.WrapperCommand = withSandbox(p.WrapperCommand, prefixOf(before.WrapperCommand));
    }
    const r = await need('instances').setSettings(id, p);
    if (r && 'WrapperCommand' in r) r.WrapperCommand = stripSandbox(r.WrapperCommand);
    emit('instances:changed', {});
    return r;
  },
  'instances.setVersion': async (id, v) => {
    await need('instances').setVersion(id, v);
    emit('instances:changed', {});
  },
  // another Minecraft or loader for a profile with mods: first what would
  // happen to each mod, then (once the person agrees) the move itself
  'instances.planVersion': async (id, v = {}) => need('platforms').planVersionChange(String(id || ''), { mcVersion: v.mcVersion ? String(v.mcVersion) : undefined, loader: v.loader === undefined ? undefined : String(v.loader || '') }),
  'instances.changeVersion': async (id, v = {}) => {
    id = String(id || '');
    if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes de cambiar de versión');
    const target = { mcVersion: v.mcVersion ? String(v.mcVersion) : undefined, loader: v.loader === undefined ? undefined : String(v.loader || ''), loaderVersion: v.loaderVersion ? String(v.loaderVersion) : undefined };
    const r = await need('platforms').applyVersionChange(
      id,
      { ...target, plan: v.plan && typeof v.plan === 'object' ? v.plan : null },
      {
        setVersion: (t) => need('instances').setVersion(id, t),
        snapshot: () => need('history').snapshot(id, { reason: 'version' }),
      },
    );
    emit('instances:changed', {});
    emit('content:changed', { instanceId: id });
    return r;
  },
  'instances.openFolder': async (id, sub) => {
    const root = await need('instances').locate(id);
    // (a folder of the game's, by its name: logs, saves, screenshots…)
    if (sub && !OPEN_SUB.test(String(sub))) throw new UserError('Esa carpeta no es del perfil.');
    const target = sub ? path.join(gameDirOf(root), sub) : gameDirOf(root);
    await fsp.mkdir(target, { recursive: true });
    if (!sub) await need('content').makeFolders(id);
    return openPath(target);
  },
  'instances.openRoot': async (id) => openPath(await need('instances').locate(id)),
  // (what the page may choose: never the environment, see launchInstance)
  'instances.launch': async (id, opts = {}) => {
    const { extraEnv, ...clean } = opts && typeof opts === 'object' ? opts : {};
    return launchInstance(id, clean);
  },
  'instances.stop': async (id) => need('launcher').stop(id),
  // the same game settings in every profile (sharedsettings.js)
  'sharedSettings.summary': async () => need('sharedsettings').summary(),
  'sharedSettings.status': async (id) => need('sharedsettings').status(String(id)),
  'sharedSettings.setOwn': async (id, own) => need('sharedsettings').setOwn(String(id), Boolean(own)),
  'sharedSettings.restoreOwn': async (id) => {
    if (need('launcher').isRunning(String(id))) throw new UserError('Cierra el juego de este perfil antes');
    return need('sharedsettings').restoreOwn(String(id));
  },
  'instances.applyKeys': async () => need('instances').applyKeys((id) => need('launcher').isRunning(id)),
  // a modpack that brought its own key bindings: the person chose theirs (modpacks.js, packKeys)
  'instances.applyKeysTo': async (id) => need('instances').applyKeysTo(id),
  'instances.running': async () => (state.services && state.services.launcher ? state.services.launcher.runningIds() : []),
  'instances.shortcut': async (id) => {
    const inst = await need('instances').get(id);
    let png = null;
    if (inst.icon) {
      try {
        png = await fsp.readFile(pathFromUrl(inst.icon));
      } catch {
        png = null;
      }
    }
    if (png && (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47)) {
      // JPG/other icons: convert to PNG for the shortcut's .ico
      const img = safeToDecode(headerSize(png)) ? nativeImage.createFromBuffer(png) : null;
      png = img && !img.isEmpty() ? img.toPNG() : null;
    }
    // The shortcut opens Havi Hub (not the engine) and starts the instance
    const { exe, preArgs } = selfCommand();
    if (!png) png = await fsp.readFile(path.join(env.RENDERER_DIR, 'static', 'icon.png')).catch(() => null);
    return createDesktopShortcut({ electron: { app, shell }, exe, preArgs, instanceId: id, name: inst.name, iconPng: png, instanceRoot: inst.root });
  },
  // what a Prism .zip of this profile would carry of this computer (the share dialog asks)
  'instances.exportSettings': async (id) => need('modpacks').exportSettings(id),
  // what the profile holds, by part, for the share dialog to choose from
  'instances.shareContents': async (id) => {
    const inst = await need('instances').get(id);
    const worlds = await need('worlds').list(id).catch(() => []);
    return sharepack.contentsOf(gameDirOf(inst.root), { worldNames: new Map(worlds.map((w) => [w.folder, w.levelName || w.folder])) });
  },
  // the mods a server of this profile needs, and why (the share dialog's "Servidor" tab)
  'instances.serverPreview': async (id) => need('serverpack').preview(id),
  'instances.export': async (id, opts = {}) => {
    need('modpacks').refuseHalf(id);
    const inst = await need('instances').get(id);
    if (opts.format === 'server') {
      const dest = await saveDialog({
        defaultPath: path.join(app.getPath('downloads'), `${safeName(inst.name)} (servidor).zip`),
        filters: [{ name: 'Server', extensions: ['zip'] }],
      });
      if (!dest) return '';
      await need('serverpack').export(id, dest, { mods: Array.isArray(opts.mods) ? opts.mods.slice(0, 5000) : undefined });
      shell.showItemInFolder(dest);
      return dest;
    }
    // the launcher it is for: each opens one of these files
    const LAUNCHERS = {
      havihub: { format: 'zip', ext: 'zip', tag: 'Havi Hub', filter: 'Havi Hub' },
      curseforge: { format: 'curseforge', ext: 'zip', tag: 'CurseForge', filter: 'CurseForge modpack' },
      modrinth: { format: 'mrpack', ext: 'mrpack', tag: '', filter: 'Modrinth modpack' },
      prism: { format: 'zip', ext: 'zip', tag: '', filter: 'Prism instance' },
      atlauncher: { format: 'mrpack', ext: 'mrpack', tag: 'ATLauncher', filter: 'Modrinth modpack' },
      ftb: { format: 'curseforge', ext: 'zip', tag: 'FTB App', filter: 'CurseForge modpack' },
      technic: { format: 'technic', ext: 'zip', tag: 'Technic', filter: 'Technic modpack' },
      minecraft: { format: 'plain', ext: 'zip', tag: 'Minecraft', filter: 'Minecraft' },
    };
    const byFormat = { mrpack: 'modrinth', zip: 'prism', curseforge: 'curseforge' };
    const to = LAUNCHERS[opts.launcher] || LAUNCHERS[byFormat[opts.format]] || LAUNCHERS.prism;
    const choice = opts.choice && typeof opts.choice === 'object' ? opts.choice : undefined;
    const withWorlds = choice ? choice.worlds === true || (Array.isArray(choice.worlds) && choice.worlds.length > 0) : to.format === 'zip' ? opts.includeWorlds !== false : to.format === 'curseforge' && Boolean(opts.includeWorlds);
    if (withWorlds) await refuseOpenWorlds(id);
    const name = cleanText(opts.name, LIMITS.instanceName);
    const dest = await saveDialog({
      defaultPath: path.join(app.getPath('downloads'), `${safeName(name || inst.name)}${to.tag ? ` (${to.tag})` : ''}.${to.ext}`),
      filters: [{ name: to.filter, extensions: [to.ext] }],
    });
    if (!dest) return '';
    const mp = need('modpacks');
    if (to.format === 'mrpack') await mp.exportMrpack(id, dest, { name, version: cleanText(opts.version, LIMITS.version) || '1.0.0', summary: cleanText(opts.summary, LIMITS.summary), choice });
    else if (to.format === 'curseforge') await mp.exportCurseZip(id, dest, { name, version: cleanText(opts.version, LIMITS.version) || '1.0.0', author: cleanText(opts.author, 64), includeWorlds: Boolean(opts.includeWorlds), choice, label: to.tag });
    else if (to.format === 'technic') await mp.exportTechnicZip(id, dest, { choice });
    else if (to.format === 'plain') await mp.exportPlainZip(id, dest, { choice, name, memoryMb: await memoryOf(id), texts: plainTexts(opts.texts) });
    else await mp.exportZip(id, dest, { includeWorlds: opts.includeWorlds !== false, personalSettings: opts.personalSettings === 'keep' ? 'keep' : 'drop', choice, name });
    shell.showItemInFolder(dest);
    return dest;
  },
  // A Prism instance that would run something on this computer when it starts
  // (its commands, a Java of its own…): the first call returns what it found
  // ({ confirm: 'launchSettings' }) and the page asks; the second one says
  // whether those settings stay (launchSettings: 'keep' | 'drop').
  'instances.import': async (opts = {}) => {
    const files = opts.path ? [opts.path] : await pickFiles({ filters: [{ name: 'Modpacks / perfiles', extensions: ['zip', 'mrpack'] }] });
    if (!files.length) return null;
    if (opts.launchSettings !== 'keep' && opts.launchSettings !== 'drop') {
      const settings = await need('modpacks').archiveLaunchSettings(files[0]);
      if (settings.length) return { confirm: 'launchSettings', path: files[0], settings };
    }
    const r = await need('modpacks').importArchive(files[0], { group: opts.group, launchSettings: opts.launchSettings, name: require('../lan').receivedName(files[0]) });
    emit('instances:changed', {});
    return r;
  },
  'instances.repair': async (id) => repairInstance(id),

  // ---- profiles synced with CurseForge / Modrinth
  'sync.scan': async () => need('sync').scan(),
  'sync.link': async (opts) => need('sync').link(opts),
  'sync.bring': async (ref) => need('sync').bringToHavi(ref),
  'sync.detach': async (groupId, dir) => need('sync').detach(groupId, dir),
};

module.exports = handlers;
// for Havi Hub's own code only (api/bench.js): not enumerable, so api/index.js
// doesn't make it something the page can call
Object.defineProperty(module.exports, 'launchInstance', { value: launchInstance, enumerable: false });
