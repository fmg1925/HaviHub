// The terminal's program (src/cli/main.js) as it is started: its words, its
// language and how it ends. In plain Node, with a home folder of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cli-'));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const main = path.join(__dirname, '..', 'src', 'cli', 'main.js');

function run(args, env = {}) {
  const r = spawnSync(process.execPath, ['--no-warnings', main, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, LANG: 'es_CL.UTF-8', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('help: every command, in plain text when it is not a terminal', () => {
  const r = run(['help']);
  assert.equal(r.code, 0, r.err);
  for (const c of ['profile', 'mods', 'updatemods', 'play', 'stop', 'logs', 'help']) assert.match(r.out, new RegExp(`^\\s+${c}\\b`, 'm'));
  assert.doesNotMatch(r.out, /\x1b/);
  assert.match(r.out, /Actualiza los mods/);
  assert.equal(run(['--help']).out, r.out);
});

test('a command that does not exist: said, and 2', () => {
  const r = run(['nada\x1b[2J']);
  assert.equal(r.code, 2);
  assert.equal(r.out, '');
  assert.match(r.err, /nada/);
  assert.doesNotMatch(r.err, /\x1b/);
});

test("the language: the person's setting, else the system's", () => {
  assert.match(run(['help'], { LANG: 'en_US.UTF-8' }).out, /Updates the profile's mods/);
  assert.match(run(['help'], { LANG: 'en_US.UTF-8', LC_ALL: 'es_ES.UTF-8' }).out, /Actualiza los mods/);
  assert.match(run(['help'], { LANG: 'C' }).out, /Updates/); // (as the window: anything but Spanish is English)
  const dir = path.join(home, 'settings');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), '{"language":"es"}');
  assert.match(run(['help'], { LANG: 'en_US.UTF-8', HAVIHUB_USER_DATA: dir }).out, /Actualiza los mods/);
  fs.writeFileSync(path.join(dir, 'config.json'), '{"language":'); // (damaged: only the window repairs it)
  assert.match(run(['help'], { HAVIHUB_USER_DATA: dir }).out, /Actualiza los mods/);
  assert.equal(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), '{"language":');
});

// the whole program built, on made-up profiles
const root = path.join(__dirname, '..');
function realCli(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-one-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }));
  const data = path.join(work, 'PrismLauncher');
  spawnSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const env = {
    HOME: work,
    HAVIHUB_USER_DATA: path.join(work, 'userdata'),
    HAVIHUB_PRISM_DIR: data,
    HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'),
    HAVIHUB_ENGINE_DIR: path.join(work, 'engine'),
    HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
    HAVIHUB_TEST_CF_KEY: 'k',
    HAVIHUB_IMPORT_DIRS: '',
  };
  const file = path.join(work, 'cli.js');
  require('esbuild').buildSync({ entryPoints: [main], bundle: true, platform: 'node', outfile: file, alias: { electron: path.join(root, 'src/cli/electron.js') }, logLevel: 'error' });
  return {
    work,
    run: (args, input) => {
      const r = spawnSync(process.execPath, ['--no-warnings', file, ...args], { encoding: 'utf8', input: input || '', timeout: 30000, env: { PATH: process.env.PATH, LANG: 'es_CL.UTF-8', ...env } });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
  };
}

test('one command and out: its answer, its code, and the place left free', { skip: process.platform !== 'linux' && 'the terminal is only for Linux' }, (t) => {
  const { work, run: cli } = realCli(t);
  const all = cli(['profile']);
  assert.equal(all.code, 0, all.err);
  assert.match(all.out, /Cave Dread/);
  assert.equal(all.err, '');
  assert.deepEqual(
    fs.readdirSync(path.join(work, 'userdata')).filter((f) => f.startsWith('owner')),
    [],
  );
  assert.equal(cli(['mods']).code, 2);
  assert.equal(cli(['/profile']).out, all.out); // (the bar of the interface, or none)
  assert.equal(cli(['profile', 'cave', 'dread']).code, 0); // (its name, without quotes)
  assert.equal(cli(['mods']).code, 0);
  const bad = cli(['mods', 'cave']);
  assert.equal(bad.code, 1);
  assert.equal(bad.out, '');
  assert.match(bad.err, /Cave Dread/);
  assert.equal(cli(['mods', '--now']).code, 2);
  assert.equal(cli(['exit']).code, 2);
  const upd = cli(['updatemods', '26.2 Vanilla']);
  assert.match(upd.out, /al día/, upd.err);
});
