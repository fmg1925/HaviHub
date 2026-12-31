// "Detener" ends the game, whatever state it is in. First it is asked to end
// (Linux) or ended (Windows), with everything under it; what is still there a
// moment later is ended by force: a game that hung doesn't answer, and one that
// outlives the engine that opened it would go on with nobody looking after it.
// Only processes seen under it before are touched, and only while they are
// still the same ones (a number is given again to another program).
const fsp = require('node:fs/promises');
const { execFile } = require('node:child_process');
const enginewatch = require('./enginewatch');
const { sysExe } = require('../util/winsys');

const GRACE_MS = 4000; // to end by itself
const LAST_MS = 3000; // to be gone, once forced
const LOOK_MS = 150;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const win = process.platform === 'win32';

// what tells a process from a later one with its number: when it started
async function bornAt(pid) {
  const text = await fsp.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
  const f = text.slice(text.lastIndexOf(')') + 2).split(' ');
  return f[0] && f[0] !== 'Z' ? f[19] : '';
}

// The process and all under it now: [{ pid, born | comm }]
async function family(pid) {
  if (!pid) return [];
  const s = await enginewatch.sample(pid).catch(() => null);
  const list = [{ pid, comm: '' }, ...((s && s.children) || [])];
  if (win) return list;
  return (await Promise.all(list.map(async (p) => ({ pid: p.pid, born: await bornAt(p.pid) })))).filter((p) => p.born);
}

async function left(list) {
  if (!win) return (await Promise.all(list.map(async (p) => ((await bornAt(p.pid)) === p.born ? p : null)))).filter(Boolean);
  return list.filter((p) => {
    try {
      process.kill(p.pid, 0);
      return true;
    } catch (e) {
      return e.code === 'EPERM';
    }
  });
}

function force(p) {
  if (!win) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      /* it just ended */
    }
    return;
  }
  // (with its name, so that another program with that number isn't)
  const names = p.comm === 'java' ? ['java.exe', 'javaw.exe'] : p.comm ? [`${p.comm}.exe`] : ['prismlauncher.exe', 'java.exe', 'javaw.exe'];
  for (const n of names) execFile(sysExe('taskkill.exe'), ['/F', '/FI', `PID eq ${p.pid}`, '/FI', `IMAGENAME eq ${n}`], { windowsHide: true }, () => {});
}

// ask(): how they are asked to end; now(): true when the person insists.
// → whether nothing is left
async function end(list, ask, { now = () => false, grace = GRACE_MS, last = LAST_MS } = {}) {
  ask();
  let rest = list;
  for (const until = Date.now() + grace; rest.length && Date.now() < until && !now(); ) {
    await wait(LOOK_MS);
    rest = await left(rest);
  }
  if (!rest.length) return true;
  rest.forEach(force);
  for (const until = Date.now() + last; rest.length && Date.now() < until; ) {
    await wait(LOOK_MS);
    rest = await left(rest);
  }
  return !rest.length;
}

module.exports = { family, end };
