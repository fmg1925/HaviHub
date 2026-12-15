// Minecraft's own sounds, read from the game assets already on this computer
// (the folders the launchers download them to). Nothing is bundled: a sound
// that is not there is fetched once from Mojang's servers (the same file the
// game downloads), and kept; offline, the app falls back to its own
// synthesized sounds where it has them.
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCES = 'https://resources.download.minecraft.net';

const SOUNDS = {
  launch: 'minecraft/sounds/fireworks/launch1.ogg',
  blast: 'minecraft/sounds/fireworks/blast1.ogg',
  blastFar: 'minecraft/sounds/fireworks/blast_far1.ogg',
  largeBlast: 'minecraft/sounds/fireworks/largeblast1.ogg',
  largeBlastFar: 'minecraft/sounds/fireworks/largeblast_far1.ogg',
  twinkle: 'minecraft/sounds/fireworks/twinkle1.ogg',
  twinkleFar: 'minecraft/sounds/fireworks/twinkle_far1.ogg',
  scream: 'minecraft/sounds/mob/ghast/scream3.ogg',
  // the Halloween scare: an enderman dying, over one of the eeriest cave noises
  endermanDeath: 'minecraft/sounds/mob/endermen/death.ogg',
  cave2: 'minecraft/sounds/ambient/cave/cave2.ogg',
  cave13: 'minecraft/sounds/ambient/cave/cave13.ogg',
  cave14: 'minecraft/sounds/ambient/cave/cave14.ogg',
  cave19: 'minecraft/sounds/ambient/cave/cave19.ogg',
};
// the skin stage's sounds (lib/skysound.js): rain, thunder, the caves,
// footsteps on grass and on snow
for (let i = 1; i <= 8; i++) SOUNDS[`rain${i}`] = `minecraft/sounds/ambient/weather/rain${i}.ogg`;
for (let i = 1; i <= 3; i++) SOUNDS[`thunder${i}`] = `minecraft/sounds/ambient/weather/thunder${i}.ogg`;
for (let i = 1; i <= 19; i++) SOUNDS[`cave${i}`] = `minecraft/sounds/ambient/cave/cave${i}.ogg`;
for (let i = 1; i <= 6; i++) SOUNDS[`grass${i}`] = `minecraft/sounds/step/grass${i}.ogg`;
for (let i = 1; i <= 4; i++) SOUNDS[`snow${i}`] = `minecraft/sounds/step/snow${i}.ogg`;

// home: the folder the other launchers' assets are looked for in (tests give
// their own, so the sounds of this computer's games don't count)
function assetRoots(dataDirs, home = os.homedir()) {
  const appData = (home === os.homedir() && process.env.APPDATA) || path.join(home, 'AppData', 'Roaming');
  const roots = [...dataDirs.filter(Boolean).map((d) => path.join(d, 'assets'))];
  if (process.platform === 'win32') {
    roots.push(path.join(appData, '.minecraft', 'assets'), path.join(appData, 'PrismLauncher', 'assets'), path.join(appData, 'ModrinthApp', 'meta', 'assets'), path.join(home, 'curseforge', 'minecraft', 'Install', 'assets'));
  } else if (process.platform === 'darwin') {
    roots.push(path.join(home, 'Library', 'Application Support', 'minecraft', 'assets'), path.join(home, 'Library', 'Application Support', 'PrismLauncher', 'assets'));
  } else {
    roots.push(path.join(home, '.minecraft', 'assets'), path.join(home, '.local', 'share', 'PrismLauncher', 'assets'));
  }
  return [...new Set(roots)];
}

class McSounds {
  // fetch: { http, cacheDir } to get from Mojang what is not on this computer
  // home: see assetRoots
  constructor(getDataDirs, fetch = null, { home } = {}) {
    this.getDataDirs = getDataDirs;
    this.home = home;
    this.fetch = fetch;
    this.found = null; // name -> file
    this.index = null; // the latest release's asset index (objects), when fetched
    this.fetching = new Map(); // name -> promise of a file
  }

  async latestIndex() {
    if (!this.index) {
      this.index = (async () => {
        const { http, cacheDir } = this.fetch;
        const kept = path.join(cacheDir, 'index.json');
        try {
          const d = JSON.parse(await fsp.readFile(kept, 'utf8'));
          if (d && d.objects && Date.now() - (d.at || 0) < 30 * 24 * 3600 * 1000) return d.objects;
        } catch {
          // none kept yet
        }
        const manifest = await http.getJson(MANIFEST, { timeout: 20000 });
        const id = manifest.latest && manifest.latest.release;
        const entry = (manifest.versions || []).find((v) => v.id === id);
        if (!entry) throw new Error('no latest release');
        const meta = await http.getJson(entry.url, { timeout: 20000 });
        if (!meta.assetIndex || !meta.assetIndex.url) throw new Error('no asset index');
        const index = await http.getJson(meta.assetIndex.url, { timeout: 30000 });
        const objects = {};
        for (const key of Object.values(SOUNDS)) if (index.objects && index.objects[key]) objects[key] = index.objects[key];
        await fsp.mkdir(cacheDir, { recursive: true });
        await fsp.writeFile(kept, JSON.stringify({ at: Date.now(), objects }));
        return objects;
      })().catch((e) => {
        this.index = null;
        throw e;
      });
    }
    return this.index;
  }

  // a sound not on this computer, from Mojang (checked against its hash)
  async download(name) {
    if (!this.fetch || !this.fetch.http) return null;
    if (!this.fetching.has(name)) {
      this.fetching.set(
        name,
        (async () => {
          const objects = await this.latestIndex();
          const o = objects[SOUNDS[name]];
          if (!o || !/^[0-9a-f]{40}$/.test(o.hash)) return null;
          const file = path.join(this.fetch.cacheDir, 'objects', o.hash);
          try {
            await fsp.access(file);
            return file;
          } catch {
            // to fetch
          }
          await fsp.mkdir(path.dirname(file), { recursive: true });
          const tmp = `${file}.part`;
          await this.fetch.http.download(`${RESOURCES}/${o.hash.slice(0, 2)}/${o.hash}`, tmp, { hash: o.hash });
          await fsp.rename(tmp, file);
          return file;
        })().catch(() => {
          this.fetching.delete(name); // offline: tried again another time
          return null;
        }),
      );
    }
    return this.fetching.get(name);
  }

  async locate() {
    const found = {};
    for (const root of assetRoots(this.getDataDirs(), this.home)) {
      let indexes = [];
      try {
        const dir = path.join(root, 'indexes');
        const names = (await fsp.readdir(dir)).filter((n) => n.endsWith('.json'));
        const withTime = await Promise.all(names.map(async (n) => ({ n, t: (await fsp.stat(path.join(dir, n))).mtimeMs })));
        indexes = withTime.sort((a, b) => b.t - a.t).map((x) => path.join(dir, x.n));
      } catch {
        continue;
      }
      for (const idx of indexes.slice(0, 4)) {
        let objects;
        try {
          objects = JSON.parse(await fsp.readFile(idx, 'utf8')).objects || {};
        } catch {
          continue;
        }
        for (const [name, key] of Object.entries(SOUNDS)) {
          if (found[name] || !objects[key]) continue;
          const hash = objects[key].hash;
          const file = path.join(root, 'objects', hash.slice(0, 2), hash);
          try {
            await fsp.access(file);
            found[name] = file;
          } catch {
            // not downloaded
          }
        }
        if (Object.keys(found).length === Object.keys(SOUNDS).length) return found;
      }
    }
    return found;
  }

  async get(name) {
    if (!SOUNDS[name]) return null;
    if (!this.found) this.found = await this.locate().catch(() => ({}));
    let file = this.found[name];
    if (!file) file = await this.download(name);
    if (!file) return null;
    try {
      return await fsp.readFile(file);
    } catch {
      return null;
    }
  }
}

module.exports = { McSounds, SOUNDS };
