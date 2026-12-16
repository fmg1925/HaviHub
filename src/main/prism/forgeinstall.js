// Forge and NeoForge start through ForgeWrapper, which, the first time a
// version starts, runs Forge's installer: its processors make the patched
// game jar (forge-<version>-client.jar and the files it is made from) in the
// libraries folder, shared by every profile. In the game's sandbox that
// folder is read-only (a game must not change what other profiles start),
// so that first start failed with "Read-only file system".
//
// Havi Hub runs that same step itself, outside the sandbox, before the game:
// ForgeWrapper's Installer with Forge's installer jar, through a small class
// of Havi Hub's (build/forge/HavihubForgeInstall.java, forgerunner.js).
// Neither the game nor any mod is loaded for it. On Linux the sandbox's
// script does it too, just before the sandbox, when the engine has just
// downloaded what it needs (sandbox.js): the first start of a new profile.
const path = require('node:path');
const fsp = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { exists } = require('../util/fsx');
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

// The files Forge's install step needs and makes, for a profile that starts
// through ForgeWrapper: { wrapper, installer, libraries, minecraft, client },
// client being the jar it makes. null for any other profile (Fabric, vanilla,
// Forge before 1.13…) or when the engine's description of it can't be read.
async function forgeSetupOf(root, dataDir) {
  if (!root || !dataDir) return null;
  const pack = await readJson(path.join(root, 'mmc-pack.json'));
  const comps = pack && Array.isArray(pack.components) ? pack.components : [];
  const mc = comps.find((c) => c && c.uid === 'net.minecraft');
  const loader = comps.find((c) => c && LOADERS.includes(c.uid));
  if (!mc || !loader || !SAFE.test(String(mc.version || '')) || !SAFE.test(String(loader.version || ''))) return null;
  // the profile's own copy of the component, if it has one, as the engine
  const meta = (await readJson(path.join(root, 'patches', `${loader.uid}.json`))) || (await readJson(path.join(dataDir, 'meta', loader.uid, `${loader.version}.json`)));
  if (!meta || meta.mainClass !== FORGEWRAPPER_MAIN) return null;
  const wrapper = (Array.isArray(meta.libraries) ? meta.libraries : []).find((l) => l && /^io\.github\.zekerzhayard:ForgeWrapper:/.test(l.name));
  const installer = (Array.isArray(meta.mavenFiles) ? meta.mavenFiles : []).find((l) => l && /:installer$/.test(l.name));
  if (!wrapper || !installer) return null;
  const libraries = path.join(dataDir, 'libraries');
  const at = (name) => {
    const rel = mavenPath(name);
    return rel ? path.join(libraries, rel) : null;
  };
  const setup = {
    wrapper: at(wrapper.name),
    installer: at(installer.name),
    libraries,
    minecraft: path.join(libraries, 'com', 'mojang', 'minecraft', mc.version, `minecraft-${mc.version}-client.jar`),
    client: at(installer.name.replace(/:installer$/, ':client')),
  };
  return Object.values(setup).every(Boolean) ? setup : null;
}

// Whether the install step is still to be done, and can be: what it makes
// isn't there, and what it needs is (the engine downloads it when the game
// starts)
async function needsInstall(setup) {
  if (!setup || (await exists(setup.client))) return false;
  for (const f of [setup.wrapper, setup.installer, setup.minecraft]) if (!(await exists(f))) return false;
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
async function runInstall(setup, { java, classDir, timeout = 10 * 60 * 1000 } = {}) {
  await writeRunner(classDir);
  const [exe, argv] = command(java, classDir, setup);
  const env = { ...process.env };
  for (const k of ['JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS']) delete env[k];
  return new Promise((resolve) => {
    execFile(exe, argv, { timeout, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const output = `${stdout || ''}\n${stderr || ''}`.trim().split('\n').slice(-20).join('\n');
      resolve({ ok: !err, output });
    });
  });
}

// What the sandbox's script reads for a profile (Linux): one path a line
function scriptFile({ java, classDir, setup }) {
  return `${[java, classDir, setup.wrapper, setup.installer, setup.libraries, setup.minecraft, setup.client].join('\n')}\n`;
}

module.exports = { FORGEWRAPPER_MAIN, mavenPath, forgeSetupOf, needsInstall, writeRunner, command, runInstall, scriptFile };
