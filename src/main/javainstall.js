// Java for each profile: which major version its Minecraft needs and, when
// none is installed, Eclipse Temurin (Adoptium's official builds) downloaded
// into Havi Hub's own folder with a progress bar, checked against the
// SHA-256 Adoptium publishes, and assigned to the profile.
//
// Layout: <dir>/temurin-<major>/   extracted JRE (bin/java, bin/javaw.exe)
const path = require('node:path');
const fsp = require('node:fs/promises');
const http = require('./util/http');
const { extractPrefix } = require('./util/zip');
const { extractTarGz } = require('./util/tar');
const { exists, listDir } = require('./util/fsx');
const { IniFile, qtBool } = require('./util/ini');
const { UserError, tr } = require('../shared/usertext');
const { findJavas, majorOf, majorAt } = require('./java');
const { cantRun } = require('./prism/javacheck');

const API = 'https://api.adoptium.net/v3';

// Minecraft version -> Java major it runs on (Mojang's own runtimes)
function requiredJavaMajor(mcVersion) {
  const v = String(mcVersion || '').trim();
  if (!v) return 0;
  // weekly snapshots: 24w14a and later need 21; 21w19a..24w13 need 17
  const snap = /^(\d{2})w(\d{2})[a-z]$/i.exec(v);
  if (snap) {
    const y = Number(snap[1]);
    const w = Number(snap[2]);
    if (y > 24 || (y === 24 && w >= 14)) return 21;
    if (y > 21 || (y === 21 && w >= 19)) return 17;
    return 8;
  }
  const rel = /^1\.(\d+)(?:\.(\d+))?/.exec(v);
  if (rel) {
    const minor = Number(rel[1]);
    const patch = Number(rel[2] || 0);
    if (minor <= 16) return 8;
    if (minor === 20 && patch >= 5) return 21;
    if (minor >= 21) return 21;
    return 17; // 1.17 - 1.20.4
  }
  // year-based versions (26.1 and later) need Java 25
  const year = /^(\d{2})\.\d+/.exec(v);
  if (year && Number(year[1]) >= 26) return 25;
  return 0;
}

function adoptiumOs(platform = process.platform) {
  return { win32: 'windows', darwin: 'mac', linux: 'linux' }[platform] || '';
}
function adoptiumArch(arch = process.arch) {
  return { x64: 'x64', arm64: 'aarch64', ia32: 'x32' }[arch] || '';
}

function javaBin(home, platform = process.platform) {
  return path.join(home, 'bin', platform === 'win32' ? 'javaw.exe' : 'java');
}

// The JRE's home inside an extracted archive (one wrapping folder; on macOS
// inside Contents/Home)
async function findHome(dir, depth = 3) {
  if (await exists(javaBin(dir))) return dir;
  const mac = path.join(dir, 'Contents', 'Home');
  if (await exists(javaBin(mac))) return mac;
  if (depth <= 0) return null;
  for (const ent of await listDir(dir)) {
    if (!ent.isDirectory()) continue;
    const r = await findHome(path.join(dir, ent.name), depth - 1);
    if (r) return r;
  }
  return null;
}

// A 32-bit Java: the game has room for about 1.5 GB in it. One that doesn't
// say (no "release" file) is told by its folder, or taken as good.
const is32 = (j) => /^(x86|i[3-6]86|ia32|arm)$/i.test(j.arch) || (!j.arch && /[\\/]Program Files \(x86\)[\\/]/i.test(j.path));

// Into the profile's settings as they are now: cfg was read before a download
// of minutes, and what was changed meanwhile stays
async function setOn(cfg, values) {
  const put = (c) => {
    for (const [k, v] of Object.entries(values)) c.set(k, v);
  };
  put(cfg);
  await IniFile.edit(cfg.file, put);
}

class JavaInstaller {
  constructor({ dir, tasks, prismJavaDir }) {
    this.dir = dir;
    this.tasks = tasks;
    this.prismJavaDir = prismJavaDir || (async () => null);
    this.installing = new Map(); // major -> promise
  }

  homeFor(major) {
    return path.join(this.dir, `temurin-${major}`);
  }

  // A Java of that major already on this computer (Havi Hub's own first)
  async installed(major) {
    if (!this.found) this.found = new Map();
    const known = this.found.get(major);
    if (known && (await exists(known))) return known;
    const java = await this.lookup(major);
    if (java) this.found.set(major, java);
    return java;
  }

  // (any: a 32-bit one too)
  async lookup(major, { any = false } = {}) {
    const own = await findHome(this.homeFor(major)).catch(() => null);
    if (own) return javaBin(own);
    const all = await findJavas(await this.prismJavaDir()).catch(() => []);
    const hit = all.find((j) => j.major === major && (any || !is32(j)));
    return hit ? hit.path : null;
  }

  async latestAsset(major) {
    const os = adoptiumOs();
    const tries = [adoptiumArch()];
    let failed = null;
    if (os === 'mac' && tries[0] === 'aarch64') tries.push('x64'); // Java 8 has no Apple silicon build: Rosetta
    for (const arch of tries) {
      if (!os || !arch) break;
      for (const image of ['jre', 'jdk']) {
        const url = `${API}/assets/latest/${major}/hotspot?architecture=${arch}&image_type=${image}&os=${os}&vendor=eclipse`;
        const list = await http.getJson(url, { timeout: 20000, retries: 1 }).catch((e) => {
          if (e.code === 'CANCELLED') throw e;
          if (e.status !== 404) failed = e; // (404: none of that kind)
          return [];
        });
        const pkg = Array.isArray(list) && list[0] && list[0].binary && list[0].binary.package;
        // (one without its checksum is not downloaded: there would be nothing to check it against)
        if (pkg && /^https:\/\//i.test(pkg.link) && /^[0-9a-f]{64}$/i.test(pkg.checksum) && /\.(zip|tar\.gz)$/i.test(pkg.name || pkg.link)) return { name: path.basename(pkg.name || pkg.link), url: pkg.link, sha256: pkg.checksum, size: pkg.size || 0, version: (list[0].version && list[0].version.semver) || String(major) };
      }
    }
    if (failed) throw new UserError('No se pudo descargar Java {major}: Adoptium no responde. Revisa tu internet y prueba en unos minutos.', { major }, { code: 'NETWORK' });
    return null;
  }

  // Downloads Temurin <major>; returns the path of its java(w) program.
  install(major) {
    if (this.installing.has(major)) return this.installing.get(major);
    const p = this.tasks
      .run(`Java ${major} (Eclipse Temurin)`, { kind: 'java' }, async (task) => {
        task.progress(0, tr('Buscando la versión oficial…'));
        const asset = await this.latestAsset(major);
        if (!asset) throw new UserError('Adoptium no tiene Java {major} para tu sistema. Instálala por tu cuenta y elígela en Ajustes → Java y memoria.', { major });
        // (a name of its own: what the answer calls it only says which kind it is)
        const archive = path.join(this.dir, 'downloads', `temurin-${major}${/\.tar\.gz$/i.test(asset.name) ? '.tar.gz' : '.zip'}`);
        await http.download(asset.url, archive, {
          hash: asset.sha256,
          hashAlgo: 'sha256',
          onProgress: (got, total) => task.progress(total ? (got / total) * 0.9 : 0, total ? `${Math.round(got / 1048576)} / ${Math.round(total / 1048576)} MB` : ''),
        });
        task.progress(0.92, tr('Descomprimiendo…'));
        const target = this.homeFor(major);
        const tmp = `${target}.partial`;
        await fsp.rm(tmp, { recursive: true, force: true });
        await fsp.mkdir(tmp, { recursive: true });
        if (/\.tar\.gz$/i.test(asset.name)) await extractTarGz(archive, tmp);
        else await extractPrefix(archive, '', tmp);
        const home = await findHome(tmp);
        if (!home) throw new UserError('La descarga no traía Java. Prueba otra vez.');
        if (process.platform !== 'win32') await fsp.chmod(javaBin(home), 0o755).catch(() => {});
        await fsp.rm(target, { recursive: true, force: true });
        await fsp.rename(home, target);
        await fsp.rm(tmp, { recursive: true, force: true });
        await fsp.rm(archive, { force: true });
        return javaBin(target);
      })
      .finally(() => this.installing.delete(major));
    this.installing.set(major, p);
    return p;
  }

  // One of Havi Hub's own Javas that lost files (a cleaner, the antivirus) and
  // can't run: taken out, so the next start downloads it again. Whether it was.
  async removeBroken(java, { broken = cantRun } = {}) {
    const m = /^temurin-(\d+)[\\/]/.exec(path.relative(this.dir, java || ''));
    if (!m || !(await exists(java)) || !(await broken(java))) return false;
    const home = this.homeFor(m[1]);
    const out = `${home}.broken`;
    try {
      await fsp.rm(out, { recursive: true, force: true });
      await fsp.rename(home, out); // (not while something of it is open, on Windows)
    } catch {
      return false;
    }
    await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
    if (this.found) this.found.delete(Number(m[1]));
    return true;
  }

  // Whether a Java was set up by Havi Hub or by the engine (its downloads of
  // Mojang's runtimes), not picked by the person
  async managed(javaExe) {
    const dirs = [this.dir, await this.prismJavaDir().catch(() => null)].filter(Boolean);
    const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    const file = norm(javaExe);
    return dirs.some((d) => {
      const rel = path.relative(norm(d), file);
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    });
  }

  // Before starting a profile: the Java it needs, installed if missing, and
  // set on the profile. A Java the person chose stays, unless it is too old to
  // run this Minecraft at all. When the engine's check would refuse it (it
  // only starts a Java its components accept: accepted, from javacheck.js,
  // [17] for 1.20.1), the profile skips that check instead: the person chose
  // that Java, and it is new enough. One set up by Havi Hub or the engine for
  // the version the profile had before (a clone moved to 26.x, say) follows
  // the new version.
  // Returns null (nothing changed), { kept: { java, major, accepted } } (the
  // person's Java stays, the check is skipped from now on) or { major, java,
  // replaced }, replaced being { java, major } when a Java the person chose
  // had to go.
  async ensureFor(cfg, mcVersion, { accepted = [], skipCheck = false, wanted = () => true } = {}) {
    const needed = requiredJavaMajor(mcVersion);
    if (!needed) return null;
    const allowed = skipCheck ? [] : accepted.filter((m) => Number.isInteger(m) && m > 0);
    const fits = (have) => !have || !allowed.length || allowed.includes(have);
    // the one to install: what Minecraft needs, when the engine accepts it
    const major = !allowed.length || allowed.includes(needed) ? needed : Math.max(...allowed);
    let replaced = null;
    if (qtBool(cfg.get('OverrideJavaLocation', ''))) {
      const chosen = cfg.get('JavaPath', '');
      if (chosen && (await exists(chosen))) {
        const have = await majorAt(chosen);
        if (!(await this.managed(chosen))) {
          if (!have || (have >= needed && fits(have))) return null;
          if (have >= needed) {
            await setOn(cfg, { IgnoreJavaCompatibility: true });
            return { kept: { java: chosen, major: have, accepted: allowed } };
          }
          replaced = { java: chosen, major: have };
        } else if (have === major) return null;
      }
    }
    let java = await this.installed(major);
    if (!java) {
      java = await this.install(major).catch(async (e) => {
        // (without internet, say: a 32-bit one here is better than no game)
        const here = e && e.code === 'CANCELLED' ? null : await this.lookup(major, { any: true });
        if (!here) throw e;
        return here;
      });
    }
    // (stopped during the download: that profile may be another by now, or gone)
    if (!wanted()) return null;
    const current = cfg.get('JavaPath', '');
    if (current !== java) {
      await setOn(cfg, { OverrideJavaLocation: true, JavaPath: java, AutomaticJava: false });
    }
    return { major, java, replaced };
  }
}

module.exports = { JavaInstaller, requiredJavaMajor, adoptiumOs, adoptiumArch, findHome, majorOf };
