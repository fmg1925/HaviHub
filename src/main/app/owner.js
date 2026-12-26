// Who works on Havi Hub's data. The profiles, the accounts and the settings
// are read and written by one process: the window, or the terminal (src/cli)
// when the window is not open. <settings>/owner.lock says which one; the
// others ask it for things through a socket (desk.js).
//
// A lock is old when its process is gone: its pid is free, or another program
// has it since (the time it started tells). Two processes may find an old one
// at once, so it is never just deleted: it is moved away and looked at again,
// and one that turns out to be new is put back.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');

const lockFile = (dir) => path.join(dir, 'owner.lock');
const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// when a process started, in the system's own count; '' when there is none
function startOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return fields[0] === 'Z' ? '' : fields[19]; // (ended, only not collected yet)
  } catch {
    return '';
  }
}

// An owner that was stopped (Ctrl+Z in its terminal) goes on
function goOn(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    if (stat[stat.lastIndexOf(')') + 2] === 'T') process.kill(pid, 'SIGCONT');
  } catch {
    /* it has ended */
  }
}

async function read(file) {
  let text;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  let owner = null;
  try {
    owner = JSON.parse(text);
  } catch {
    /* nothing in it: nobody's */
  }
  const alive = Boolean(owner && Number.isInteger(owner.pid) && owner.started && startOf(owner.pid) === owner.started);
  return { text, owner, alive };
}

async function ownerOf(dir) {
  const now = await read(lockFile(dir));
  return now && now.alive ? { pid: now.owner.pid, kind: now.owner.kind, version: now.owner.version } : null;
}

// The whole file at once, and only where there is none
async function put(tmp, file, text) {
  try {
    await fsp.link(tmp, file);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(e.code)) throw e;
  }
  // (a disk with no hard links)
  try {
    await fsp.writeFile(file, text, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}

async function own(dir, kind) {
  const file = lockFile(dir);
  const text = JSON.stringify({ pid: process.pid, started: startOf(process.pid), kind, version: VERSION, id: crypto.randomUUID() });
  const aside = () => path.join(dir, `owner.lock.${crypto.randomUUID()}`);
  const tmp = aside();
  await fsp.writeFile(tmp, text, { flag: 'wx', mode: 0o600 });
  try {
    for (;;) {
      if (await put(tmp, file, text)) {
        // (one that was looking at the old lock may just have moved this one)
        await wait(50);
        const now = await read(file);
        if (now && now.text === text) return { owned: true, release: () => release(file, text) };
        continue;
      }
      let now = await read(file);
      if (now && !now.owner) {
        await wait(100); // (where there are no hard links: still being written)
        now = await read(file);
      }
      if (!now) continue;
      if (now.alive) return { owned: false, owner: { pid: now.owner.pid, kind: now.owner.kind, version: now.owner.version } };
      const moved = aside();
      try {
        await fsp.rename(file, moved);
      } catch (e) {
        if (e.code === 'ENOENT') continue; // another one was first
        throw e;
      }
      const was = await read(moved);
      if (was && was.text !== now.text && was.alive) await put(moved, file, was.text);
      await fsp.rm(moved, { force: true });
    }
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

// (as the process ends too: nothing here may wait)
function release(file, text) {
  try {
    if (fs.readFileSync(file, 'utf8') === text) fs.unlinkSync(file);
  } catch {
    /* gone already */
  }
}

// A window of a version from before this: it has no lock, but Chromium keeps a
// socket for the one copy that is open. Left behind by a crash, nobody answers.
function oldWindowOpen(dir) {
  return new Promise((resolve) => {
    const s = net.connect(path.join(dir, 'SingletonSocket'));
    const done = (open) => {
      s.destroy();
      resolve(open);
    };
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}

module.exports = { own, ownerOf, oldWindowOpen, startOf, goOn };
