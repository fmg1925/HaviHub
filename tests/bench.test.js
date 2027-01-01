// Benchmarks (src/main/bench.js): the run's files, the statistics and the
// comparison. scripts/bench-test.mjs measures the real game.
const test = require('node:test');
const assert = require('node:assert/strict');
const bench = require('../src/main/bench');

test('run ids are safe file names, and only those are accepted', () => {
  const id = bench.newRunId(new Date('2026-12-13T21:30:05Z'));
  assert.match(id, /^20261213-213005-[0-9a-f]{6}$/);
  assert.equal(bench.validRun(id), true);
  for (const bad of ['../x', '20261213-213005-abcdeg', '', null, '20261213-213005-abcdef/..']) assert.equal(bench.validRun(bad), false);
});

test("a run's options: the standard test is always the same; the free one keeps the person's choices", () => {
  assert.deepEqual(bench.runOptions({ scenario: 'standard', mode: 'manual', warmup: 30, length: 5, repeat: 3, label: 'GraalVM' }), { scenario: 'standard', mode: 'auto', warmup: 10, length: 60, label: 'GraalVM', repeat: 3 });
  assert.deepEqual(bench.runOptions({}), { scenario: 'standard', mode: 'auto', warmup: 10, length: 60, label: '', repeat: 1 });
  assert.deepEqual(bench.runOptions({ scenario: 'free', mode: 'manual', warmup: 30, length: 120, repeat: 3 }), { scenario: 'free', mode: 'manual', warmup: 30, length: 120, label: '', repeat: 1 });
  // only the lengths offered
  assert.deepEqual(bench.runOptions({ scenario: 'free', warmup: 7, length: 9999 }), { scenario: 'free', mode: 'auto', warmup: 10, length: 60, label: '', repeat: 1 });
  // a plain object, never a promise (the bug where a second function of the
  // same name took its place: no world, no settings, "undefined s")
  const o = bench.runOptions({ scenario: 'free', length: 30 });
  assert.equal(typeof o.then, 'undefined');
  assert.equal(bench.controlText(o), 'auto 10 30\n');
});

// Two functions of the same name in one file: the last one silently takes
// the place of the first everywhere (how the benchmark lost its options)
test('no file declares the same function twice', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(c?js|mjs|jsx)$/.test(e.name)) files.push(p);
    }
  };
  walk(path.join(__dirname, '..', 'src'));
  const twice = [];
  for (const f of files) {
    const seen = new Set();
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) {
      if (seen.has(m[1])) twice.push(`${path.relative(path.join(__dirname, '..'), f)}: ${m[1]}`);
      seen.add(m[1]);
    }
  }
  assert.deepEqual(twice, []);
});

test('the control file: mode, warm-up and length, within limits', () => {
  assert.equal(bench.controlText({ mode: 'auto', warmup: 10, length: 60 }), 'auto 10 60\n');
  assert.equal(bench.controlText({ mode: 'manual', warmup: 0, length: 30, start: true }), 'manual 0 30 start\n');
  assert.equal(bench.controlText({ mode: 'x; rm', warmup: -5, length: 1e9, stop: true }), 'auto 0 3600 stop\n');
  assert.equal(bench.controlText({ warmup: 'a', length: 'b' }), 'auto 0 60\n');
});

test('the agent goes after what the person already had in JDK_JAVA_OPTIONS; a path with spaces is quoted', () => {
  assert.equal(bench.toolOptions('/data/libraries/havihub/a.jar', 'R1'), '-javaagent:/data/libraries/havihub/a.jar=R1');
  assert.equal(bench.toolOptions('/data/libraries/havihub/a.jar', 'R1', ' -Xss2m '), '-Xss2m -javaagent:/data/libraries/havihub/a.jar=R1');
  assert.equal(bench.toolOptions('C:\\Users\\Ana María\\a.jar', 'R1'), '"-javaagent:C:\\Users\\Ana María\\a.jar=R1"');
});

test("the agent's lines: header, samples and end; a line cut short is skipped", () => {
  const text = ['{"type":"header","java.vm.name":"OpenJDK 64-Bit Server VM"}', '{"type":"s","t":1,"fps":100,"mspt":10}', '{"type":"s","t":2,"fps":90,"ms', '{"type":"s","t":3,"fps":80,"mspt":-1}', '{"type":"end","reason":"complete","seconds":2}', ''].join('\n');
  const p = bench.parseSamples(text);
  assert.equal(p.header['java.vm.name'], 'OpenJDK 64-Bit Server VM');
  assert.equal(p.samples.length, 2);
  assert.equal(p.end.reason, 'complete');
  assert.deepEqual(bench.parseSamples(''), { header: null, samples: [], end: null });
  // (a mod can write there too)
  assert.deepEqual(bench.parseSamples('null\n5\n{"type":"s","fps":60}').samples.length, 1);
});

test('statistics: FPS average, median, lows; tick time and TPS only from the seconds that had a world', () => {
  const samples = [];
  for (let i = 1; i <= 100; i++) samples.push({ fps: i, mspt: i <= 50 ? 25 : 100, heap: 1000 + i, gc: 1, gcMs: 10, cpu: 50, sysCpu: 20, threads: 40 + (i % 3) });
  samples.push({ fps: 50, mspt: -1, heap: 900 });
  const s = bench.stats(samples);
  assert.equal(s.seconds, 101);
  assert.equal(s.fps.min, 1);
  assert.equal(s.fps.max, 100);
  // nearest rank of 101 seconds: the 2nd and the 6th slowest
  assert.equal(s.fps.low1, 2);
  assert.equal(s.fps.low5, 6);
  assert.equal(s.fps.median, 50);
  assert.equal(s.fps.avg, 50.5);
  // 50 ticks of 25 ms (capped at 20 TPS) and 50 of 100 ms (10 TPS)
  assert.equal(s.mspt.avg, 62.5);
  assert.equal(s.mspt.max, 100);
  assert.equal(s.tps.avg, 15);
  assert.equal(s.tps.min, 10);
  assert.equal(s.heap.max, 1100);
  assert.equal(s.gc.count, 100);
  assert.equal(s.gc.ms, 1000);
  assert.equal(s.threads, 42);
  assert.equal(s.cpu.avg, 50);
});

test('statistics of a run without a world or without samples', () => {
  const s = bench.stats([{ fps: 60, mspt: -1 }, { fps: 62 }]);
  assert.equal(s.fps.avg, 61);
  assert.equal(s.mspt, null);
  assert.equal(s.tps, null);
  const none = bench.stats([]);
  assert.equal(none.seconds, 0);
  assert.equal(none.fps, null);
});

test('only the options.txt settings that change performance', () => {
  const lines = new Map([
    ['renderDistance', '12'],
    ['enableVsync', 'false'],
    ['lastServer', 'mc.example.com'],
    ['key_key.jump', 'key.keyboard.space'],
  ]);
  assert.deepEqual(bench.pickOptions(lines), { renderDistance: '12', enableVsync: 'false' });
});

test('the Java of a run, by name', () => {
  assert.equal(bench.javaLabel({ 'java.vm.name': 'OpenJDK 64-Bit Server VM', 'java.runtime.version': '21.0.9+10', 'java.vm.vendor': 'Arch Linux' }), 'OpenJDK 21.0.9+10');
  assert.equal(bench.javaLabel({ 'java.vm.name': 'Java HotSpot(TM) 64-Bit Server VM', 'java.runtime.name': 'Java(TM) SE Runtime Environment', 'java.runtime.version': '25+37-jvmci-b01', 'java.vm.vendor': 'GraalVM Community' }), 'GraalVM CE 25+37-jvmci-b01');
  assert.equal(bench.javaLabel({ 'java.vm.name': 'OpenJDK 64-Bit Server VM', 'java.runtime.version': '21.0.5+11-LTS', 'java.vm.vendor': 'Eclipse Adoptium' }), 'Temurin 21.0.5+11-LTS');
  // Oracle GraalVM calls itself HotSpot from Oracle: its name is in java.vendor.version
  assert.equal(bench.javaLabel({ 'java.vm.name': 'Java HotSpot(TM) 64-Bit Server VM', 'java.runtime.name': 'Java(TM) SE Runtime Environment', 'java.runtime.version': '25.0.5.1+4-LTS-jvmci-25.6-b29', 'java.vm.vendor': 'Oracle Corporation', 'java.vendor.version': 'Oracle GraalVM 25.6.5.1+4.1' }), 'GraalVM 25.0.5.1+4-LTS-jvmci-25.6-b29');
  assert.equal(bench.javaLabel({ 'java.vm.name': 'Java HotSpot(TM) 64-Bit Server VM', 'java.runtime.name': 'Java(TM) SE Runtime Environment', 'java.runtime.version': '21.0.5+9-LTS', 'java.vm.vendor': 'Oracle Corporation' }), 'Oracle 21.0.5+9-LTS');
  assert.equal(bench.javaLabel({ 'java.vm.name': 'OpenJDK 64-Bit Server VM', 'java.runtime.version': '21.0.5+11-LTS', 'java.vm.vendor': 'Azul Systems, Inc.', 'java.vendor.version': 'Zulu21.38+21-CA' }), 'Zulu 21.0.5+11-LTS');
  assert.equal(bench.javaLabel(null), '');
});

test('mods that differ between two runs', () => {
  const d = bench.modDiff(
    [
      { modId: 'sodium', version: '0.6' },
      { modId: 'lithium', version: '0.14' },
    ],
    [
      { modId: 'sodium', version: '0.7' },
      { modId: 'ferritecore', version: '7' },
    ],
  );
  assert.deepEqual(
    d.onlyA.map((m) => m.modId),
    ['lithium'],
  );
  assert.deepEqual(
    d.onlyB.map((m) => m.modId),
    ['ferritecore'],
  );
  assert.equal(d.changed.length, 1);
  assert.equal(d.changed[0].b.version, '0.7');
});

// The standard test's world (src/main/benchworld.js)
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const nbt = require('../src/main/util/nbt');
const world = require('../src/main/benchworld');

test('standard test: which versions run it, and which open the world by themselves', () => {
  for (const v of ['1.14', '1.16.5', '1.19.4', '1.20.1', '1.21.11', '24w14a']) assert.equal(world.supported(v), true, v);
  for (const v of ['1.12.2', '1.13.2', '1.8.9']) assert.equal(world.supported(v), false, v);
  for (const v of ['1.20', '1.20.1', '1.21.4', '24w14a']) assert.equal(world.quickPlay(v), true, v);
  for (const v of ['1.19.4', '1.16.5']) assert.equal(world.quickPlay(v), false, v);
});

test('standard test: the data pack format of each version; a range from 1.21.9', () => {
  assert.equal(world.packFormat('1.14.4'), 4);
  assert.equal(world.packFormat('1.20.1'), 15);
  assert.equal(world.packFormat('1.21.1'), 48);
  assert.equal(world.packFormat('1.21.4'), 61);
  assert.equal(world.packFormat('1.12.2'), null);
  assert.deepEqual(JSON.parse(world.packMeta('1.21.1')).pack.pack_format, 48);
  const range = JSON.parse(world.packMeta('1.21.10')).pack;
  assert.equal(range.min_format, 88);
  assert.ok(range.max_format > 88);
  assert.equal(range.pack_format, undefined);
});

test('standard test: level.dat keeps the exact seed, spectator mode, noon and no weather', () => {
  const raw = nbt.parse(world.levelDat({ now: 0 })).value;
  // read as a long, not through simplify(): a Number can't hold this seed
  assert.equal(raw.Data.v.RandomSeed.v, world.SEED);
  const data = nbt.simplify(raw).Data;
  assert.equal(data.GameType, 3);
  assert.equal(data.DayTime, 6000);
  assert.equal(data.LevelName, world.WORLD_NAME);
  assert.equal(data.GameRules.doDaylightCycle, 'false');
  assert.equal(data.GameRules.doWeatherCycle, 'false');
  assert.equal(data.allowCommands, 1);
});

test('standard test: from 26.1 the world is in the new layout, stamped so Minecraft opens it with no upgrade', async () => {
  // under 26.2's 4899 Minecraft wants to move files (and asks); newer than
  // the game would be a downgrade (and asks)
  assert.equal(world.newLayout('1.21.11'), null);
  assert.equal(world.newLayout('26.2-snapshot-3'), null);
  assert.deepEqual(world.newLayout('26.1'), ['26.1', 4786]);
  assert.deepEqual(world.newLayout('26.1.2'), ['26.1', 4786]);
  assert.deepEqual(world.newLayout('26.2'), ['26.2', 4903]);
  assert.deepEqual(world.newLayout('26.4'), ['26.3', 5023]);
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-benchworld-'));
  try {
    const dir = path.join(gameDir, 'saves', await world.writeWorld(gameDir, '20261213-213005-abcdef', '26.3'));
    const read = (rel) => nbt.parse(fs.readFileSync(path.join(dir, ...rel.split('/')))).value;
    const level = read('level.dat').Data.v;
    assert.equal(level.DataVersion.v, 5023);
    assert.equal(level.GameType.v, 3);
    assert.equal(level.RandomSeed, undefined);
    const gen = read('data/minecraft/world_gen_settings.dat');
    assert.equal(gen.DataVersion.v, 5023);
    assert.equal(gen.data.v.seed.v, world.SEED);
    const rules = nbt.simplify(read('data/minecraft/game_rules.dat')).data;
    assert.equal(rules['minecraft:advance_time'], 0);
    assert.equal(rules['minecraft:spectators_generate_chunks'], 1);
    assert.equal(rules['minecraft:max_entity_cramming'], 0);
    assert.ok(fs.existsSync(path.join(dir, 'datapacks', 'havihub-bench', 'pack.mcmeta')));
    // and before 26.1, the old level.dat alone
    const old = path.join(gameDir, 'saves', await world.writeWorld(gameDir, '20261213-213006-abcdef', '1.21.1'));
    assert.equal(nbt.parse(fs.readFileSync(path.join(old, 'level.dat'))).value.Data.v.RandomSeed.v, world.SEED);
    assert.equal(fs.existsSync(path.join(old, 'data')), false);
  } finally {
    await fsp.rm(gameDir, { recursive: true, force: true });
  }
});

test('standard test: a new seed is a new version of the test (results of different seeds are not compared)', () => {
  // change both together: the seed of each version of the test
  assert.deepEqual([world.SCENARIO_VERSION, String(world.SEED)], [2, '3725352390644025221']);
});

test('standard test: the data pack, under both folder names, and the same pen every time', () => {
  const files = world.datapack('1.21.1');
  for (const dir of ['function', 'functions']) {
    for (const f of ['load', 'tick', 'pen']) assert.ok(files[`data/havihub/${dir}/${f}.mcfunction`], `${dir}/${f}`);
    assert.deepEqual(JSON.parse(files[`data/minecraft/tags/${dir}/tick.json`]).values, ['havihub:tick']);
  }
  const pen = world.functions().pen.trim().split('\n');
  const mobs = Object.values(world.MOBS).reduce((a, b) => a + b, 0);
  assert.equal(pen.length, 1 + mobs);
  assert.match(pen[0], /^fill /);
  assert.equal(pen.filter((l) => l.startsWith('summon ')).length, mobs);
  assert.equal(world.functions().pen, world.functions().pen);
});

test('standard test: world folders are only ours', () => {
  assert.equal(world.worldDir('20261213-213005-abcdef'), 'havihub-bench-20261213-213005-abcdef');
  assert.equal(world.isWorldDir('havihub-bench-20261213-213005-abcdef'), true);
  for (const bad of ['New World', 'havihub-bench-x', 'havihub-bench-20261213-213005-abcdef/..', '../havihub-bench-20261213-213005-abcdef']) assert.equal(world.isWorldDir(bad), false, bad);
});

test('standard test: the world is written into saves, found if left over, and deleted; other worlds stay', async () => {
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-benchworld-'));
  try {
    const name = await world.writeWorld(gameDir, '20261213-213005-abcdef', '1.21.1');
    const dir = path.join(gameDir, 'saves', name);
    assert.ok(fs.existsSync(path.join(dir, 'level.dat')));
    assert.ok(fs.existsSync(path.join(dir, 'datapacks', 'havihub-bench', 'pack.mcmeta')));
    fs.mkdirSync(path.join(gameDir, 'saves', 'New World'));
    assert.deepEqual(await world.leftoverWorlds(gameDir), [name]);
    assert.equal(await world.removeWorld(gameDir, 'New World'), false);
    assert.equal(await world.removeWorld(gameDir, name), true);
    assert.equal(fs.existsSync(dir), false);
    assert.ok(fs.existsSync(path.join(gameDir, 'saves', 'New World')));
    assert.deepEqual(await world.leftoverWorlds(gameDir), []);
  } finally {
    await fsp.rm(gameDir, { recursive: true, force: true });
  }
});

test('a run: unlimited FPS, no VSync, no idle cap; afterwards the profile gets its own back', () => {
  const text = 'version:5023\nmaxFps:120\nenableVsync:true\ninactivityFpsLimit:"afk"\nrenderDistance:16\n';
  const { text: run, changed } = bench.applyRunOptions(text, '26.3');
  assert.match(run, /^maxFps:260$/m);
  assert.match(run, /^enableVsync:false$/m);
  assert.match(run, /^inactivityFpsLimit:"minimized"$/m);
  assert.match(run, /^renderDistance:16$/m);
  assert.deepEqual(changed.maxFps, ['120', '260']);
  assert.equal(bench.restoreRunOptions(run, changed), text);
  // changed in the game during the run: that stays
  const meanwhile = run.replace('enableVsync:false', 'enableVsync:true').replace('maxFps:260', 'maxFps:60');
  assert.match(bench.restoreRunOptions(meanwhile, changed), /^maxFps:60$/m);
  // what the profile already had isn't touched; Windows line ends stay
  const crlf = 'maxFps:260\r\nenableVsync:false\r\nfullscreen:true\r\n';
  const r = bench.applyRunOptions(crlf, '1.20.1');
  assert.deepEqual(r.changed, {});
  assert.equal(r.text, crlf);
  // a version that has the idle cap but a file without it (Havi Hub wrote it): added, and removed after
  const added = bench.applyRunOptions('version:999999\nmaxFps:260\nenableVsync:false\nfullscreen:true\n', '1.21.4');
  assert.deepEqual(added.changed, { inactivityFpsLimit: [null, '"minimized"'] });
  assert.equal(bench.restoreRunOptions(added.text, added.changed), 'version:999999\nmaxFps:260\nenableVsync:false\nfullscreen:true\n');
  // what comes back from the game folder is checked: only these keys, one line each
  assert.equal(bench.restoreRunOptions('maxFps:260\n', { maxFps: ['30\nenableVsync:true', '260'], fov: ['1', '2'] }), 'maxFps:260\n');
});

test('a run fills the whole screen at its own resolution; afterwards the profile gets its window back', () => {
  const text = 'version:3955\nfullscreen:false\nfullscreenResolution:1280x720@60:24\nrenderDistance:12\n';
  const { text: run, changed } = bench.applyRunOptions(text, '1.21.1');
  assert.match(run, /^fullscreen:true$/m);
  assert.doesNotMatch(run, /fullscreenResolution/);
  assert.deepEqual(changed.fullscreen, ['false', 'true']);
  assert.deepEqual(changed.fullscreenResolution, ['1280x720@60:24', null]);
  const back = bench.restoreRunOptions(run, changed);
  assert.match(back, /^fullscreen:false$/m);
  assert.match(back, /^fullscreenResolution:1280x720@60:24$/m);
  // a resolution chosen in the game during the run stays
  const chosen = bench.restoreRunOptions(`${run}fullscreenResolution:1920x1080@144:24\n`, changed);
  assert.match(chosen, /^fullscreenResolution:1920x1080@144:24$/m);
  assert.doesNotMatch(chosen, /1280x720/);
  // a file without fullscreen gets it for the run, and loses it afterwards
  const none = bench.applyRunOptions('maxFps:260\nenableVsync:false\n', '1.20.1');
  assert.deepEqual(none.changed, { fullscreen: [null, 'true'] });
  assert.equal(bench.restoreRunOptions(none.text, none.changed), 'maxFps:260\nenableVsync:false\n');
  // only a plain value comes back
  assert.equal(bench.restoreRunOptions('maxFps:260\n', { fullscreenResolution: ['a\nmaxFps:1', null] }), 'maxFps:260\n');
});

test('the mods that lower the FPS in the background are found, by id or name', () => {
  assert.equal(bench.fpsLimiter({ modId: 'dynamic_fps', name: 'Dynamic FPS' }), true);
  assert.equal(bench.fpsLimiter({ modId: 'fpsreducer', name: 'FPS Reducer' }), true);
  assert.equal(bench.fpsLimiter({ modId: '', name: 'Dynamic FPS' }), true);
  assert.equal(bench.fpsLimiter({ modId: 'sodium', name: 'Sodium' }), false);
  assert.equal(bench.fpsLimiter({ modId: 'lambdynlights', name: 'LambDynamicLights' }), false);
});
