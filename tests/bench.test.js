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
