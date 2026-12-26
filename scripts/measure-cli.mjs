// How long "havihub cli" takes, and the memory it uses, on made-up profiles
// in a folder of its own. In half a minute, after npm run build:
//   node scripts/measure-cli.mjs [program]     (npm's Electron, or an installed one)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const own = process.argv[2];
const exe = own ? path.resolve(own) : createRequire(import.meta.url)('electron');
const start = own ? ['cli'] : [root, 'cli'];
const TIMES = 10;
const IDLE = 10000;
// what it is meant to stay under (docs/superpowers/specs/2026-12-26-havihub-cli-design.md)
const LIMITS = { line: 250, list: 1000, memory: 130 };

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-measure-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
const env = {
  ...process.env,
  HOME: work,
  HAVIHUB_USER_DATA: path.join(work, 'userdata'),
  HAVIHUB_PRISM_DIR: data,
  HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'),
  HAVIHUB_ENGINE_DIR: path.join(work, 'engine'),
  HAVIHUB_IMPORT_DIRS: '',
  HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
  TERM: 'xterm',
};
if (own) for (const k of Object.keys(env)) if (k.startsWith('HAVIHUB_') && k !== 'HAVIHUB_USER_DATA') delete env[k];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];

// from the order to the line to write in
async function open() {
  const quoted = [exe, ...start].map((x) => `'${x}'`).join(' ');
  const t = performance.now();
  const child = spawn('script', ['-qec', `stty cols 90 rows 30; exec ${quoted}`, '/dev/null'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  await new Promise((r) => child.stdout.on('data', (d) => String(d).includes('> ') && r()));
  return { ms: performance.now() - t, child, done: new Promise((r) => child.on('exit', r)) };
}
const below = (pid) => {
  const kids = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(' ').filter(Boolean);
  return [Number(pid), ...kids.flatMap(below)];
};
const pss = (pid) => {
  try {
    return Number(/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))[1]) / 1024;
  } catch {
    return 0; // (one that has just ended)
  }
};

try {
  spawnSync(exe, [...start, 'profile'], { env }); // (the first time makes its folders)
  const lines = [];
  const lists = [];
  for (let i = 0; i < TIMES; i++) {
    const o = await open();
    lines.push(o.ms);
    await sleep(500);
    o.child.stdin.write('\x04');
    await o.done;
    const t = performance.now();
    const r = spawnSync(exe, [...start, 'profile'], { env, encoding: 'utf8' });
    lists.push(performance.now() - t);
    if (r.status !== 0 && !own) throw new Error(r.stderr);
  }
  const o = await open();
  await sleep(IDLE);
  const memory = below(o.child.pid)
    .slice(1)
    .reduce((n, pid) => n + pss(pid), 0);
  o.child.stdin.write('\x04');
  await o.done;
  const say = (name, n, unit, max) => console.log(`${n < max ? 'ok  ' : 'OVER'} ${name}: ${Math.round(n)} ${unit} (limit ${max})`);
  say('the line to write in', median(lines), 'ms', LIMITS.line);
  say('the list of profiles, start to end', median(lists), 'ms', LIMITS.list);
  say(`memory after ${IDLE / 1000} s`, memory, 'MB', LIMITS.memory);
  console.log(`     (${TIMES} times each: line ${Math.round(Math.min(...lines))}–${Math.round(Math.max(...lines))}, list ${Math.round(Math.min(...lists))}–${Math.round(Math.max(...lists))} ms)`);
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
