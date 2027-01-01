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
    if (process.platform !== 'win32') {
      // (nor what a mod's link leads to)
      const out = path.join(dir, '..', `${path.basename(dir)}-out.txt`);
      await fsp.writeFile(out, 'java.lang.OutOfMemoryError');
      await fsp.symlink(out, path.join(dir, 'logs', 'link.log'));
      assert.equal(await readCrash(dir, 'logs/link.log'), '');
      await fsp.rm(out);
    }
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

// ------------------------------------------------------------ whole files, as they come
const report = (description, body, more = '') => `---- Minecraft Crash Report ----
// Oops.

Time: 2026-12-30 20:00:00
Description: ${description}

${body}


A detailed walkthrough of the error, its code path and all known details is as follows:
---------------------------------------------------------------------------------------

-- Head --
Thread: Render thread
Stacktrace:
	at net.minecraft.class_310.method_1523(class_310.java:1285)
${more}
-- System Details --
Details:
	Minecraft Version: 1.21.1
	Memory: 1000 bytes (1 MiB) / 2000 bytes (2 MiB) up to 3000 bytes (3 MiB)
	JVM Flags: 2 total; -Xmx4096m -XX:+HeapDumpOnOutOfMemoryError
	Fabric Mods: 
		create: Create 0.5
		sodium: Sodium 0.6.0
`;
const pack = [
  { name: 'Create', modId: 'create', fileName: 'create.jar', enabled: true, packages: ['com.simibubi.create', 'com.simibubi.create.content', 'com.jozufozu.flywheel'] },
  { name: 'Create Addon', modId: 'createaddon', fileName: 'createaddon.jar', enabled: true, packages: ['com.mrh0.createaddon', 'com.mrh0.createaddon.blocks'] },
  { name: 'Sodium', modId: 'sodium', fileName: 'sodium.jar', enabled: true, packages: ['net.caffeinemc.mods.sodium.client'] },
  { name: 'Fabric API', modId: 'fabric-api', provides: ['fabric'], fileName: 'fabric-api.jar', enabled: true, packages: ['net.fabricmc.fabric.impl.client'] },
  { name: 'Waystones', modId: 'waystones', fileName: 'waystones.jar', enabled: true, packages: ['net.blay09.mods.waystones'] },
];
const at = (text, opts = {}) => diagnose(text, { mods: pack, memoryMb: 8192, totalMemoryMb: 16384, loader: 'fabric', ...opts });
const hsErr = (frame, { native = '', java = '', libs = '' } = {}) => `#
# A fatal error has been detected by the Java Runtime Environment:
#
#  EXCEPTION_ACCESS_VIOLATION (0xc0000005) at pc=0x00007ffb, pid=1, tid=2
#
# JRE version: OpenJDK Runtime Environment (21.0.5+11) (build 21.0.5+11-LTS)
# Problematic frame:
# ${frame}
#
---------------  T H R E A D  ---------------

Native frames: (J=compiled Java code, j=interpreted, Vv=VM code, C=native code)
${native}

Java frames: (J=compiled Java code, j=interpreted, Vv=VM code)
${java}

---------------  P R O C E S S  ---------------

Dynamic libraries:
0x00007ffb0 - 0x00007ffb1 	C:\\Windows\\System32\\DriverStore\\nvoglv64.dll
0x00007ffb2 - 0x00007ffb3 	C:\\Windows\\System32\\atio6axx.dll
${libs}
`;

test("doctor: the driver is blamed for what it did, not for being there", () => {
  assert.equal(at(hsErr('C  [nvoglv64.dll+0xabc]')).kind, 'driver');
  // (every computer has one in the list of libraries)
  const jvm = at(hsErr('V  [jvm.dll+0x123456]'));
  assert.equal(jvm.kind, 'javaCrash');
  assert.deepEqual(jvm.actions, [{ kind: 'java' }]);
  assert.equal(at(hsErr('C  [OpenAL.dll+0x1]')).kind, 'sound');
  assert.equal(at(hsErr('C  [something.dll+0x1]')), null);
});

test('doctor: a program that puts itself in the game, and native code of a mod', () => {
  const o = at(hsErr('C  [RTSSHooks64.dll+0x1]'));
  assert.deepEqual([o.kind, o.vars.app], ['overlay', 'RivaTuner / MSI Afterburner']);
  const m = at(hsErr('C  [sqlite.dll+0x1]', { java: 'j  com.mrh0.createaddon.blocks.Native.read(J)I+0\nj  net.minecraft.class_310.method_1(Z)V+10' }));
  assert.deepEqual([m.kind, m.mods], ['suspect', ['Create Addon']]);
});

test('doctor: with no memory left in the computer, the game is given less, never more', () => {
  const none = at('#\n# There is insufficient memory for the Java Runtime Environment to continue.\n# Native memory allocation (malloc) failed to allocate 32744 bytes for ChunkPool::allocate\n');
  assert.equal(none.kind, 'lowMemory');
  assert.ok(none.actions[0].mb < 8192);
  const threads = at(report('Exception in server tick loop', 'java.lang.OutOfMemoryError: unable to create native thread: possibly out of memory or process/resource limits reached\n\tat java.base/java.lang.Thread.start0(Native Method)'));
  assert.equal(threads.kind, 'lowMemory');
  assert.deepEqual(at('# There is insufficient memory for the Java Runtime Environment to continue.\n', { memoryMb: 2048 }).actions, []);
  assert.equal(at(report('x', 'java.lang.OutOfMemoryError: Metaspace\n\tat a.B.c(B.java:1)')).kind, 'metaspace');
  assert.equal(diagnoseLog('# There is insufficient memory for the Java Runtime Environment to continue.')[0].detail, 'Tu PC no tiene tanta memoria libre como pide el perfil. Baja la memoria máxima o cierra otros programas.');
});

test('doctor: what only passes by is not the cause', () => {
  // an old warning, hours before; the flags of Java; the list of mods
  const log = `[10:00:00] [main/WARN]: Failed loading config file config/old.toml, corrected
[10:00:01] [main/WARN]: Mixin apply for mod sodium failed sodium.mixins.json:Optional: skipped
java.lang.OutOfMemoryError: handled
${'[10:30:00] [Render thread/INFO]: playing\n'.repeat(400)}[12:00:00] [Render thread/ERROR]: Reported exception thrown!
java.lang.IllegalStateException: boom
	at net.blay09.mods.waystones.Thing.run(Thing.java:1)
	at net.minecraft.class_310.method_1(class_310.java:1)
`;
  const d = at(log);
  assert.deepEqual([d.kind, d.mods], ['suspect', ['Waystones']]);
  assert.equal(at(report('Rendering overlay', 'java.lang.IllegalStateException: odd\n\tat net.minecraft.class_310.method_1(class_310.java:1)')), null);
  assert.equal(at('[12:00:00] [Render thread/INFO]: [CHAT] <x> java.lang.OutOfMemoryError: Minecraft has crashed'), null);
});

test('doctor: whose a line is, by the code of each mod', () => {
  // "createaddon" is not "create", and a library is not blamed for its user
  const d = at(report('Unexpected error', `java.lang.NullPointerException: x
	at net.fabricmc.fabric.impl.client.Events.lambda$run$0(Events.java:5)
	at com.mrh0.createaddon.blocks.Motor.tick(Motor.java:10)
	at net.minecraft.class_310.method_1(class_310.java:1)`));
  assert.deepEqual([d.kind, d.mods], ['suspect', ['Create Addon']]);
  // what a mod put inside the game's own code (Mixin)
  const m = at(report('Unexpected error', `java.lang.NullPointerException: x
	at net.minecraft.class_757.handler$zba000$sodium$onRender(class_757.java:2001)
	at net.minecraft.class_310.method_1(class_310.java:1)`));
  assert.deepEqual(m.mods, ['Sodium']);
  // Forge says the mod in each line
  const f = at(report('Unexpected error', `java.lang.NullPointerException: x
	at TRANSFORMER/waystones@21.1.4/net.other.Thing.run(Thing.java:1) ~[waystones.jar%23200!/:21.1.4] {re:classloading}
	at TRANSFORMER/minecraft@1.21.1/net.minecraft.client.Minecraft.run(Minecraft.java:1) ~[client.jar:?] {re:mixin}`), { loader: 'neoforge' });
  assert.deepEqual(f.mods, ['Waystones']);
});

test('doctor: the deepest cause counts more; two that count the same are both said', () => {
  const d = at(report('Unexpected error', `java.lang.RuntimeException: wrapped
	at com.simibubi.create.content.A.a(A.java:1)
Caused by: java.lang.ArithmeticException: / by zero
	at net.blay09.mods.waystones.B.b(B.java:1)
	at net.blay09.mods.waystones.B.c(B.java:2)
	... 12 more`));
  assert.deepEqual(d.mods, ['Waystones']);
  const two = at(report('Unexpected error', `java.lang.RuntimeException: x
	at net.blay09.mods.waystones.B.b(B.java:1)
	at com.mrh0.createaddon.blocks.C.c(C.java:1)`));
  assert.equal(two.kind, 'suspects');
  assert.deepEqual(two.mods, ['Waystones', 'Create Addon']);
  assert.deepEqual(two.actions.map((a) => a.kind), ['disable', 'disable']);
});

test('doctor: code that is not there: another version, a missing library, another game', () => {
  const old = at(report('Unexpected error', `java.lang.NoSuchMethodError: 'void com.simibubi.create.content.Kinetics.spin(int)'
	at com.mrh0.createaddon.blocks.Motor.tick(Motor.java:10)`));
  assert.equal(old.kind, 'wrongDep');
  assert.equal(fill(old.title, old.vars), 'Create Addon no es compatible con tu versión de Create');
  const lib = at(report('Initializing game', `java.lang.NoClassDefFoundError: software/bernie/geckolib/GeckoLib
	at net.blay09.mods.waystones.Main.init(Main.java:3)
Caused by: java.lang.ClassNotFoundException: software.bernie.geckolib.GeckoLib
	at net.fabricmc.loader.impl.launch.knot.KnotClassDelegate.loadClass(KnotClassDelegate.java:226)`));
  assert.equal(lib.kind, 'missing');
  assert.deepEqual(lib.actions, [{ kind: 'install', query: 'GeckoLib', name: 'GeckoLib' }]);
  const game = at(report('Initializing game', `java.lang.NoSuchFieldError: Class net.minecraft.class_1802 does not have member field 'net.minecraft.class_1792 field_1'
	at net.blay09.mods.waystones.Main.init(Main.java:3)`));
  assert.equal(game.kind, 'wrongGame');
  const loader = at(report('Initializing game', `java.lang.NoClassDefFoundError: net/minecraftforge/common/MinecraftForge
	at net.blay09.mods.waystones.Main.init(Main.java:3)`));
  assert.deepEqual([loader.kind, loader.vars.other], ['wrongLoader', 'Forge / NeoForge']);
});

test("doctor: a mixin into another mod's code names both", () => {
  const d = at(report('Unexpected error', `java.lang.RuntimeException: Mixin transformation of com.simibubi.create.content.Belt failed
	at net.fabricmc.loader.impl.launch.knot.KnotClassDelegate.x(KnotClassDelegate.java:427)
Caused by: org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: An unexpected critical error was encountered
	at org.spongepowered.asm.mixin.transformer.MixinProcessor.applyMixins(MixinProcessor.java:392)
Caused by: org.spongepowered.asm.mixin.injection.throwables.InjectionError: Critical injection failure: Callback method x in createaddon.mixins.json:BeltMixin failed injection check, (0/1) succeeded.
	at org.spongepowered.asm.mixin.injection.struct.InjectionInfo.postInject(InjectionInfo.java:468)`));
  assert.equal(d.kind, 'mixin');
  assert.deepEqual(d.mods, ['Create Addon', 'Create']);
});

test('doctor: in the world, what it was and where', () => {
  const d = at(report('Ticking block entity', `java.lang.NullPointerException: x
	at net.minecraft.class_2586.method_1(class_2586.java:1)`, `
-- Block entity being ticked --
Details:
	Name: waystones:waystone // net.blay09.mods.waystones.Tile
	Block location: World: (120,64,-300), Section: (at 8,0,4 in 7,4,-19; chunk contains blocks 112,-64,-304 to 127,319,-289)
`));
  assert.equal(d.kind, 'world');
  assert.equal(fill(d.detail, d.vars), 'Lo causa una criatura o un bloque de Waystones, en las coordenadas 120 64 -300.');
});

test('doctor: the rest of what closes a game by itself', () => {
  assert.equal(at(report('Manually triggered debug crash', 'java.lang.Throwable: Manually triggered debug crash\n\tat net.minecraft.class_309.method_1(class_309.java:1)')).kind, 'manual');
  assert.equal(at(report('Unexpected error', 'java.io.IOException: No space left on device\n\tat java.base/sun.nio.ch.FileDispatcherImpl.write0(Native Method)')).kind, 'disk');
  assert.equal(at(report('Unexpected error', 'net.minecraft.class_5125$class_5126: /x/session.lock: already locked (possibly by other Minecraft instance?)\n\tat a.B.c(B.java:1)')).kind, 'worldOpen');
  assert.equal(at('[12:00:00] [Render thread/ERROR]: ########## GL ERROR\n[12:00:01] [main/FATAL]: GLFW error 65543: WGL: OpenGL profile requested but WGL_ARB_create_context_profile is unavailable').kind, 'oldGpu');
  assert.equal(at(report('Rendering game', 'org.lwjgl.opengl.OpenGLException: Out of memory (1285)\n\tat org.lwjgl.opengl.Util.checkGLError(Util.java:59)')).kind, 'videoMemory');
});

test('doctor: a file made to take long, or to say something odd, does neither', () => {
  const t0 = Date.now();
  for (const text of [`${'at a.'.repeat(100000)}`, `java.lang.Error: ${'a.'.repeat(200000)}`, `---- Minecraft Crash Report ----\nDescription: x\n${'Caused by: a.b.CError: x\n'.repeat(20000)}`, `-- Feature --\n${'Name: '.repeat(80000)}`, `\tat ${'handler$'.repeat(60000)}`, `# A fatal error has been detected by the Java Runtime Environment:\n# Problematic frame:\n# C  [${'x'.repeat(400000)}`]) at(text);
  assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
});
