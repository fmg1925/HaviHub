// Forge's install step outside the game's sandbox (prism/forgeinstall.js,
// sandbox.js FORGE_SH)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const fi = require('../src/main/prism/forgeinstall');
const runner = require('../src/main/prism/forgerunner');
const sb = require('../src/main/sandbox');

const write = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

// a data folder with a Forge 1.20.1 profile, as the engine leaves it
function forgeProfile(dir, { loader = 'net.minecraftforge', version = '47.4.10', mainClass = fi.FORGEWRAPPER_MAIN } = {}) {
  const data = path.join(dir, 'data');
  const root = path.join(data, 'instances', 'Zombie Invade 100 Days');
  write(path.join(root, 'instance.cfg'), '[General]\n');
  write(path.join(root, 'mmc-pack.json'), JSON.stringify({ components: [{ uid: 'org.lwjgl3', version: '3.3.1' }, { uid: 'net.minecraft', version: '1.20.1' }, { uid: loader, version }] }));
  // (every file the tests write is the word "jar")
  const downloads = { artifact: { sha1: require('node:crypto').createHash('sha1').update('jar').digest('hex'), size: 3, url: 'https://example.invalid/x.jar' } };
  write(path.join(data, 'meta', 'net.minecraft', '1.20.1.json'), JSON.stringify({ mainJar: { name: 'com.mojang:minecraft:1.20.1:client', downloads } }));
  write(
    path.join(data, 'meta', loader, `${version}.json`),
    JSON.stringify({
      mainClass,
      libraries: [{ name: 'io.github.zekerzhayard:ForgeWrapper:prism-2026-08-01', downloads }, { name: 'cpw.mods:securejarhandler:2.1.10' }],
      mavenFiles: [{ name: `net.minecraftforge:forge:1.20.1-${version}:installer`, downloads }, { name: 'net.minecraftforge:binarypatcher:1.1.1' }],
    }),
  );
  return { data, root };
}

test('a Maven name as its path, never outside the libraries folder', () => {
  assert.equal(fi.mavenPath('net.minecraftforge:forge:1.20.1-47.4.10:installer'), path.join('net', 'minecraftforge', 'forge', '1.20.1-47.4.10', 'forge-1.20.1-47.4.10-installer.jar'));
  assert.equal(fi.mavenPath('de.oceanlabs.mcp:mcp_config:1.20.1-20230612.114412@zip'), path.join('de', 'oceanlabs', 'mcp', 'mcp_config', '1.20.1-20230612.114412', 'mcp_config-1.20.1-20230612.114412.zip'));
  for (const bad of ['a:b', 'a:..:1', 'a:b:../../x', 'a/b:c:1', 'a:b:1:c:d', '', null]) assert.equal(fi.mavenPath(bad), null, String(bad));
});

test("a Forge profile's install step: what it needs and makes, and when it is to be done", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-forge-'));
  try {
    const { data, root } = forgeProfile(dir);
    const libs = path.join(data, 'libraries');
    const setup = await fi.forgeSetupOf(root, data);
    const { sha1, ...paths } = setup;
    assert.deepEqual(Object.keys(sha1), ['wrapper', 'installer', 'minecraft']);
    assert.deepEqual(paths, {
      wrapper: path.join(libs, 'io', 'github', 'zekerzhayard', 'ForgeWrapper', 'prism-2026-08-01', 'ForgeWrapper-prism-2026-08-01.jar'),
      installer: path.join(libs, 'net', 'minecraftforge', 'forge', '1.20.1-47.4.10', 'forge-1.20.1-47.4.10-installer.jar'),
      libraries: libs,
      minecraft: path.join(libs, 'com', 'mojang', 'minecraft', '1.20.1', 'minecraft-1.20.1-client.jar'),
      client: path.join(libs, 'net', 'minecraftforge', 'forge', '1.20.1-47.4.10', 'forge-1.20.1-47.4.10-client.jar'),
    });
    // not before the engine has downloaded what it needs
    assert.equal(await fi.needsInstall(setup), false);
    for (const f of [setup.wrapper, setup.installer, setup.minecraft]) write(f, 'jar');
    assert.equal(await fi.needsInstall(setup), true);
    // nor once it is done
    write(setup.client, 'jar');
    assert.equal(await fi.needsInstall(setup), false);

    // files that aren't the ones the engine's metadata names: never run
    for (const f of ['wrapper', 'installer', 'minecraft']) {
      fs.rmSync(setup.client, { force: true });
      write(setup[f], 'another jar');
      assert.equal(await fi.needsInstall(setup), false, f);
      write(setup[f], 'jar');
    }
    assert.equal(await fi.needsInstall(setup), true);

    // a profile with its own description of the loader, whatever it says
    // (another jar, the same one): this step is not for it
    const meta = JSON.parse(fs.readFileSync(path.join(data, 'meta', 'net.minecraftforge', '47.4.10.json'), 'utf8'));
    const others = { ...meta, libraries: [{ ...meta.libraries[0], name: 'io.github.zekerzhayard:ForgeWrapper:other' }] };
    for (const own of [{ mainClass: 'cpw.mods.modlauncher.Launcher' }, others, meta, 'not even JSON']) {
      write(path.join(root, 'patches', 'net.minecraftforge.json'), JSON.stringify(own));
      assert.equal(await fi.forgeSetupOf(root, data), null);
    }
    fs.rmSync(path.join(root, 'patches'), { recursive: true });
    // metadata without the SHA-1 of what would run: nothing
    const unsigned = forgeProfile(path.join(dir, 'unsigned'));
    const file = path.join(unsigned.data, 'meta', 'net.minecraftforge', '47.4.10.json');
    write(file, fs.readFileSync(file, 'utf8').replace(/"sha1":"[^"]*"/, '"sha1":""'));
    assert.equal(await fi.forgeSetupOf(unsigned.root, unsigned.data), null);
    // NeoForge too; Forge before 1.13 (launchwrapper), Fabric and vanilla not
    const neo = forgeProfile(path.join(dir, 'neo'), { loader: 'net.neoforged' });
    assert.ok(await fi.forgeSetupOf(neo.root, neo.data));
    const old = forgeProfile(path.join(dir, 'old'), { mainClass: 'net.minecraft.launchwrapper.Launch' });
    assert.equal(await fi.forgeSetupOf(old.root, old.data), null);
    const fabric = forgeProfile(path.join(dir, 'fabric'), { loader: 'net.fabricmc.fabric-loader' });
    assert.equal(await fi.forgeSetupOf(fabric.root, fabric.data), null);
    // a version that would name another place: nothing
    const odd = forgeProfile(path.join(dir, 'odd'), { version: '../../x' });
    assert.equal(await fi.forgeSetupOf(odd.root, odd.data), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Havi Hub's class is a Java 8 class that calls ForgeWrapper's installer", () => {
  const b = Buffer.from(runner.CLASS, 'base64');
  assert.equal(b.readUInt32BE(0), 0xcafebabe);
  assert.equal(b.readUInt16BE(6), 52, 'class file version 52: Java 8');
  const text = b.toString('latin1');
  for (const s of ['HavihubForgeInstall', 'io.github.zekerzhayard.forgewrapper.installer.Installer', 'getData', 'install']) assert.ok(text.includes(s), s);
  // and it is made from the source in build/forge
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'forge', 'HavihubForgeInstall.java'), 'utf8');
  assert.match(src, /public class HavihubForgeInstall/);
});

test('the install step runs with the java given, and says whether it worked', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-forge-run-'));
  try {
    const { data, root } = forgeProfile(dir);
    const setup = await fi.forgeSetupOf(root, data);
    const java = path.join(dir, 'java');
    const seen = path.join(dir, 'seen');
    write(java, `#!/bin/sh\nprintf '%s\\n' "$@" > '${seen}'\n[ -z "$JAVA_TOOL_OPTIONS" ] || exit 3\n`);
    fs.chmodSync(java, 0o755);
    const classDir = path.join(dir, 'cls');
    process.env.JAVA_TOOL_OPTIONS = '-javaagent:/x.jar';
    let r;
    try {
      r = await fi.runInstall(setup, { java, classDir });
    } finally {
      delete process.env.JAVA_TOOL_OPTIONS;
    }
    assert.equal(r.ok, true, r.output);
    assert.deepEqual(fs.readFileSync(seen, 'utf8').trim().split('\n'), ['-cp', classDir, 'HavihubForgeInstall', setup.wrapper, setup.installer, setup.libraries, setup.minecraft]);
    assert.ok(fs.existsSync(path.join(classDir, 'HavihubForgeInstall.class')));
    write(java, '#!/bin/sh\necho "processor failed" >&2\nexit 1\n');
    const bad = await fi.runInstall(setup, { java, classDir });
    assert.equal(bad.ok, false);
    assert.match(bad.output, /processor failed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the sandbox's script does the step before the sandbox, only when it is to be done", { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-forge-sh-'));
  try {
    const { data, root } = forgeProfile(dir);
    const setup = await fi.forgeSetupOf(root, data);
    for (const f of [setup.wrapper, setup.installer, setup.minecraft]) write(f, 'jar');
    // a fake java: says how it was called, and makes the jar Forge makes
    const java = path.join(dir, "it's java");
    const calls = path.join(dir, 'calls');
    write(java, `#!/bin/sh\necho "$*" >> '${calls}'\necho made > '${setup.client}'\n`);
    fs.chmodSync(java, 0o755);
    const forgeDir = path.join(dir, 'forge');
    write(path.join(forgeDir, 'Zombie Invade 100 Days'), fi.scriptFile({ java, classDir: forgeDir, setup }));
    const mc = path.join(root, 'minecraft');
    const sh = `java=/nonexistent\n${sb.FORGE_SH(forgeDir)}`;
    const run = (id = 'Zombie Invade 100 Days') => spawnSync('sh', ['-c', sh], { env: { ...process.env, INST_ID: id, INST_MC_DIR: mc }, encoding: 'utf8' });
    let r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /Forge prepares its game files/);
    assert.match(r.stderr, /done\./);
    assert.equal(fs.readFileSync(calls, 'utf8').trim(), `-cp ${forgeDir} HavihubForgeInstall ${setup.wrapper} ${setup.installer} ${setup.libraries} ${setup.minecraft}`);
    assert.ok(fs.existsSync(path.join(mc, 'logs', 'havihub-forge-install.log')));
    // done: not again
    r = run();
    assert.equal(r.stderr, '');
    assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 1);
    // files that aren't the ones the engine's metadata names: not run
    fs.rmSync(setup.client);
    write(setup.installer, 'another jar');
    r = run();
    assert.equal(r.stderr, '');
    assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 1);
    write(setup.installer, 'jar');
    // its log is written in the game's folder, never through a link left there
    const log = path.join(mc, 'logs', 'havihub-forge-install.log');
    const outside = path.join(dir, 'outside');
    write(outside, 'mine');
    for (const make of [fs.symlinkSync, fs.linkSync]) {
      fs.rmSync(log);
      make(outside, log);
      assert.match(run().stderr, /done\./);
      assert.equal(fs.readFileSync(outside, 'utf8'), 'mine');
      fs.rmSync(setup.client);
    }
    write(setup.client, 'jar');
    // another profile, or none: nothing
    fs.rmSync(setup.client);
    r = run('Other');
    assert.equal(r.stderr, '');
    // a step that fails is said, and the game starts all the same
    write(java, '#!/bin/sh\nexit 1\n');
    r = run();
    assert.equal(r.status, 0);
    assert.match(r.stderr, /could not prepare its files/);
    // and the whole script stays valid shell with it
    const all = spawnSync('sh', ['-n'], { input: sb.linuxScript({ args: ['--ro-bind', '/usr', '/usr'], forgeDir }) });
    assert.equal(all.status, 0, String(all.stderr));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
