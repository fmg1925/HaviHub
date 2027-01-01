// What the page asks about the disk (../../space.js), the year played
// (../../playlog.js) and the videos the mods exported (../../videos.js)
const path = require('node:path');
const { shell } = require('electron');
const { profileSpace, unused, clean } = require('../../space');
const { yearOf, keepsTime } = require('../../playlog');
const { acceptedJavaMajors, effectiveJavaPath } = require('../../prism/javacheck');
const { requiredJavaMajor } = require('../../javainstall');
const { compareVersions } = require('../../engine');
const { IniFile } = require('../../util/ini');
const { listDir } = require('../../util/fsx');
const { UserError } = require('../../../shared/usertext');
const { need } = require('../services');
const { ownDir } = require('../system');
const { trash } = require('../helpers');
const { emit } = require('../events');
const state = require('../state');

const profilesNow = async () => (await need('instances').list()).instances;
// (only the ones whose time played the person lets be kept)
const playedProfiles = async () => {
  const out = [];
  for (const i of await profilesNow()) if (await keepsTime(state.ctx.dataDir, i.root)) out.push({ id: i.id, name: i.name, root: i.root, mcVersion: i.mcVersion });
  return out;
};

// what of Havi Hub's own can go, as it is now
async function unusedOpts() {
  const { dataDir } = state.ctx;
  const gcfg = await IniFile.load(path.join(dataDir, 'prismlauncher.cfg'));
  const usedJavas = [String(gcfg.get('JavaPath', '') || '')];
  const profiles = [];
  for (const i of await profilesNow()) {
    // (what its parts say, and what its version of the game asks for)
    const java = await acceptedJavaMajors(i.root, dataDir).catch(() => []);
    usedJavas.push(effectiveJavaPath(await IniFile.load(path.join(i.root, 'instance.cfg')), gcfg));
    profiles.push({ id: i.id, root: i.root, mcVersion: i.mcVersion, java: [...new Set([...java, requiredJavaMajor(i.mcVersion)])].filter(Boolean) });
  }
  const versionsDir = path.join(dataDir, 'libraries', 'com', 'mojang', 'minecraft');
  // (the newest one stays: Havi Hub's pictures come from it, mcassets.js)
  const newest = (await listDir(versionsDir)).filter((e) => e.isDirectory()).map((e) => e.name).sort((a, b) => compareVersions(b, a))[0];
  return { profiles, javaDir: ownDir('java'), versionsDir, keep: [newest], usedJavas };
}

const handlers = {
  // one profile at a time: with many worlds each takes a while
  'space.profile': async (id) => profileSpace((await need('instances').get(String(id))).root),
  'space.unused': async () => {
    const r = await unused(await unusedOpts());
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { size: v.size, count: v.items.length, names: k === 'logs' ? [] : v.items.map((i) => i.name) }]));
  },
  'space.clean': async (kinds) => {
    const list = (Array.isArray(kinds) ? kinds : []).filter((k) => ['logs', 'javas', 'versions'].includes(k));
    if (need('launcher').anyEngineRunning()) throw new UserError('Cierra el juego antes');
    // (a profile being made may be downloading one of those right now)
    if (need('tasks').running().length) throw new UserError('Espera a que terminen las tareas en curso.');
    // (what was played is read from them first, for "Tu año en Minecraft")
    if (list.includes('logs')) await need('playlog').all(await playedProfiles()).catch((e) => console.error('play log', e.message));
    return clean(list, await unusedOpts(), trash);
  },
  'year.get': async (year) => {
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2009 || y > 2200) throw new UserError('Ajuste no válido');
    const games = await need('playlog').all(await playedProfiles());
    const years = [...new Set(games.map((g) => new Date(g.start).getFullYear()))].sort((a, b) => b - a);
    const shots = (await need('screenshots').listAll().catch(() => [])).filter((s) => new Date(s.mtime).getFullYear() === y).length;
    return { year: y, years, stats: yearOf(games, y), shots };
  },
  'videos.all': async () => need('videos').all(),
  'videos.remove': async (key) => {
    const ok = await need('videos').remove(key, trash);
    if (ok) emit('videos:changed', {});
    return ok;
  },
  'videos.open': async (key) => {
    const file = await need('videos').fileOf(String(key).replace(/^v:/, ''));
    if (file) await shell.openPath(file);
  },
};

module.exports = handlers;
