// Deleting a profile keeps the copies of worlds the person made (src/main/prism/worldcopies.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { keepCopies } = require('../src/main/prism/worldcopies');
const { Worlds } = require('../src/main/prism/worlds');

test('the copies a person made leave the profile before it is deleted', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-copies-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'P');
  const game = path.join(root, 'minecraft');
  const backups = path.join(game, 'backups');
  const args = { game, name: 'Mi perfil', dataDir: path.join(dir, 'data') };
  assert.equal(await keepCopies(args), null);
  fs.mkdirSync(path.join(game, 'saves', 'W'), { recursive: true });
  fs.writeFileSync(path.join(game, 'saves', 'W', 'level.dat'), 'x');
  const mine = path.basename(await new Worlds({ locate: async () => root }).backup('P', 'W'));
  const theGame = '2026-01-01_10-00-00_W.zip';
  const auto = 'havihub-saves_2026-01-01-00-00-00.zip';
  for (const n of [theGame, auto, 'other.zip']) fs.writeFileSync(path.join(backups, n), 'one');
  if (process.platform !== 'win32') fs.symlinkSync(path.join(dir, 'x'), path.join(backups, 'x_2026-01-01-00-00-00.zip'));
  const to = await keepCopies(args);
  assert.equal(to, path.join(dir, 'data', 'havihub-world-copies', 'Mi perfil'));
  assert.deepEqual(fs.readdirSync(to).sort(), [theGame, mine].sort());
  assert.ok(fs.existsSync(path.join(backups, auto)) && fs.existsSync(path.join(backups, 'other.zip')));
  // another profile with a copy of the same name, on another disk
  fs.writeFileSync(path.join(backups, theGame), 'two');
  const real = fsp.rename;
  const m = t.mock.method(fsp, 'rename', (a, b) => (String(a).startsWith(backups) ? Promise.reject(Object.assign(new Error('EXDEV'), { code: 'EXDEV' })) : real(a, b)));
  await keepCopies(args);
  assert.deepEqual(fs.readdirSync(to).sort(), ['2026-01-01_10-00-00_W (2).zip', theGame, mine].sort());
  assert.equal(fs.readFileSync(path.join(to, theGame), 'utf8'), 'one');
  assert.ok(!fs.existsSync(path.join(backups, theGame)));
  // a full disk: an error, and nothing is lost
  fs.writeFileSync(path.join(backups, theGame), 'three');
  t.mock.method(fsp, 'copyFile', async () => {
    throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
  });
  await assert.rejects(keepCopies(args), /no se eliminó/);
  m.mock.restore();
  assert.equal(fs.readFileSync(path.join(backups, theGame), 'utf8'), 'three');
});
