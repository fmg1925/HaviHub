// The engine's Java check, made by Havi Hub too: which Java versions a profile
// accepts, and why a start failed when the engine says so only in its own
// (closed) console window.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { acceptedJavaMajors, skipsJavaCheck, javaProblem } = require('../src/main/prism/javacheck');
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
