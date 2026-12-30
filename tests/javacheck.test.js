// The engine's Java check, made by Havi Hub too: which Java versions a profile
// accepts, and why a start failed when the engine says so only in its own
// (closed) console window.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { acceptedJavaMajors, skipsJavaCheck, triedArgs, javaProblem, cantRun, withoutOption, dropRefusedOptions, splitArgs, joinArgs } = require('../src/main/prism/javacheck');
const { IniFile } = require('../src/main/util/ini');
const { whyTextForTests: whyText } = require('../src/main/prism/gameconsole');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-javacheck-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}
const bin = process.platform === 'win32' ? 'javaw.exe' : 'java';
const jre = (name, version) => {
  write(path.join(tmp, 'jvm', name, 'release'), `JAVA_VERSION="${version}"\n`);
  return write(path.join(tmp, 'jvm', name, 'bin', bin), '');
};

// a data folder with the engine's metadata, and a Fabric 1.14.2 profile in it
const data = path.join(tmp, 'data');
write(path.join(data, 'meta', 'net.minecraft', '1.14.2.json'), JSON.stringify({ uid: 'net.minecraft', version: '1.14.2', compatibleJavaMajors: [8] }));
write(path.join(data, 'meta', 'net.fabricmc.fabric-loader', '0.20.1.json'), JSON.stringify({ uid: 'net.fabricmc.fabric-loader', version: '0.20.1' }));
write(path.join(data, 'prismlauncher.cfg'), '[General]\nIgnoreJavaCompatibility=false\n');
function profile(name, cfg, components = [['net.minecraft', '1.14.2'], ['net.fabricmc.fabric-loader', '0.20.1']]) {
  const root = path.join(data, 'instances', name);
  write(path.join(root, 'mmc-pack.json'), JSON.stringify({ formatVersion: 1, components: components.map(([uid, version]) => ({ uid, version })) }));
  // (written as the engine writes it: QSettings doubles each backslash, as in C:\\Users)
  write(path.join(root, 'instance.cfg'), `[General]\n${Object.entries(cfg).map(([k, v]) => `${k}=${String(v).replace(/\\/g, '\\\\')}`).join('\n')}\n`);
  return root;
}
const java17 = jre('java-17', '17.0.21.1');
const java8 = jre('java-8', '1.8.0_514');

test('the Java versions a profile accepts come from its components in the metadata', async () => {
  assert.deepEqual(await acceptedJavaMajors(profile('a', {}), data), [8]);
  // no metadata (not downloaded yet), or no data folder: no limit known
  assert.deepEqual(await acceptedJavaMajors(profile('b', {}, [['net.minecraft', '9.9']]), data), []);
  assert.deepEqual(await acceptedJavaMajors(profile('c', {}), null), []);
  // a profile's own component (patches/) counts before the metadata
  const own = profile('d', {});
  write(path.join(own, 'patches', 'net.minecraft.json'), JSON.stringify({ compatibleJavaMajors: [17, 21] }));
  assert.deepEqual(await acceptedJavaMajors(own, data), [17, 21]);
  // names from the profile never leave the metadata folder
  assert.deepEqual(await acceptedJavaMajors(profile('e', {}, [['..', '..'], ['net.minecraft', '../1.14.2']]), data), []);
});

test('"skip the Java check" follows the profile only while it chooses its own Java', () => {
  const ini = (text) => new IniFile(`[General]\n${text}\n`);
  assert.equal(skipsJavaCheck(ini('OverrideJavaLocation=true\nIgnoreJavaCompatibility=true'), ini('IgnoreJavaCompatibility=false')), true);
  assert.equal(skipsJavaCheck(ini('OverrideJavaLocation=true'), ini('IgnoreJavaCompatibility=true')), false);
  assert.equal(skipsJavaCheck(ini('OverrideJavaLocation=false\nIgnoreJavaCompatibility=false'), ini('IgnoreJavaCompatibility=true')), true);
});

test('why the engine refuses a Java: not on the list, or not there at all', async () => {
  const picked = (java, more = '') => profile(`p${Math.random()}`, { OverrideJavaLocation: 'true', JavaPath: java, ...(more ? { IgnoreJavaCompatibility: more } : {}) });
  assert.deepEqual(await javaProblem(picked(java17), data), { kind: 'incompatible', java: java17, have: 17, accepted: [8] });
  assert.equal(await javaProblem(picked(java8), data), null);
  assert.equal(await javaProblem(picked(java17, 'true'), data), null);
  const gone = path.join(tmp, 'jvm', 'gone', 'bin', bin);
  assert.deepEqual(await javaProblem(picked(gone), data), { kind: 'missing', java: gone });
  // no Java chosen anywhere: the engine finds one itself
  assert.equal(await javaProblem(profile('auto', {}), data), null);
});

test('the console says why in words, and something useful when nobody knows', () => {
  const T = { whyIncompatible: 'Java {have} ({java}) not in {list}', whyMissing: 'gone: {java}', whyUnknown: 'unknown' };
  assert.equal(whyText(T, { kind: 'incompatible', java: '/j', have: 17, accepted: [8, 11] }), 'Java 17 (/j) not in 8, 11');
  assert.equal(whyText(T, { kind: 'missing', java: '/j' }), 'gone: /j');
  assert.equal(whyText(T, null), 'unknown');
});

test('a Java that refuses an option of the Java arguments: which one, and whose arguments', async () => {
  const java21 = jre('java-21', '21.0.9');
  const args = '-XX:+UseZGC -Xms8192m -Xmx8192m -javaagent:/x/agent.jar -XX:+UseCompactObjectHeaders "-Dname=a b" @/tmp/more.txt';
  const calls = [];
  const run = async (java, argv) => {
    calls.push({ java, argv });
    return "Unrecognized VM option 'UseCompactObjectHeaders'\nError: Could not create the Java Virtual Machine.\n";
  };
  // the launcher-wide arguments (the profile doesn't have its own)
  // (written as the engine writes it: QSettings quotes the value and escapes its quotes)
  write(path.join(data, 'prismlauncher.cfg'), `[General]\nIgnoreJavaCompatibility=false\nJvmArgs="${args.replace(/"/g, '\\"')}"\n`);
  const own = { OverrideJavaLocation: 'true', JavaPath: java21 };
  assert.deepEqual(await javaProblem(profile('vm1', own, [['net.minecraft', '9.9']]), data, { run }), { kind: 'vmOption', java: java21, have: 21, option: 'UseCompactObjectHeaders', own: false });
  // tried without what loads code or memory, and only asking its version
  assert.equal(calls[0].java, java21);
  assert.deepEqual(calls[0].argv, ['-XX:+UseZGC', '-XX:+UseCompactObjectHeaders', '-version']);
  // the profile's own arguments
  const mine = { ...own, OverrideJavaArgs: 'true', JvmArgs: '--add-modules jdk.nope' };
  const run2 = async () => 'Error occurred during initialization of boot layer\njava.lang.module.FindException: Module jdk.nope not found\n';
  assert.deepEqual(await javaProblem(profile('vm2', mine, [['net.minecraft', '9.9']]), data, { run: run2 }), { kind: 'vmOption', java: java21, have: 21, option: 'jdk.nope', own: true });
  // a Java that starts with them: no reason found; no arguments: not tried
  assert.equal(await javaProblem(profile('vm3', mine, [['net.minecraft', '9.9']]), data, { run: async () => 'openjdk version "21"' }), null);
  let tried = false;
  assert.equal(await javaProblem(profile('vm4', { ...own, OverrideJavaArgs: 'true', JvmArgs: '-Xmx2g' }, [['net.minecraft', '9.9']]), data, { run: async () => ((tried = true), '') }), null);
  assert.equal(tried, false);
  write(path.join(data, 'prismlauncher.cfg'), '[General]\nIgnoreJavaCompatibility=false\n');
});

test('a Java is only tried with options: nothing that names code, a place to load it from, a command or a file', () => {
  const split = (s) => triedArgs(s.split(' '));
  assert.deepEqual(split('-XX:+UseZGC -cp /x Main -XX:MaxGCPauseMillis=50 --class-path=/x -classpath /y -p /z --module-path /z -m a/b --module=a/b -jar x.jar Main @args'), ['-XX:+UseZGC', '-XX:MaxGCPauseMillis=50']);
  assert.deepEqual(split('-Djava.system.class.loader=A -Djava.class.path=/x --patch-module a=b --upgrade-module-path /x -Xbootclasspath/a:x.jar -Xrunjdwp:x -Xlog:gc:file=/x -Xloggc:/x -XX:SharedArchiveFile=/x -XX:OnError=x -XX:ErrorFile=x -XX:CompileCommandFile=x -XX:HeapDumpPath=x -XX:JVMCILibPath=x -javaagent:x -Xmx4g'), []);
  assert.deepEqual(split('-XX:+UnlockExperimentalVMOptions -XX:+HeapDumpOnOutOfMemoryError --add-modules jdk.incubator.vector --add-opens java.base/a=ALL-UNNAMED --enable-native-access=ALL-UNNAMED -Xshare:auto -Xnoclassgc --add-modules'), ['-XX:+UnlockExperimentalVMOptions', '-XX:+HeapDumpOnOutOfMemoryError', '--add-modules', 'jdk.incubator.vector', '--add-opens', 'java.base/a=ALL-UNNAMED', '--enable-native-access=ALL-UNNAMED', '-Xshare:auto', '-Xnoclassgc']);
  assert.deepEqual(triedArgs(['--add-modules', '-cp', '/x', 'Main']), []);
});

test('the console names the option Java refused', () => {
  const T = { whyVmOption: 'Java {have} ({java}) refuses {option} in {where}', whereOwn: 'its own', whereGlobal: 'the global ones', whyUnknown: 'unknown' };
  assert.equal(whyText(T, { kind: 'vmOption', java: '/j', have: 17, option: 'UseCompactObjectHeaders', own: false }), 'Java 17 (/j) refuses UseCompactObjectHeaders in the global ones');
  assert.equal(whyText(T, { kind: 'vmOption', java: '/j', have: 17, option: 'X', own: true }), 'Java 17 (/j) refuses X in its own');
});

test('a real Java 17, when there is one: it refuses a Java 24 option', { skip: !fs.existsSync('/usr/lib/jvm/java-17-openjdk/bin/java') }, async () => {
  const j = '/usr/lib/jvm/java-17-openjdk/bin/java';
  const root = profile('real17', { OverrideJavaLocation: 'true', JavaPath: j, OverrideJavaArgs: 'true', JvmArgs: '-XX:+UseZGC -XX:+UnlockExperimentalVMOptions -XX:+UseCompactObjectHeaders' }, [['net.minecraft', '9.9']]);
  const why = await javaProblem(root, data);
  assert.equal(why.kind, 'vmOption');
  assert.equal(why.option, 'UseCompactObjectHeaders');
});

test('the option Java refused, out of the arguments: an -XX one, a module, any other', () => {
  const args = ['-XX:+UseZGC', '-XX:+UnlockExperimentalVMOptions', '-XX:+UseCompactObjectHeaders', '--add-modules', 'jdk.incubator.vector,jdk.nope', '--add-modules=jdk.nope', '--enable-native-access=ALL-UNNAMED', '-Dname=a b'];
  assert.deepEqual(withoutOption(args, 'UseCompactObjectHeaders'), ['-XX:+UseZGC', '-XX:+UnlockExperimentalVMOptions', '--add-modules', 'jdk.incubator.vector,jdk.nope', '--add-modules=jdk.nope', '--enable-native-access=ALL-UNNAMED', '-Dname=a b']);
  assert.deepEqual(withoutOption(args, 'jdk.nope'), ['-XX:+UseZGC', '-XX:+UnlockExperimentalVMOptions', '-XX:+UseCompactObjectHeaders', '--add-modules', 'jdk.incubator.vector', '--enable-native-access=ALL-UNNAMED', '-Dname=a b']);
  assert.deepEqual(withoutOption(['--add-modules', 'jdk.incubator.vector', '-Xmx2g'], 'jdk.incubator.vector'), ['-Xmx2g']);
  assert.deepEqual(withoutOption(args, '--enable-native-access'), args.filter((a) => !a.startsWith('--enable-native-access')));
  // not one of them: the same
  assert.deepEqual(withoutOption(args, 'UseShenandoahGC'), args);
});

test('a profile that did not start for an option: the options out of its own arguments, the global ones kept', async () => {
  const java21 = jre('java-21b', '21.0.9');
  const global = '-XX:+UseZGC -XX:+UseCompactObjectHeaders -XX:+UseCompactObjectHeadersX "-Dname=a b" -Xmx4g';
  write(path.join(data, 'prismlauncher.cfg'), `[General]\nIgnoreJavaCompatibility=false\nJvmArgs="${global.replace(/"/g, '\\"')}"\n`);
  const root = profile('drop1', { OverrideJavaLocation: 'true', JavaPath: java21 }, [['net.minecraft', '9.9']]);
  // this Java refuses the first -XX option it doesn't know, each time
  const known = new Set(['UseZGC']);
  const run = async (java, argv) => {
    const bad = argv.map((a) => /^-XX:[+-](\w+)$/.exec(a)).find((m) => m && !known.has(m[1]));
    return bad ? `Unrecognized VM option '${bad[1]}'\n` : 'openjdk version "21"\n';
  };
  assert.deepEqual(await dropRefusedOptions(root, data, { run }), { removed: ['UseCompactObjectHeaders', 'UseCompactObjectHeadersX'], own: false });
  const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
  assert.equal(String(icfg.get('OverrideJavaArgs')), 'true');
  assert.equal(icfg.get('JvmArgs'), '-XX:+UseZGC "-Dname=a b" -Xmx4g');
  // the launcher-wide ones as they were
  const gcfg = await IniFile.load(path.join(data, 'prismlauncher.cfg'));
  assert.equal(gcfg.get('JvmArgs'), global);
  // nothing left to take out: nothing done
  assert.deepEqual(await dropRefusedOptions(root, data, { run }), { removed: [], own: true });
  write(path.join(data, 'prismlauncher.cfg'), '[General]\nIgnoreJavaCompatibility=false\n');
});

test('arguments typed wrong: which one, and the profile starts without it', async () => {
  const java21 = jre('java-21c', '21.0.9');
  // as Java 21 answers to what it is tried with
  const run = async (java, argv) => {
    if (argv.filter((a) => /^-XX:\+Use\w+GC$/.test(a)).length > 1) return 'Error occurred during initialization of VM\nMultiple garbage collectors selected\n';
    if (argv.includes('-XX:UseG1GC')) return "Missing +/- setting for VM option 'UseG1GC'\nError: Could not create the Java Virtual Machine.\n";
    return 'openjdk version "21"\n';
  };
  const cases = [
    ['Xmx4G -Dx=1', ['Xmx4G'], '-Dx=1'],
    ['-Dx=1 -Xmx 4G', ['-Xmx', '4G'], '-Dx=1'],
    ['-Xmx=4G -Xss2x', ['-Xmx=4G', '-Xss2x'], ''],
    ['- XX:+UseG1GC', ['-', 'XX:+UseG1GC'], ''],
    ['—XX:+UseG1GC -Xmx4G', ['—XX:+UseG1GC'], '-Xmx4G'],
    ['-XX:UseG1GC -Xmx4G', ['UseG1GC'], '-Xmx4G'],
    ['-XX:+UseG1GC -Xmx4G -XX:+UseZGC', ['UseG1GC'], '-Xmx4G -XX:+UseZGC'],
    // nothing wrong in these
    ['-Xmx4G -Xms512m -Xss1M -Xmn100000 -Dname="a b" -cp x.jar @more.txt --add-modules jdk.incubator.vector', [], null],
  ];
  for (const [i, [args, removed, left]] of cases.entries()) {
    const root = profile(`typed${i}`, { OverrideJavaLocation: 'true', JavaPath: java21, OverrideJavaArgs: 'true' }, [['net.minecraft', '9.9']]);
    // (the profile's file as the engine writes it)
    await IniFile.edit(path.join(root, 'instance.cfg'), (cfg) => cfg.set('JvmArgs', args));
    const why = await javaProblem(root, data, { run });
    assert.deepEqual(why && [why.kind, why.option, why.own], removed.length ? ['vmOption', removed[0], true] : null, args);
    assert.deepEqual((await dropRefusedOptions(root, data, { run })).removed, removed, args);
    assert.equal((await IniFile.load(path.join(root, 'instance.cfg'))).get('JvmArgs'), left ?? args);
  }
});

test('the arguments are split as the engine splits them, and joined again the same', () => {
  assert.deepEqual(splitArgs('-Dname="a b"  "-Dx=c d" -Dy=\'e f\' -Dz=C:\\g -Xmx4g "" "-open i'), ['-Dname=a b', '-Dx=c d', '-Dy=e f', '-Dz=C:\\g', '-Xmx4g', '-open i']);
  for (const args of [['-Dname=a b', '-Xmx4g'], ['-Dp=C:\\x y\\z', '-Dq=C:\\x'], ['-Dq="it\'s"', "-Dr=it's one"]]) assert.deepEqual(splitArgs(joinArgs(args)), args);
  // a Windows path with no spaces goes back as it was: the engine takes its backslashes as they are
  assert.equal(joinArgs(splitArgs('-Djava.io.tmpdir=C:\\Temp\\mc -Xmx4g')), '-Djava.io.tmpdir=C:\\Temp\\mc -Xmx4g');
});

test('the console says the option was taken out', () => {
  const T = { whyVmOptionRemoved: 'Java {have} ({java}) refused {options}: taken out', whyUnknown: 'unknown' };
  assert.equal(whyText(T, { kind: 'vmOption', java: '/j', have: 17, option: 'A', own: false, removed: ['A', 'B'] }), 'Java 17 (/j) refused A, B: taken out');
});

test('a real Java 17, when there is one: the Java 24 option out, and it starts with the rest', { skip: !fs.existsSync('/usr/lib/jvm/java-17-openjdk/bin/java') }, async () => {
  const j = '/usr/lib/jvm/java-17-openjdk/bin/java';
  const root = profile('real17drop', { OverrideJavaLocation: 'true', JavaPath: j, OverrideJavaArgs: 'true', JvmArgs: '-XX:+UseZGC -XX:+UnlockExperimentalVMOptions -XX:+UseCompactObjectHeaders' }, [['net.minecraft', '9.9']]);
  assert.deepEqual(await dropRefusedOptions(root, data), { removed: ['UseCompactObjectHeaders'], own: true });
  assert.equal((await IniFile.load(path.join(root, 'instance.cfg'))).get('JvmArgs'), '-XX:+UseZGC -XX:+UnlockExperimentalVMOptions');
  assert.equal(await javaProblem(root, data), null);
});

test('the Javas beside JAVA_HOME are found, without going through the folders of the person', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { findJavas } = require('../src/main/java');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'javahome-'));
  const bin = process.platform === 'win32' ? 'javaw.exe' : 'java';
  for (const d of ['jdk-21', 'jdk-17', 'Documents/old/jdk-8']) {
    fs.mkdirSync(path.join(home, d, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(home, d, 'bin', bin), '');
  }
  const before = process.env.JAVA_HOME;
  process.env.JAVA_HOME = path.join(home, 'jdk-21');
  try {
    const mine = (await findJavas(null)).filter((j) => j.path.startsWith(home)).map((j) => path.basename(j.home));
    assert.deepEqual(mine.sort(), ['jdk-17', 'jdk-21']);
  } finally {
    if (before === undefined) delete process.env.JAVA_HOME;
    else process.env.JAVA_HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// javaw.exe says "Could not create the Java Virtual Machine" in a window, and
// waits until it is closed
test('Windows: the profile\'s javaw.exe is not the one asked, but the java.exe beside it', async () => {
  const javaw = write(path.join(tmp, 'win', 'bin', 'javaw.exe'), '');
  write(path.join(tmp, 'win', 'release'), 'JAVA_VERSION="21.0.9"\n');
  const asked = [];
  const run = async (java) => (asked.push(path.basename(java)), "Unrecognized VM option 'Nope'\n");
  const root = profile('win', { OverrideJavaLocation: 'true', JavaPath: javaw, OverrideJavaArgs: 'true', JvmArgs: '-XX:+Nope' }, [['net.minecraft', '9.9']]);
  // (a Java without it, for what it is)
  assert.equal((await javaProblem(root, data, { run })).java, javaw);
  write(path.join(tmp, 'win', 'bin', 'java.exe'), '');
  assert.equal((await javaProblem(root, data, { run })).java, javaw);
  await cantRun(javaw, { exec: (java, argv, done) => (asked.push(path.basename(java)), done(null)) });
  assert.deepEqual(asked, ['javaw.exe', 'java.exe', 'java.exe']);
});

test('a Java that lost files is told from one that is only slow, or that is not let open', async () => {
  const says = (e, thrown) => cantRun(java17, { exec: (java, argv, done) => { if (thrown) throw e; done(e); } });
  assert.equal(await says(null), false);
  assert.equal(await says({ code: 127 }), true); // libjli.so is gone
  assert.equal(await says({ code: 0xc0000135 }), true); // a DLL is, on Windows
  assert.equal(await says({ code: null, signal: 'SIGBUS' }), true);
  assert.equal(await says({ code: 'EFTYPE' }, true), true);
  assert.equal(await says({ code: null, signal: 'SIGTERM', killed: true }), false);
  assert.equal(await says({ code: 'EACCES' }), false);
});

test("Havi Hub's own Java with files missing goes away, and the next start installs it", async () => {
  const { JavaInstaller } = require('../src/main/javainstall');
  const own = path.join(tmp, 'own-java');
  const java = write(path.join(own, 'temurin-91', 'bin', bin), '');
  write(path.join(own, 'temurin-91', 'release'), 'JAVA_VERSION="91.0.1"\n');
  const j = new JavaInstaller({ dir: own, tasks: null });
  const ensure = async () => j.ensureFor(await IniFile.load(path.join(tmp, 'own.cfg')), '1.16.5', { accepted: [91] });
  j.install = async () => 'downloaded';
  assert.equal((await ensure()).java, java);
  // one that runs, or that isn't Havi Hub's, stays
  assert.equal(await j.removeBroken(java, { broken: async () => false }), false);
  assert.equal(await j.removeBroken(java17, { broken: async () => true }), false);
  assert.ok(fs.existsSync(java) && fs.existsSync(java17));
  assert.equal(await j.removeBroken(java, { broken: async () => true }), true);
  assert.deepEqual(fs.readdirSync(own), []);
  assert.equal((await ensure()).java, 'downloaded');
});
