// What a mod uses from the computer (src/main/modperms.js): read from its
// code, verified mods, and what each profile gets
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yazl = require('yazl');

const modperms = require('../src/main/modperms');

// a jar in memory: [name, Buffer | string]
function jar(entries) {
  return new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    for (const [name, body] of entries) z.addBuffer(Buffer.isBuffer(body) ? body : Buffer.from(body), name, { forceDosTimestamp: true });
    z.end();
    const chunks = [];
    z.outputStream.on('data', (c) => chunks.push(c));
    z.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    z.outputStream.on('error', reject);
  });
}

// a .class file's bytes with these strings in its constant pool (enough for the scan)
const cls = (...strings) => Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61]), ...strings.map((s) => Buffer.from(`\u0001${s}`))]);

test('a mod that calls the microphone or the camera is seen, also in a jar it carries', async () => {
  const inner = await jar([['com/example/cam/Cam.class', cls('com/github/sarxos/webcam/Webcam', 'getDefault')]]);
  const buf = await jar([
    ['com/example/voice/Mic.class', cls('javax/sound/sampled/TargetDataLine', 'open')],
    ['META-INF/jars/cam-1.0.jar', inner],
    ['fabric.mod.json', '{"id":"example"}'],
  ]);
  const found = await modperms.scanBuffer(buf);
  assert.deepStrictEqual([...found.keys()].sort(), ['camera', 'mic']);
  assert.strictEqual(found.get('mic'), 'com/example/voice/Mic.class');
});

test("a library's own classes don't count, only a mod's class calling it", async () => {
  const onlyLib = await jar([
    ['oshi/hardware/platform/linux/LinuxHWDiskStore.class', cls('oshi/hardware/HWDiskStore', '/sys/block')],
    ['com/github/sarxos/webcam/Webcam.class', cls('com/github/sarxos/webcam/WebcamDriver')],
    ['org/lwjgl/openal/ALC11.class', cls('alcCaptureOpenDevice')],
  ]);
  assert.deepStrictEqual([...(await modperms.scanBuffer(onlyLib)).keys()], []);
  const mod = await jar([['oshi/x/Y.class', cls('nothing')], ['com/example/Disks.class', cls('oshi/hardware/HWDiskStore')]]);
  assert.deepStrictEqual([...(await modperms.scanBuffer(mod)).keys()], ['disks']);
});

test('inspectJar: hashes of the exact file and what it uses; not a zip is nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-modperms-'));
  try {
    const file = path.join(dir, 'm.jar');
    fs.writeFileSync(file, await jar([['a/B.class', cls('java/awt/Robot')]]));
    const r = await modperms.inspectJar(file, { curseFingerprintBuffer: (b) => b.length });
    assert.match(r.sha1, /^[0-9a-f]{40}$/);
    assert.strictEqual(r.fingerprint, fs.statSync(file).size);
    assert.deepStrictEqual(r.uses, ['screen']);
    const bad = path.join(dir, 'bad.jar');
    fs.writeFileSync(bad, 'not a zip');
    assert.deepStrictEqual((await modperms.inspectJar(bad)).uses, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verified: only by the project on Modrinth or CurseForge, not by a name', () => {
  assert.strictEqual(modperms.verifiedProject('modrinth', { slug: 'simple-voice-chat' }).name, 'Simple Voice Chat');
  assert.strictEqual(modperms.verifiedProject('modrinth', { id: '9eGKb6K1' }).name, 'Simple Voice Chat');
  assert.strictEqual(modperms.verifiedProject('curseforge', { id: 416089 }).name, 'Simple Voice Chat');
  assert.strictEqual(modperms.verifiedProject('modrinth', { slug: 'Plasmo-Voice' }).name, 'Plasmo Voice');
  assert.strictEqual(modperms.verifiedProject('modrinth', { slug: 'simple-voice-chat-fake' }), null);
  assert.strictEqual(modperms.verifiedProject('modrinth', {}), null);
  assert.strictEqual(modperms.verifiedProject('other', { slug: 'simple-voice-chat' }), null);
  for (const v of modperms.VERIFIED) for (const p of v.perms) assert.ok(modperms.PERM_IDS.includes(p));
});

test('what a profile gets: what was allowed and what its verified mods need, on that system', () => {
  const svc = { name: 'SVC', fileName: 'svc.jar', uses: ['mic'], verified: { perms: ['mic'] } };
  const cam = { name: 'Cam', fileName: 'cam.jar', uses: ['camera'], verified: null };
  assert.deepStrictEqual(modperms.grantsFor({ mods: [svc, cam], platform: 'linux' }), ['mic']);
  assert.deepStrictEqual(modperms.grantsFor({ mods: [{ ...svc, enabled: false }], platform: 'linux' }), []);
  assert.deepStrictEqual(modperms.grantsFor({ allow: { disks: true, camera: true }, platform: 'linux' }), ['camera', 'disks']);
  // Windows' sandbox controls only the microphone and the camera
  assert.deepStrictEqual(modperms.grantsFor({ allow: { disks: true, camera: true }, platform: 'win32' }), ['camera']);
  assert.deepStrictEqual(modperms.permsFor('win32'), ['mic', 'camera']);
  assert.deepStrictEqual(modperms.permsFor('darwin'), []);
});

test('missing: unverified mods using something not given, until the person answers', () => {
  const svc = { name: 'SVC', fileName: 'svc.jar', uses: ['mic'], verified: { perms: ['mic'] } };
  const cam = { name: 'Cam', fileName: 'cam.jar', uses: ['camera'], verified: null };
  const vm = { name: 'VM', fileName: 'vm.jar', uses: ['mic'], verified: null };
  // the microphone is given by the verified mod: the other one using it works too
  assert.deepStrictEqual(modperms.missing({ mods: [svc, cam, vm], platform: 'linux' }), [{ perm: 'camera', mods: [{ name: 'Cam', fileName: 'cam.jar' }] }]);
  assert.deepStrictEqual(modperms.missing({ mods: [cam, vm], platform: 'linux' }).map((x) => x.perm), ['mic', 'camera']);
  assert.deepStrictEqual(modperms.missing({ mods: [cam], allow: { camera: true }, platform: 'linux' }), []);
  assert.deepStrictEqual(modperms.missing({ mods: [cam], ack: { camera: ['cam.jar'] }, platform: 'linux' }), []);
  assert.deepStrictEqual(modperms.missing({ mods: [{ ...cam, enabled: false }], platform: 'linux' }), []);
  assert.deepStrictEqual(modperms.missing({ mods: [cam, vm], only: ['vm.jar'], platform: 'linux' }).map((x) => x.perm), ['mic']);
  // where the sandbox can't keep it away there's nothing to say
  assert.deepStrictEqual(modperms.missing({ mods: [{ ...cam, uses: ['usb'] }], platform: 'win32' }), []);
});

test('settings: only true for known permissions is kept', () => {
  assert.deepStrictEqual(modperms.cleanAllow({ a: { mic: true, camera: 'yes', bogus: true }, b: { mic: false }, '': { mic: true }, c: null }), { a: { mic: true } });
  assert.deepStrictEqual(modperms.allowOf({ allow: { a: { usb: true } } }, 'a'), { mic: false, camera: false, usb: true, disks: false, screen: false, identity: false });
  assert.strictEqual(modperms.allowOf({}, 'x').mic, false);
});
