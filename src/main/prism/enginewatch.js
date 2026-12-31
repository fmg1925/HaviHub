// The engine opens a game without showing any window of its own (launch.js), so a question it asks (an account that expired, no internet…)
// would wait for ever where nobody sees it. An engine that waits for an answer
// does nothing at all: no files, no network, no processor, no Java. That is
// told here from what the system counts for each process (/proc; on Windows,
// winprocs.js), and then the engine is opened again with its windows.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { winProcs } = require('./winprocs');

// the engine's own option (Qt's) to work without a screen. An argument, not a
// variable: the game would get the variable too
const HIDDEN_ARGS = ['-platform', 'offscreen'];

const read = (file) => fsp.readFile(file, 'utf8').catch(() => '');

// "pid (comm) state ppid … utime stime": the name may have spaces and brackets
function statOf(text) {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const f = text.slice(close + 2).split(' ');
  return { comm: text.slice(open + 1, close), state: f[0], ppid: Number(f[1]), cpu: Number(f[11]) + Number(f[12]) };
}

// What a process has done so far: { written, io (bytes), cpu (ticks), children:
// [{ pid, comm }] of every process under it }; null when it is gone
async function sample(pid, proc = '/proc') {
  if (process.platform === 'win32') return winProcs.sample(pid);
  const stats = new Map();
  const pids = (await fsp.readdir(proc).catch(() => [])).filter((n) => /^\d+$/.test(n));
  await Promise.all(
    pids.map(async (n) => {
      const s = statOf(await read(path.join(proc, n, 'stat')));
      if (s && s.state !== 'Z') stats.set(Number(n), s);
    }),
  );
  const own = stats.get(pid);
  if (!own) return null;
  const io = await read(path.join(proc, String(pid), 'io'));
  const count = (key) => Number((new RegExp(`^${key}: (\\d+)`, 'm').exec(io) || [])[1]) || 0;
  const children = [];
  const under = new Set([pid]);
  for (let before = 0; before !== under.size; ) {
    before = under.size;
    for (const [n, s] of stats) {
      if (under.has(n) || !under.has(s.ppid)) continue;
      under.add(n);
      children.push({ pid: n, comm: s.comm });
    }
  }
  return { written: count('wchar'), io: count('rchar') + count('wchar'), cpu: own.cpu, children };
}

// Whether it did next to nothing in `seconds` (a text field's blinking cursor
// is some 30 bytes a second)
function idle(before, now, seconds, bytes = 2048) {
  return now.io - before.io < bytes * seconds && now.cpu - before.cpu <= 3 * seconds;
}

// A hidden engine of an earlier Havi Hub that is still waiting for an answer
// (Havi Hub was ended meanwhile): it would take every new start and open none
// (Windows: the engines of Havi Hub's folder with no window on the screen)
async function leftWaiting(dataDir, { proc = '/proc', ms = 1000, engineDir = '' } = {}) {
  const want = path.resolve(dataDir);
  const win = process.platform === 'win32';
  const out = win && engineDir ? await winProcs.hiddenEngines(engineDir) : [];
  for (const n of win ? [] : await fsp.readdir(proc).catch(() => [])) {
    if (!/^\d+$/.test(n)) continue;
    const args = (await read(path.join(proc, n, 'cmdline'))).split('\0');
    const dir = args[args.indexOf('--dir') + 1];
    if (!args.includes('--launch') || !args.includes('--dir') || !dir || path.resolve(dir) !== want) continue;
    if (args[args.indexOf(HIDDEN_ARGS[0]) + 1] === HIDDEN_ARGS[1]) out.push(Number(n));
  }
  const waiting = [];
  for (const pid of out) {
    const a = await sample(pid, proc);
    if (!a || a.children.length) continue;
    await new Promise((r) => setTimeout(r, ms));
    const b = await sample(pid, proc);
    if (b && !b.children.length && idle(a, b, ms / 1000)) waiting.push(pid);
  }
  return waiting;
}

// Linux; Windows, once the engine has what it needs for it (offscreen.js)
const supported = (platform = process.platform) => platform === 'win32' || (platform === 'linux' && fs.existsSync('/proc/self/io'));

module.exports = { HIDDEN_ARGS, sample, idle, leftWaiting, supported, statOf };
