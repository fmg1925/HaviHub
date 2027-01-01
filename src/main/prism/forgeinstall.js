// The first time a version of Forge or NeoForge starts, ForgeWrapper runs its
// installer, which makes the patched game jar in the shared libraries folder.
// That folder is read-only in the sandbox ("Read-only file system"), so Havi
// Hub runs that step before the game, outside the sandbox, through a small
// class of its own (build/forge/HavihubForgeInstall.java, forgerunner.js). No
// game or mod is loaded. On Linux sandbox.js also does it, for a new profile
// whose files the engine has just downloaded.
//
// It runs only what the engine's own metadata names, each file checked against
// the SHA-1 written there. A profile with its own description of the loader
// starts without this step.
const path = require('node:path');
const fsp = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { exists } = require('../util/fsx');
const { hashFile } = require('../util/hash');
const runner = require('./forgerunner');

const FORGEWRAPPER_MAIN = 'io.github.zekerzhayard.forgewrapper.installer.Main';
const LOADERS = ['net.minecraftforge', 'net.neoforged'];
const SAFE = /^[A-Za-z0-9_.+-]+$/;

const readJson = async (file) => {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return null;
  }
};

// A Maven name (group:artifact:version[:classifier][@ext]) as its path in a
// libraries folder; null when it isn't one, or names a place outside it
function mavenPath(name) {
  const [coords, ext = 'jar'] = String(name || '').split('@');
  const parts = coords.split(':');
  if (parts.length < 3 || parts.length > 4 || ![...parts, ext].every((p) => SAFE.test(p) && p !== '.' && p !== '..')) return null;
  const [group, artifact, version, classifier] = parts;
  return path.join(...group.split('.'), artifact, version, `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`);
}

// The SHA-1 the metadata gives for a library's file, or ''
function sha1Of(lib) {
  const a = lib && lib.downloads && lib.downloads.artifact;
  const h = String((a && a.sha1) || '').toLowerCase();
  return /^[0-9a-f]{40}$/.test(h) ? h : '';
}

// The files Forge's install step needs and makes, for a profile that starts
// through ForgeWrapper: { wrapper, installer, libraries, minecraft, client },
// client being the jar it makes, and sha1 what the first, second and fourth
// must be. null for any other profile (Fabric, vanilla, Forge before 1.13…),
// for one with its own copy of the loader's description (patches/), or when
// the engine's can't be read or doesn't say the SHA-1.
async function forgeSetupOf(root, dataDir) {
  if (!root || !dataDir) return null;
  const pack = await readJson(path.join(root, 'mmc-pack.json'));
  const comps = pack && Array.isArray(pack.components) ? pack.components : [];
  const mc = comps.find((c) => c && c.uid === 'net.minecraft');
  const loader = comps.find((c) => c && LOADERS.includes(c.uid));
  if (!mc || !loader || !SAFE.test(String(mc.version || '')) || !SAFE.test(String(loader.version || ''))) return null;
  if (await fsp.lstat(path.join(root, 'patches', `${loader.uid}.json`)).catch((e) => e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return null;
  const meta = await readJson(path.join(dataDir, 'meta', loader.uid, `${loader.version}.json`));
  if (!meta || meta.mainClass !== FORGEWRAPPER_MAIN) return null;
  const wrapper = (Array.isArray(meta.libraries) ? meta.libraries : []).find((l) => l && /^io\.github\.zekerzhayard:ForgeWrapper:/.test(l.name));
  const installer = (Array.isArray(meta.mavenFiles) ? meta.mavenFiles : []).find((l) => l && /:installer$/.test(l.name));
  if (!wrapper || !installer) return null;
  const libraries = path.join(dataDir, 'libraries');
  const at = (name) => {
    const rel = mavenPath(name);
    return rel ? path.join(libraries, rel) : null;
  };
  const game = await readJson(path.join(dataDir, 'meta', mc.uid, `${mc.version}.json`));
  const sha1 = { wrapper: sha1Of(wrapper), installer: sha1Of(installer), minecraft: sha1Of(game && game.mainJar) };
  if (!Object.values(sha1).every(Boolean)) return null;
  const setup = {
    wrapper: at(wrapper.name),
    installer: at(installer.name),
    libraries,
    minecraft: path.join(libraries, 'com', 'mojang', 'minecraft', mc.version, `minecraft-${mc.version}-client.jar`),
    client: at(installer.name.replace(/:installer$/, ':client')),
  };
  return Object.values(setup).every(Boolean) ? { ...setup, sha1 } : null;
}

// Whether the install step is still to be done, and can be: what it makes
// isn't there, and what it needs is (the engine downloads it when the game
// starts), being the very files the metadata names
async function needsInstall(setup) {
  if (!setup || (await exists(setup.client))) return false;
  for (const k of ['wrapper', 'installer', 'minecraft']) {
    if (!(await exists(setup[k]))) return false;
    if ((await hashFile(setup[k], 'sha1').catch(() => '')) !== setup.sha1[k]) return false;
  }
  return true;
}

// Havi Hub's class, in dir (made again if it changed)
async function writeRunner(dir) {
  const file = path.join(dir, `${runner.NAME}.class`);
  const bytes = Buffer.from(runner.CLASS, 'base64');
  const have = await fsp.readFile(file).catch(() => null);
  if (!have || !have.equals(bytes)) {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(file, bytes);
  }
  return dir;
}

// The java command and arguments for the install step
function command(java, classDir, setup) {
  return [java, ['-cp', classDir, runner.NAME, setup.wrapper, setup.installer, setup.libraries, setup.minecraft]];
}

// Runs the install step with java; { ok, output } (its last lines)
async function runInstall(setup, { java, classDir, timeout = 10 * 60 * 1000, signal } = {}) {
  await writeRunner(classDir);
  const [exe, argv] = command(java, classDir, setup);
  const env = { ...process.env };
  for (const k of ['JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS']) delete env[k];
  return new Promise((resolve) => {
    execFile(exe, argv, { timeout, signal, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const output = `${stdout || ''}\n${stderr || ''}`.trim().split('\n').slice(-20).join('\n');
      resolve({ ok: !err, output });
    });
  });
}

// What the sandbox's script reads for a profile (Linux): one path a line, then the SHA-1
function scriptFile({ java, classDir, setup }) {
  return `${[java, classDir, setup.wrapper, setup.installer, setup.libraries, setup.minecraft, setup.client, setup.sha1.wrapper, setup.sha1.installer, setup.sha1.minecraft].join('\n')}\n`;
}

module.exports = { FORGEWRAPPER_MAIN, mavenPath, forgeSetupOf, needsInstall, writeRunner, command, runInstall, scriptFile };
