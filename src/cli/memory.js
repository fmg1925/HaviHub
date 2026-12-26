// What the terminal remembers from one time to the next: the profile chosen (and when)
// and what was typed. In <settings>/terminal.json, written only by it.
const fs = require('node:fs');
const path = require('node:path');

const LINES = 200;

function openMemory(dir) {
  const file = path.join(dir, 'terminal.json');
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    /* the first time, or damaged: it starts again */
  }
  const strings = (l) => Array.isArray(l) && l.every((x) => typeof x === 'string');
  const memory = {
    profile: typeof saved.profile === 'string' ? saved.profile : '',
    at: Number.isFinite(saved.at) ? saved.at : 0,
    history: strings(saved.history) ? saved.history.slice(-LINES) : [],
    save: () => {
      const { profile, at, history } = memory;
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, `${JSON.stringify({ profile, at, history: history.slice(-LINES) })}\n`, { mode: 0o600 });
        fs.renameSync(tmp, file);
      } catch {
        fs.rmSync(tmp, { force: true }); // (a convenience: a full disk doesn't stop anything)
      }
    },
  };
  return memory;
}

module.exports = { openMemory };
