// Runs the end-to-end tests (scripts/e2e*.mjs: the real app, driven with
// Playwright, on fixture data and the offline API stand-in) and says which
// passed. Needs `npm run build` first. Several run at once where there are
// processors for it: one each, twenty at most, and no more than the
// memory free holds (a small computer: one for every four processors).
// Don't start this twice at the same time: tests failed that pass on their own.
//
//   npm run e2e                      every one
//   npm run e2e -- modrinth pause    only e2e-modrinth.mjs and e2e-pause.mjs
//   npm run e2e -- --jobs=1          one after another
//   npm run e2e -- --part=2/6        the second of six parts (CI: a machine each)
//
// On Linux each runs in its own virtual screen (xvfb-run), never on the
// person's desktop: the Wayland session's variables are left out, or
// Electron would open its window there. The interface is in Spanish (the
// tests look for its texts), whatever the computer's language. Each test
// gets a temporary folder of its own (TMPDIR), deleted when it ends: keep
// them, with their screenshots, with --keep.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'scripts');
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const keep = process.argv.includes('--keep');
// the screenshot tour (e2e.mjs) takes its own arguments and isn't a check
const all = fs
  .readdirSync(dir)
  .filter((f) => /^e2e-[a-z0-9-]+\.mjs$/.test(f) && f !== 'e2e-all.mjs')
  .sort();
const option = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || '';
// the longest first (a minute or more each), so none is left for the end nor
// two of them for the same part; a new test needs no place here
const LONGEST = ['steady', 'lanworlds', 'updates', 'modrinth', 'seasons', 'tour', 'welcome', 'modfolders', 'versions', 'socials', 'favorites'].map((n) => `e2e-${n}.mjs`);
const place = (f) => (LONGEST.includes(f) ? LONGEST.indexOf(f) : LONGEST.length);
let list = (wanted.length ? all.filter((f) => wanted.some((w) => f === `e2e-${w}.mjs` || f === w)) : all).sort((a, b) => place(a) - place(b));
// the longest ones go in two, a layout each or what each half is about (their
// second argument)
const LAYOUTS = ['curseforge', 'modrinth'];
const HALVES = { 'e2e-steady.mjs': LAYOUTS, 'e2e-lanworlds.mjs': LAYOUTS, 'e2e-away.mjs': LAYOUTS, 'e2e-seasons.mjs': ['seasons', 'themes'] };
list = list.flatMap((f) => (HALVES[f] ? HALVES[f].map((half) => ({ file: f, half })) : [{ file: f }]));
if (option('part')) {
  const [part, parts] = option('part').split('/').map(Number);
  if (!(part >= 1 && part <= parts)) {
    console.error(`Not a part: ${option('part')} (the first of six is 1/6)`);
    process.exit(2);
  }
  // dealt to and fro (1 2 3 3 2 1 1 2…): the part with the longest gets the shortest of the next round
  list = list.filter((f, i) => (Math.floor(i / parts) % 2 ? parts - 1 - (i % parts) : i % parts) === part - 1);
}
const cpus = os.cpus().length;
const free = (process.platform === 'linux' && Number((/^MemAvailable:\s+(\d+)/m.exec(fs.readFileSync('/proc/meminfo', 'utf8')) || [])[1]) * 1024) || os.freemem();
const fit = cpus < 8 ? Math.floor(cpus / 4) : Math.min(20, cpus, Math.floor(free / 1024 ** 3));
const jobs = Math.min(list.length, Number(option('jobs')) || Math.max(1, fit));
if (!list.length) {
  console.error(`No e2e test matches: ${wanted.join(' ')}`);
  process.exit(2);
}
if (!fs.existsSync(path.join(root, 'dist', 'main.js'))) {
  console.error('Build first: npm run build');
  process.exit(2);
}

const TIMEOUT = Number(process.env.HAVIHUB_E2E_TIMEOUT || 10 * 60 * 1000);
const xvfb = process.platform === 'linux' && spawnSync('xvfb-run', ['--help'], { stdio: 'ignore' }).error === undefined;
// (and a day with no season for the themes: the same every day of the year, and
// Christmas's snow takes more of the processor than the rest of the app. The
// tests about seasons say their own)
const env = { ...process.env, LANG: 'es_CL.UTF-8', LANGUAGE: 'es_CL:es', LC_ALL: '', HAVIHUB_FAKE_DATE: process.env.HAVIHUB_FAKE_DATE || '2026-03-10T12:00:00' };
// and the person's desktop isn't the test's: a tiling one (Hyprland, Sway,
// Niri…) takes away the minimize button the tests count on
if (process.platform === 'linux') {
  for (const k of ['WAYLAND_DISPLAY', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'DESKTOP_SESSION', 'HYPRLAND_INSTANCE_SIGNATURE', 'SWAYSOCK', 'NIRI_SOCKET', 'I3SOCK', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME']) delete env[k];
}
if (process.platform === 'linux' && !xvfb && !env.DISPLAY) {
  console.error('No screen for the app: install xvfb (xvfb-run).');
  process.exit(2);
}

// each test is a group of its own (not on Windows): the app and the virtual
// screen it started end with it, also when it is stopped for taking too long.
// Ctrl+C doesn't reach those groups by itself.
const groups = process.platform !== 'win32';
const running = new Set();
function stop(child) {
  try {
    if (groups) return process.kill(-child.pid, 'SIGKILL');
  } catch {
    /* no group: the test alone */
  }
  child.kill('SIGKILL');
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of running) stop(child);
    process.exit(130);
  });
}

function run({ file, half }, lane) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `havihub-${file.replace(/\.mjs$/, '')}-`));
  // Linux: a home folder of its own too. The trash is there, so what a test
  // deletes stays out of the person's, and it works with /tmp in memory (no
  // files go to the trash from a disk of the system's other than the home's)
  const home = {};
  if (process.platform === 'linux') {
    home.HOME = path.join(tmp, 'home');
    fs.mkdirSync(home.HOME);
  }
  const args = [path.join(dir, file), ...(half ? [path.join(tmp, 'out'), half] : [])];
  // (no RANDR: with it, Xvfb 26 says the screen is 1280x1024 whatever its size)
  // (-n before -a: a free screen is looked for from this lane's own number on)
  const [cmd, argv] = xvfb ? ['xvfb-run', ['-n', String(100 + lane * 20), '-a', '-s', '-screen 0 1920x1080x24 -extension RANDR', process.execPath, ...args]] : [process.execPath, args];
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, argv, { cwd: root, env: { ...env, ...home, TMPDIR: tmp, TMP: tmp, TEMP: tmp }, stdio: ['ignore', 'pipe', 'pipe'], detached: groups });
    running.add(child);
    let out = '';
    const collect = (d) => {
      out += d;
      if (out.length > 200000) out = out.slice(-100000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      out += `\n(stopped after ${Math.round(TIMEOUT / 1000)} s)`;
      stop(child);
    }, TIMEOUT);
    child.on('close', (code) => {
      clearTimeout(timer);
      running.delete(child);
      if (keep) out += `\n(its files: ${tmp})`;
      else {
        try {
          fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
        } catch {
          /* something just stopped was still writing there: it stays */
        }
      }
      resolve({ file: half ? `${file} (${half})` : file, ok: code === 0, secs: Math.round((Date.now() - t0) / 1000), out });
    });
  });
}

const results = [];
const t0 = Date.now();
if (jobs > 1) console.log(`${list.length} tests, ${jobs} at once`);
const waiting = [...list];
// (not all in the same moment: with twenty windows starting at once, none
// shows its page within the time the tests give it)
const APART = 500;
async function work(lane) {
  await new Promise((r) => setTimeout(r, lane * APART));
  while (waiting.length) {
    const r = await run(waiting.shift(), lane);
    results.push(r);
    report(r);
  }
}
function report(r) {
  console.log(`${r.file} … ${r.ok ? 'ok' : 'FAILED'} (${r.secs} s)`);
  if (!r.ok) {
    // its last lines, and before them any check that failed earlier
    const lines = r.out.split('\n');
    const shown = [...lines.slice(0, -25).filter((l) => l.startsWith('FAIL')), ...lines.slice(-25)];
    console.log(shown.map((l) => `    ${l}`).join('\n'));
  }
}
await Promise.all(Array.from({ length: jobs }, (_, lane) => work(lane)));
const failed = results.filter((r) => !r.ok).sort((a, b) => a.file.localeCompare(b.file));
console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? `; failed: ${failed.map((r) => r.file).join(', ')}` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`);
process.exit(failed.length ? 1 : 0);
