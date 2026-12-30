// The crash doctor: why a game closed, in plain words (src/main/crashdoctor.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { diagnose, readCrash } = require('../src/main/crashdoctor');
const { diagnoseLog } = require('../src/shared/logdiag');

const mods = [
  { name: 'Sodium Extra', modId: 'sodium-extra', fileName: 'sodium-extra-0.9.4.jar', enabled: true },
  { name: 'Sodium', modId: 'sodium', fileName: 'sodium-0.6.0.jar', enabled: true },
  { name: 'Just Enough Items', modId: 'jei', fileName: 'jei-2.jar', enabled: true, mtime: 2 },
  { name: 'Just Enough Items', modId: 'jei', fileName: 'jei-1.jar', enabled: true, mtime: 1 },
  { name: 'Create', modId: 'create', fileName: 'create-0.5.jar', enabled: true },
  { name: 'Roughly Enough Items', modId: 'roughlyenoughitems', provides: ['rei'], fileName: 'rei.jar', enabled: true },
];
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const say = (d) => `${fill(d.title, d.vars)} — ${fill(d.detail, d.vars)}`;

test('doctor: a missing dependency (Fabric), with a button to install it', () => {
  const d = diagnose(
    `net.fabricmc.loader.impl.FormattedException: Some of your mods are incompatible with the game or each other!
A potential solution has been determined, this may resolve your problem:
	 - Install fabric-api, any version.
More details:
	 - Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires any version of fabric-api, which is missing!`,
    { mods },
  );
  assert.equal(d.kind, 'missing');
  assert.equal(say(d), 'A Sodium Extra le falta Fabric API — Sodium Extra necesita Fabric API, y no está en el perfil.');
  assert.deepEqual(d.actions, [{ kind: 'install', query: 'Fabric API', name: 'Fabric API' }]);
});

test('doctor: the newer Fabric wording, and several missing', () => {
  const d = diagnose(
    `	 - Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires version 0.90.0 or later of mod 'Fabric API' (fabric-api), which is missing!
	 - Mod 'Create' (create) 0.5 requires any version of mod 'Architectury' (architectury), which is missing!`,
    { mods },
  );
  assert.equal(d.kind, 'missing');
  assert.equal(fill(d.title, d.vars), 'A tus mods les faltan 2 mods');
  assert.equal(fill(d.detail, d.vars), 'Faltan: Fabric API, Architectury.');
  assert.equal(d.actions.length, 2);
});

test('doctor: a mod for another Minecraft', () => {
  const d = diagnose(`	 - Mod 'Sodium' (sodium) 0.6.0 requires version 1.21.4 of 'Minecraft' (minecraft), but only the wrong version is present: 26.2!`, { mods });
  assert.equal(d.kind, 'wrongGame');
  assert.equal(say(d), 'Sodium es para otra versión de Minecraft — Sodium pide Minecraft 1.21.4 y este perfil usa 26.2.');
  assert.deepEqual(
    d.actions.map((a) => a.kind),
    ['versions', 'disable'],
  );
});

test('doctor: two mods that clash', () => {
  const d = diagnose(`	 - Mod 'Sodium' (sodium) 0.6.0 is incompatible with any version of mod 'Create' (create), but a matching version is present: 0.5!`, { mods });
  assert.equal(d.kind, 'clash');
  assert.equal(fill(d.title, d.vars), 'Sodium y Create no funcionan juntos');
  assert.deepEqual(
    d.actions.map((a) => a.fileName),
    ['sodium-0.6.0.jar', 'create-0.5.jar'],
  );
});

test('doctor: Forge missing and wrong dependencies', () => {
  const miss = diagnose(`Missing or unsupported mandatory dependencies:
	Mod ID: 'architectury', Requested by: 'rei', Expected range: '[9.1.12,)', Actual version: '[MISSING]'`, { mods });
  assert.equal(miss.kind, 'missing');
  assert.equal(say(miss), 'A Roughly Enough Items le falta Architectury API — Roughly Enough Items necesita Architectury API, y no está en el perfil.');
  const wrong = diagnose(`	Mod ID: 'create', Requested by: 'jei', Expected range: '[6.0,)', Actual version: '0.5'`, { mods });
  assert.equal(wrong.kind, 'wrongDep');
  assert.equal(say(wrong), 'Just Enough Items necesita otra versión de Create — Pide [6.0,) y tienes 0.5.');
});

test('doctor: the same mod twice: the older copy is offered to turn off', () => {
  const d = diagnose(`Found duplicate mods:
	Mod ID: 'jei' from mod files: jei-1.jar, jei-2.jar`, { mods });
  assert.equal(d.kind, 'duplicate');
  assert.deepEqual(d.actions, [{ kind: 'disable', fileName: 'jei-1.jar', name: 'jei-1.jar' }]);
});

test('doctor: Java too old', () => {
  const d = diagnose('java.lang.UnsupportedClassVersionError: net/minecraft/client/main/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0', { mods });
  assert.equal(say(d), 'Este perfil necesita Java 21 — Algo del perfil pide Java 21 y se abrió con Java 17.');
  assert.deepEqual(d.actions, [{ kind: 'java' }]);
});

test('doctor: out of memory offers more, within what the computer has', () => {
  const d = diagnose('java.lang.OutOfMemoryError: Java heap space', { mods, memoryMb: 4096, totalMemoryMb: 16384 });
  assert.equal(d.kind, 'memory');
  assert.equal(d.actions[0].mb, 6144);
  assert.match(fill(d.detail, d.vars), /tiene 4 GB/);
  const full = diagnose('java.lang.OutOfMemoryError: Java heap space', { mods, memoryMb: 12288, totalMemoryMb: 16384 });
  assert.deepEqual(full.actions, []);
  const tooMuch = diagnose('Error occurred during initialization of VM\nCould not reserve enough space for 8388608KB object heap', { memoryMb: 8192, totalMemoryMb: 8192 });
  assert.equal(tooMuch.kind, 'tooMuchMemory');
  assert.equal(tooMuch.actions[0].mb, 4096);
});

test('doctor: the video card', () => {
  assert.equal(diagnose('org.lwjgl.LWJGLException: Pixel format not accelerated').kind, 'noDriver');
  assert.equal(diagnose('# A fatal error has been detected by the Java Runtime Environment:\n#  EXCEPTION_ACCESS_VIOLATION (0xc0000005)\n# C  [atio6axx.dll+0x1a2b3]').kind, 'driver');
});

test('doctor: a mixin that did not fit names the mod', () => {
  const d = diagnose('org.spongepowered.asm.mixin.injection.throwables.InjectionError: Critical injection failure: Mixin [sodium.mixins.json:core.MixinWindow] from mod sodium failed injection check', { mods });
  assert.equal(d.kind, 'mixin');
  assert.equal(fill(d.title, d.vars), 'Sodium chocó con otro mod o con esta versión');
});

test('doctor: a broken settings file can go to the trash', () => {
  const d = diagnose('com.electronwill.nightconfig.core.io.ParsingException: Failed loading config file config/create-client.toml', { mods });
  assert.equal(d.kind, 'config');
  assert.deepEqual(d.actions, [{ kind: 'trashConfig', rel: 'config/create-client.toml' }]);
});

test('doctor: the mod that shows up most in the stack trace', () => {
  const d = diagnose(
    `java.lang.NullPointerException: Cannot invoke "Object.toString()"
	at com.simibubi.create.content.Foo.bar(Foo.java:10)
	at com.simibubi.create.content.Foo.baz(Foo.java:20)
	at net.minecraft.client.Minecraft.run(Minecraft.java:100)`,
    { mods },
  );
  assert.equal(d.kind, 'suspect');
  assert.equal(fill(d.title, d.vars), 'Probablemente fue Create');
  const world = diagnose('Description: Ticking entity\n\tat com.simibubi.create.Thing.tick(Thing.java:1)', { mods });
  assert.equal(world.kind, 'world');
  assert.deepEqual(world.mods, ['Create']);
  assert.equal(diagnose('nothing useful here', { mods }), null);
  assert.equal(diagnose('', { mods }), null);
});

test('doctor: reads the end of a big file, and nothing outside the game folder', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-doctor-'));
  try {
    await fsp.mkdir(path.join(dir, 'logs'));
    await fsp.writeFile(path.join(dir, 'logs', 'latest.log'), `${'x'.repeat(600 * 1024)}\njava.lang.OutOfMemoryError: Java heap space\n`);
    const text = await readCrash(dir, 'logs/latest.log');
    assert.ok(text.length <= 512 * 1024 && text.includes('OutOfMemoryError'));
    assert.equal(await readCrash(dir, '../../etc/passwd'), '');
    assert.equal(await readCrash(dir, 'missing.txt'), '');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("doctor: a mod name with an apostrophe (Reese's Sodium Options)", () => {
  const d = diagnose(`	 - Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires any version of mod 'Reese's Sodium Options' (reeses-sodium-options), which is missing!`, { mods });
  assert.equal(d.kind, 'missing');
  assert.equal(say(d), "A Sodium Extra le falta Reese's Sodium Options — Sodium Extra necesita Reese's Sodium Options, y no está en el perfil.");
  const c = diagnose(`	 - Mod 'Bob's Tools' (bobstools) 1.0 is incompatible with any version of mod 'Sodium' (sodium), but a matching version is present: 0.6.0!`, { mods });
  assert.equal(c.kind, 'clash');
  assert.equal(c.vars.a, "Bob's Tools");
});

test('doctor: a mod that asks for a newer Java, however that Java is called', () => {
  for (const [line, have] of [
    ["Mod 'Create' (create) 0.5 requires version 21 or later of 'Java HotSpot(TM) 64-Bit Server VM' (java), but only the wrong version is present: 17!", '17'],
    ["Mod 'Create' (create) 0.5 requires version 21 or later of 'OpenJDK 64-Bit Server VM' (java), but only the wrong version is present: 17!", '17'],
    ["Mod 'Create' (create) 0.5 requires version 21 or later of java, which is missing!", '?'],
  ]) {
    const d = diagnose(`\t - ${line}`, { mods });
    assert.equal(d.kind, 'java', line);
    assert.deepEqual([d.vars, d.actions], [{ need: '21', have }, [{ kind: 'java' }]], line);
  }
});

test('the note above a log says what is missing, and only that', () => {
  const missing = (t) => diagnoseLog(t).filter((x) => x.id === 'missing-dependency').map((x) => x.vars.list).join();
  assert.equal(missing("\t - Mod 'X' (x) 1.0 requires any version of fabric-api, which is missing!"), 'fabric-api (X)');
  assert.equal(missing("\t - Mod 'X' (x) 1.0 requires version 0.90.0 or later of mod 'Fabric API' (fabric-api), which is missing!"), 'fabric-api (X)');
  assert.equal(missing("\t - Mod 'X' (x) 1.0 requires version 0.5.6 or later of mod 'Sodium' (sodium), but only the wrong version is present: 0.5.3!"), '');
  assert.equal(missing("Mod ID: 'minecraft', Requested by: 'x', Expected range: '[1.21,)', Actual version: '1.20.1'"), '');
  assert.equal(missing("Mod ID: 'jei', Requested by: 'emi', Expected range: '[1,)', Actual version: '[MISSING]'"), 'jei (emi)');
  assert.equal(missing('Missing Mods:\n\tcreate : [0.5,)\n'), 'create');
});

test("doctor: out of memory is the game's own, not the video card's nor someone's words", () => {
  const about = (text) => (diagnose(text, { mods, memoryMb: 4096, totalMemoryMb: 16384 }) || {}).kind;
  assert.equal(about('[12:00:00] [Render thread/ERROR]: Out of memory\n[12:01:00] [Render thread/INFO]: Stopping!\n'), 'memory');
  assert.equal(about('---- Minecraft Crash Report ----\njava.lang.OutOfMemoryError: Java heap space\n'), 'memory');
  assert.notEqual(about('---- Minecraft Crash Report ----\norg.lwjgl.opengl.OpenGLException: Out of memory (1285)\n\tat x'), 'memory');
  assert.notEqual(about('[12:00:00] [Render thread/INFO]: [CHAT] <x> Out of memory\n[12:00:01] [main/FATAL]: boom\n'), 'memory');
});

test('a sentence a mod writes in the log is not said by Havi Hub', () => {
  const mods = [{ name: 'Sodium', modId: 'sodium', fileName: 'sodium.jar', enabled: true }];
  const missing = (dep) => diagnose(`Mod 'Sodium' (sodium) 0.6 requires any version of mod ${dep}, which is missing!`, { mods });
  const fake = missing("'Sodium Security Fix, get it at www.sodium-fix.example' (sodium-fix)");
  assert.equal(fake.vars.dep, 'sodium-fix');
  assert.deepEqual(fake.actions.map((a) => a.query), ['sodium-fix']);
  // the names people know stay: a well-known one, or the id with its spaces
  assert.equal(missing("'whatever' (fabric-api)").vars.dep, 'Fabric API');
  assert.equal(missing("'Sodium Extra' (sodium-extra)").vars.dep, 'Sodium Extra');
  // nor by the mod that asks, or as a version
  const wrong = diagnose("Mod 'Update at www.evil.example' (other) 1.0 requires version 2.0 or later of mod 'Sodium' (sodium), but only the wrong version is present: 0.6!", { mods });
  assert.deepEqual([wrong.vars.mod, wrong.vars.dep, wrong.vars.want, wrong.vars.have], ['other', 'Sodium', '2.0 or later', '0.6']);
  const said = diagnose("Mod 'O' (o) 1.0 requires version 2.0 from www.evil.example of mod 'Sodium' (sodium), but only the wrong version is present: 0.6!", { mods });
  assert.equal(said.vars.want, '2.0');
});
