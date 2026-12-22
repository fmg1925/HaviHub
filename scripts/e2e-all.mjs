// Runs the end-to-end tests (scripts/e2e*.mjs: the real app, driven with
// Playwright, on fixture data and the offline API stand-in) one after
// another, and says which passed. Needs `npm run build` first.
//
//   npm run e2e                      every one
//   npm run e2e -- modrinth lock     only e2e-modrinth.mjs and e2e-lock.mjs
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
const list = wanted.length ? all.filter((f) => wanted.some((w) => f === `e2e-${w}.mjs` || f === w)) : all;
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
const env = { ...process.env, LANG: 'es_CL.UTF-8', LANGUAGE: 'es_CL:es', LC_ALL: '' };
// and the person's desktop isn't the test's: a tiling one (Hyprland, Sway,
// Niri…) takes away the minimize button the tests count on
if (process.platform === 'linux') {
  for (const k of ['WAYLAND_DISPLAY', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'DESKTOP_SESSION', 'HYPRLAND_INSTANCE_SIGNATURE', 'SWAYSOCK', 'NIRI_SOCKET', 'I3SOCK']) delete env[k];
}
if (process.platform === 'linux' && !xvfb && !env.DISPLAY) {
  console.error('No screen for the app: install xvfb (xvfb-run).');
  process.exit(2);
}

function run(file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `havihub-${file.replace(/\.mjs$/, '')}-`));
  const args = [path.join(dir, file)];
  const [cmd, argv] = xvfb ? ['xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24', process.execPath, ...args]] : [process.execPath, args];
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, argv, { cwd: root, env: { ...env, TMPDIR: tmp, TMP: tmp, TEMP: tmp }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const collect = (d) => {
      out += d;
      if (out.length > 200000) out = out.slice(-100000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      out += `\n(stopped after ${Math.round(TIMEOUT / 1000)} s)`;
      child.kill('SIGKILL');
    }, TIMEOUT);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (keep) out += `\n(its files: ${tmp})`;
      else fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      resolve({ file, ok: code === 0, secs: Math.round((Date.now() - t0) / 1000), out });
    });
  });
}

const results = [];
for (const file of list) {
  process.stdout.write(`${file} … `);
  const r = await run(file);
  results.push(r);
  console.log(`${r.ok ? 'ok' : 'FAILED'} (${r.secs} s)`);
  if (!r.ok) {
    // its last lines, and before them any check that failed earlier
    const lines = r.out.split('\n');
    const shown = [...lines.slice(0, -25).filter((l) => l.startsWith('FAIL')), ...lines.slice(-25)];
    console.log(shown.map((l) => `    ${l}`).join('\n'));
  }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? `; failed: ${failed.map((r) => r.file).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
