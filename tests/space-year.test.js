// The disk's room (space.js), the year played (playlog.js) and the videos (videos.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { profileSpace, unused, clean } = require('../src/main/space');
const { PlayLog, spanOf, yearOf, keepsTime } = require('../src/main/playlog');
const { Videos, rangeOf } = require('../src/main/videos');

const HOUR = 3600000;
const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-space-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const put = (file, data = 'x', days = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  if (days) fs.utimesSync(file, new Date(Date.now() - days * 24 * HOUR), new Date(Date.now() - days * 24 * HOUR));
};

test('what a profile takes, by kind, never through a link', async (t) => {
  const d = tmp(t);
  const root = path.join(d, 'P');
  const game = path.join(root, 'minecraft');
  put(path.join(root, 'instance.cfg'), 'a'.repeat(10));
  put(path.join(game, 'saves', 'W', 'level.dat'), 'a'.repeat(1000));
  put(path.join(game, 'mods', 'one.jar'), 'a'.repeat(200));
  put(path.join(game, 'logs', 'latest.log'), 'a'.repeat(30));
  put(path.join(d, 'outside', 'big.bin'), 'a'.repeat(50000));
  if (process.platform !== 'win32') fs.symlinkSync(path.join(d, 'outside'), path.join(game, 'saves', 'link'));
  fs.linkSync(path.join(game, 'mods', 'one.jar'), path.join(d, 'shared.jar'));
  const s = await profileSpace(root);
  assert.deepStrictEqual(s, { total: 1040, shared: 200, worlds: 1000, content: 0, logs: 30, media: 0, other: 10 });
});

test('what can go: old logs, and Javas and versions no profile uses', async (t) => {
  const d = tmp(t);
  const root = path.join(d, 'P');
  const logs = path.join(root, 'minecraft', 'logs');
  put(path.join(logs, '2020-01-01-1.log.gz'), 'old', 30);
  put(path.join(logs, '2026-01-01-1.log.gz'), 'new', 1);
  put(path.join(logs, 'latest.log'), 'now', 30);
  put(path.join(logs, 'mine.txt'), 'the person’s', 30);
  for (const m of [8, 17, 21]) put(path.join(d, 'java', `temurin-${m}`, 'bin', 'java'));
  put(path.join(d, 'java', 'mine', 'bin', 'java'));
  for (const v of ['1.20.1', '1.8.9', '26.4.1']) put(path.join(d, 'versions', v, `minecraft-${v}-client.jar`));
  put(path.join(d, 'versions', 'odd', 'notes.txt'));
  const opts = { profiles: [{ id: 'P', root, mcVersion: '1.20.1', java: [17] }], javaDir: path.join(d, 'java'), versionsDir: path.join(d, 'versions'), keep: ['26.4.1'], usedJavas: [path.join(d, 'java', 'temurin-8', 'bin', 'java')] };
  const u = await unused(opts);
  assert.deepStrictEqual(Object.values(u).map((k) => k.items.map((i) => i.name)), [['2020-01-01-1.log.gz'], ['Java 21'], ['Minecraft 1.8.9']]);
  // a profile whose Java or version can't be told: nothing of those is offered
  const unsure = await unused({ ...opts, profiles: [...opts.profiles, { id: 'Q', root: path.join(d, 'Q'), mcVersion: '', java: null }] });
  assert.deepStrictEqual([unsure.javas.items, unsure.versions.items], [[], []]);
  const trashed = [];
  await clean(['logs', 'javas', 'nope'], opts, async (p) => (trashed.push(path.basename(p)), fs.rmSync(p)));
  assert.deepStrictEqual(trashed, ['2020-01-01-1.log.gz']);
  assert.deepStrictEqual(fs.readdirSync(path.join(d, 'java')).sort(), ['mine', 'temurin-17', 'temurin-8']);
  assert.ok(fs.existsSync(path.join(d, 'versions', '1.8.9')) && fs.existsSync(path.join(logs, 'latest.log')) && fs.existsSync(path.join(logs, 'mine.txt')));
  // without a trash, no log is deleted
  put(path.join(logs, '2020-01-02-1.log.gz'), 'old', 30);
  await assert.rejects(clean(['logs'], opts, async () => { throw new Error('no trash'); }), { code: 'NO_TRASH' });
  assert.ok(fs.existsSync(path.join(logs, '2020-01-02-1.log.gz')));
});

test('the hours of a log, also past midnight and with the modern dates', () => {
  assert.deepStrictEqual(spanOf('[10:00:00] [main/INFO]: a\nno hour\n[12:30:00] [x]: b'), { first: 10 * HOUR, length: 2.5 * HOUR });
  assert.deepStrictEqual(spanOf('[23:00:00] a\n[01:00:00] b'), { first: 23 * HOUR, length: 2 * HOUR });
  assert.deepStrictEqual(spanOf('[12Mar2026 09:00:00.123] a\n[12Mar2026 09:10:00.000] b'), { first: 9 * HOUR, length: HOUR / 6 });
  assert.strictEqual(spanOf('nothing'), null);
});

test('games: noted as they end, and read from the logs before that; kept when the logs go', async (t) => {
  const d = tmp(t);
  const root = path.join(d, 'P');
  const log = path.join(root, 'minecraft', 'logs', '2025-03-10-1.log.gz');
  put(log, zlib.gzipSync('[10:00:00] a\n[12:00:00] b'));
  let now = new Date(2026, 5, 1, 20).getTime();
  const log1 = new PlayLog({ dir: d, now: () => now });
  const how = { name: 'Mi perfil', mc: '26.4.1', on: true };
  await log1.onRunning({ id: 'P', running: true, preparing: true }, how);
  await log1.onRunning({ id: 'P', running: true, preparing: false }, how);
  now += 3 * HOUR;
  await log1.onRunning({ id: 'P', running: false }, how);
  await log1.onRunning({ id: 'P', running: true }, how);
  now += HOUR;
  await log1.onRunning({ id: 'P', running: false }, { ...how, on: false }); // the person doesn't want it kept
  const profiles = [{ id: 'P', name: 'Mi perfil', root, mcVersion: '1.20.1' }];
  const first = await log1.all(profiles);
  assert.deepStrictEqual(first.map((g) => (g.end - g.start) / HOUR), [3, 2]);
  fs.rmSync(log);
  assert.strictEqual((await new PlayLog({ dir: d }).all(profiles)).length, 2);
});

test('a year: hours, streaks, best day and its months', () => {
  const g = (m, day, h, len, id = 'a') => ({ id, name: id, mc: '1.20.1', start: new Date(2026, m, day, h).getTime(), end: new Date(2026, m, day, h).getTime() + len * HOUR });
  const y = yearOf([g(0, 5, 22, 1), g(2, 30, 20, 1), g(2, 31, 20, 4, 'b'), g(3, 1, 20, 1), { ...g(0, 1, 0, 1), start: new Date(2025, 11, 31, 23).getTime() }], 2026);
  assert.strictEqual(y.ms / HOUR, 8);
  assert.deepStrictEqual([y.games, y.days, y.streak.days, y.profiles[0].id, y.longest.name], [5, 5, 3, 'a', 'b']);
  assert.strictEqual(y.bestDay.at, new Date(2026, 2, 31).getTime());
  assert.deepStrictEqual(y.months.slice(0, 4).map((x) => x / HOUR), [2, 0, 5, 1]);
  assert.strictEqual(Math.round(y.hours.reduce((a, b) => a + b, 0) / HOUR), 8);
  assert.strictEqual(yearOf([g(0, 5, 22, 1)], 2024), null);
});

test('videos: only those of the list, by their number, and in parts', async (t) => {
  const d = tmp(t);
  const folder = path.join(d, 'Videos', 'Havi Hub');
  put(path.join(folder, 'Mi perfil', 'boss.mp4'), 'a'.repeat(100));
  put(path.join(folder, 'Mi perfil', 'notes.txt'));
  put(path.join(d, 'else', 'other.webm'), 'bb');
  const v = new Videos({ dir: d, folder: () => folder });
  await v.add('P', [path.join(d, 'else', 'other.webm'), path.join(d, 'else', 'x.zip')]);
  const all = await v.all();
  assert.deepStrictEqual(all.map((x) => [x.name, x.instanceId, x.folder]).sort(), [['boss.mp4', '', 'Mi perfil'], ['other.webm', 'P', 'else']]);
  assert.strictEqual(await v.fileOf('0'.repeat(20)), '');
  const gone = [];
  assert.ok(await v.remove(all.find((x) => x.instanceId === 'P').key, async (p) => (gone.push(p), fs.rmSync(p))));
  assert.strictEqual((await v.all()).length, 1);
  assert.strictEqual(await v.remove('v:../../etc', async () => assert.fail()), false);
  assert.deepStrictEqual([rangeOf('bytes=0-', 100), rangeOf('bytes=10-19', 100), rangeOf('bytes=-5', 100), rangeOf('bytes=100-', 100), rangeOf('', 100), rangeOf('bytes=5-1', 100)], [[0, 99], [10, 19], [95, 99], 'bad', null, 'bad']);
});

test('the time played is kept unless the person said no, for all or for one profile', async (t) => {
  const d = tmp(t);
  const root = path.join(d, 'P');
  assert.equal(await keepsTime(d, root), true);
  put(path.join(d, 'prismlauncher.cfg'), '[General]\nRecordGameTime=false\n');
  put(path.join(root, 'instance.cfg'), '[General]\nRecordGameTime=true\n');
  assert.equal(await keepsTime(d, root), false); // (the profile's own isn't in use)
  put(path.join(root, 'instance.cfg'), '[General]\nOverrideGameTime=true\nRecordGameTime=true\n');
  assert.equal(await keepsTime(d, root), true);
  put(path.join(d, 'prismlauncher.cfg'), '[General]\nRecordGameTime=true\n');
  put(path.join(root, 'instance.cfg'), '[General]\nOverrideGameTime=true\nRecordGameTime=false\n');
  assert.equal(await keepsTime(d, root), false);
});
