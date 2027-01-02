// Games that stay open after the player quit them. Some mods leave threads
// running, so Java never ends: the window is gone, but the process (and the
// engine that started it, which then takes the next profile's start and
// doesn't open it) stays. A game counts as hung only when all of this holds:
//   - its log (logs/latest.log, written after the process started) says
//     "Stopping!", which Minecraft writes only when the player quits;
//   - the log hasn't changed for a while (`grace`, or QUIET where it can be
//     seen that Java writes nothing to the disk);
//   - Java is almost idle (a world still being saved is busy, not hung).
// "Stopping!" alone is not enough: with the window closed from inside a world,
// the game saves that world after saying it.
// A game that is being played never writes "Stopping!", so two games open
// at once (two profiles, two accounts) are never touched.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const gamefs = require('../util/gamefs');
const { sysExe, powershell } = require('../util/winsys');
const { winProcs } = require('./winprocs');
const { quitIn } = require('../gamestate');

// how long after its last log line a quit game may take to end
const GRACE_WATCH = 60 * 1000; // looked for every so often
const GRACE_PLAY = 20 * 1000; // looked for when another profile is started
const QUIET = 3 * 1000; // and when it is seen to write nothing (Linux)
// below this share of one core, Java is doing nothing
const IDLE_SHARE = 0.25;
const SAMPLE_MS = 2000;

// the profile a game's Java belongs to, from -Djava.library.path=<instances>/<id>/natives
function profileOf(commandLine, instancesDir, p = path) {
  const m = /-Djava\.library\.path=(.*?[\\/]natives)(?=["\s]|$)/i.exec(String(commandLine || ''));
  if (!m) return null;
  for (const part of m[1].split(p === path.win32 ? ';' : ':')) {
    const rel = p.relative(instancesDir, part);
    const bits = rel.split(/[\\/]/);
    if (bits.length === 2 && bits[0] && bits[0] !== '..' && !p.isAbsolute(rel) && bits[1].toLowerCase() === 'natives') return bits[0];
  }
  return null;
}

// ------------------------------------------------------------ Linux: /proc
function linuxBoot() {
  try {
    const m = /^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8'));
    return m ? Number(m[1]) * 1000 : 0;
  } catch {
    return 0;
  }
}

// the fields of /proc/<pid>/stat after the program's name (which may have spaces)
function statFields(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return s.slice(s.lastIndexOf(')') + 2).split(' ');
  } catch {
    return null;
  }
}

const TICK = 100; // USER_HZ: 100 on every Linux Havi Hub runs on

function linuxGames(instancesDir) {
  const boot = linuxBoot();
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync('/proc');
  } catch {
    return out;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    let args;
    try {
      args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    } catch {
      continue; // another user's, or it just ended
    }
    if (!args.length || !/^javaw?$/.test(path.basename(args[0]))) continue;
    const arg = args.find((a) => a.startsWith('-Djava.library.path='));
    const id = arg && profileOf(arg, instancesDir, path.posix);
    if (!id) continue;
    const f = statFields(pid);
    // (field 22 of stat, the start in ticks after boot: index 19 here)
    out.push({ pid, id, started: f && boot ? boot + (Number(f[19]) / TICK) * 1000 : 0 });
  }
  return out;
}

// CPU time used so far, in ms (null: gone)
function linuxCpu(pid) {
  const f = statFields(pid);
  return f ? ((Number(f[11]) + Number(f[12])) / TICK) * 1000 : null;
}

// What it has written so far, to compare with later; null when that can't be
// told, or a thread of it is waiting for the disk right now
function linuxDisk(pid) {
  try {
    for (const task of fs.readdirSync(`/proc/${pid}/task`)) {
      const s = fs.readFileSync(`/proc/${pid}/task/${task}/stat`, 'utf8');
      if (s[s.lastIndexOf(')') + 2] === 'D') return null;
    }
    const io = fs.readFileSync(`/proc/${pid}/io`, 'utf8');
    // (what it asked to write, and what it wrote through memory)
    const m = [/^wchar: (\d+)$/m.exec(io), /^write_bytes: (\d+)$/m.exec(io)];
    return m[0] && m[1] ? `${m[0][1]} ${m[1][1]}` : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ Windows
const WINDOWS_JAVAS =
  "Get-CimInstance Win32_Process -Filter \"Name='java.exe' OR Name='javaw.exe'\" | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId, $_.CreationDate.ToUniversalTime().ToString('o'), ($_.KernelModeTime + $_.UserModeTime), $_.CommandLine }";
const windowsQuery = async (run) => (await powershell(WINDOWS_JAVAS, { run })) || '';

async function windowsGames(instancesDir, { run, javas: open = () => winProcs.javas() } = {}) {
  // (PowerShell takes seconds, and before a game everything waits for it: not
  // when no Java at all is open)
  if ((await open()) === 0) return [];
  const out = [];
  for (const line of (await windowsQuery(run)).split(/\r?\n/)) {
    const m = /^(\d+)\|([^|]*)\|(\d*)\|(.*)$/.exec(line.trim());
    if (!m) continue;
    const id = profileOf(m[4], instancesDir, path.win32);
    if (id) out.push({ pid: Number(m[1]), id, started: Date.parse(m[2]) || 0 });
  }
  return out;
}

// Whether an engine is open on a data folder (null: Windows didn't say)
async function windowsEngineOn(dataDir, { run } = {}) {
  const out = await powershell("Get-CimInstance Win32_Process -Filter \"CommandLine LIKE '%--launch%'\" | ForEach-Object { $_.CommandLine }", { run });
  return out === null ? null : out.split(/\r?\n/).some((l) => l.toLowerCase().includes(path.win32.resolve(dataDir).toLowerCase()));
}

async function windowsCpu(pid) {
  const s = await winProcs.sample(pid);
  if (s) return s.cpu * 10;
  for (const line of (await windowsQuery()).split(/\r?\n/)) {
    const m = /^(\d+)\|[^|]*\|(\d*)\|/.exec(line.trim());
    // (100-nanosecond units)
    if (m && Number(m[1]) === pid) return Number(m[2] || 0) / 10000;
  }
  return null;
}

const system = {
  games: (instancesDir) => (process.platform === 'win32' ? windowsGames(instancesDir) : Promise.resolve(linuxGames(instancesDir))),
  cpu: (pid) => (process.platform === 'win32' ? windowsCpu(pid) : Promise.resolve(linuxCpu(pid))),
  disk: async (pid) => (process.platform === 'linux' ? linuxDisk(pid) : null),
  // (it already ran its shutdown and is stuck in it: asking again does nothing)
  kill: (pid) => {
    if (process.platform === 'win32') execFile(sysExe('taskkill.exe'), ['/pid', String(pid), '/F'], { windowsHide: true }, () => {});
    else process.kill(pid, 'SIGKILL');
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

// When the game quit and went quiet (its log's last change), or null: it
// is being played, or its log isn't this run's
// (the game folder is the game's: read without following links, util/gamefs.js)
async function quitAt(gameDir, started) {
  const log = path.join(gameDir, 'logs', 'latest.log');
  const o = await gamefs.openRead(gameDir, log).catch(() => null);
  if (!o) return null;
  try {
    const { size, mtimeMs } = o.st;
    if (mtimeMs < started) return null;
    const len = Math.min(size, 64 * 1024);
    const buf = Buffer.alloc(len);
    const { bytesRead } = await o.fh.read(buf, 0, len, size - len);
    return quitIn(buf.toString('utf8', 0, bytesRead), mtimeMs) ? mtimeMs : null;
  } catch {
    return null;
  } finally {
    await o.fh.close().catch(() => {});
  }
}

// The hung games, closed. instancesDir: the profiles' folder; gameDir(id):
// a profile's game folder; skip(id): one not to touch.
// Returns [{ id, pid }] of the ones closed.
async function closeHungGames({ instancesDir, gameDir, grace = GRACE_WATCH, skip = () => false, sys = system } = {}) {
  if (!instancesDir) return [];
  const closed = [];
  const games = await sys.games(instancesDir).catch(() => []);
  for (const g of games) {
    if (skip(g.id)) continue;
    const dir = await Promise.resolve(gameDir(g.id)).catch(() => null);
    if (!dir) continue;
    const at = await quitAt(dir, g.started - 2000);
    if (at === null) continue;
    const quiet = sys.now() - at;
    if (quiet < Math.min(grace, QUIET)) continue;
    // before its whole wait: only one that is seen to write nothing
    const early = quiet < grace;
    const written = early ? await sys.disk(g.pid) : null;
    if (early && written === null) continue;
    const before = await sys.cpu(g.pid);
    if (before === null) continue;
    await sys.wait(SAMPLE_MS);
    const after = await sys.cpu(g.pid);
    if (after === null || (after - before) / SAMPLE_MS >= IDLE_SHARE) continue;
    if (early && (await sys.disk(g.pid)) !== written) continue;
    // (the log is looked at again: a game it went on writing to is not hung)
    if ((await quitAt(dir, g.started - 2000)) !== at) continue;
    try {
      sys.kill(g.pid);
      closed.push({ id: g.id, pid: g.pid });
    } catch {
      /* it ended by itself, or isn't ours to end */
    }
  }
  return closed;
}

// The games open in a profiles' folder: [{ id, pid, started }], without the
// ones the player already quit (they are closing, or hung)
async function openGames({ instancesDir, gameDir, sys = system } = {}) {
  const out = [];
  if (!instancesDir) return out;
  for (const g of await sys.games(instancesDir).catch(() => [])) {
    if (out.some((o) => o.id === g.id)) continue;
    const dir = await Promise.resolve(gameDir(g.id)).catch(() => null);
    if (dir && (await quitAt(dir, g.started - 2000)) === null) out.push(g);
  }
  return out;
}

// The command line of every Java open, and on Linux the folder it works in
// (the game folder, whichever launcher opened it): [[text, folder]]
async function javas() {
  if (process.platform === 'win32') return (await windowsQuery()).split(/\r?\n/).map((l) => [l.trim().split('|').slice(3).join('|'), '']);
  const out = [];
  for (const pid of await fsp.readdir('/proc').catch(() => [])) {
    if (!/^\d+$/.test(pid)) continue;
    const args = (await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0').filter(Boolean);
    if (args.length && /^javaw?$/.test(path.basename(args[0]))) out.push([args.join(' '), await fsp.readlink(`/proc/${pid}/cwd`).catch(() => '')]);
  }
  return out;
}

// Whether a command line names one of these folders, or something in it
// ("…/Vida/natives" is of "…/Vida", "…/Vida 2/natives" is not)
function namesFolder(text, dirs, p = path) {
  const win = p === path.win32;
  const t = win ? text.replaceAll('/', '\\').toLowerCase() : text;
  return dirs.some((dir) => {
    const d = win ? p.resolve(dir).toLowerCase() : p.resolve(dir);
    for (let at = t.indexOf(d); at >= 0; at = t.indexOf(d, at + 1)) {
      const next = t[at + d.length];
      if (next === undefined || next === p.sep || next === '"' || next === p.delimiter || /^ -/.test(t.slice(at + d.length))) return true;
    }
    return false;
  });
}

// A game (from any launcher) open on one of these folders
async function gameOpenIn(dirs) {
  return (await javas()).some(([text, cwd]) => namesFolder(text, dirs) || (cwd && namesFolder(cwd, dirs)));
}

// every game's Java in a profiles' folder: [{ id, pid, started }]
const gamesIn = (instancesDir) => system.games(instancesDir);

module.exports = { closeHungGames, openGames, gamesIn, gameOpenIn, profileOf, quitAt, windowsEngineOn, GRACE_WATCH, GRACE_PLAY, forTests: { quitAt, linuxGames, linuxDisk, windowsGames, namesFolder } };
