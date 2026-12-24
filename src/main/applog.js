// Havi Hub's own log: what its main process says (console.log/warn/error),
// errors of its page and anything that goes wrong without being caught. In
// <userData>/logs/havihub.log; each start moves the last one to
// havihub-1.log (and that one to havihub-2.log), so the start that went
// wrong is still there after a restart. Goes in the diagnostic ZIP
// (diagnostics.js), where private details are covered.
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

const KEEP = 3; // havihub.log, havihub-1.log, havihub-2.log
const MAX_BYTES = 4 * 1024 * 1024; // past this, one session stops writing (a loop of errors)
let dir = '';
let fd = null;
let written = 0;

const pad = (n, w = 2) => String(n).padStart(w, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function write(level, args) {
  if (fd === null) return;
  let text;
  try {
    text = util.format(...args);
  } catch {
    text = args.map(String).join(' ');
  }
  const line = `[${stamp()}] [${level}] ${text}\n`;
  if (written + line.length > MAX_BYTES) {
    if (written < MAX_BYTES) {
      try {
        fs.writeSync(fd, `[${stamp()}] [WARN] (log full for this session)\n`);
      } catch {
        /* nothing to do */
      }
      written = MAX_BYTES;
    }
    return;
  }
  try {
    fs.writeSync(fd, line);
    written += line.length;
  } catch {
    /* a log must never break the app */
  }
}

// logDir: where the files go. Wraps the console so everything already
// printed with it lands in the file too.
function install(logDir, { version = '' } = {}) {
  if (fd !== null) return;
  dir = logDir;
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (let i = KEEP - 1; i >= 1; i--) {
      const from = path.join(dir, i === 1 ? 'havihub.log' : `havihub-${i - 1}.log`);
      if (fs.existsSync(from)) fs.renameSync(from, path.join(dir, `havihub-${i}.log`));
    }
    fd = fs.openSync(path.join(dir, 'havihub.log'), 'w', 0o600);
  } catch {
    fd = null;
    return;
  }
  for (const [name, level] of [
    ['log', 'INFO'],
    ['info', 'INFO'],
    ['warn', 'WARN'],
    ['error', 'ERROR'],
  ]) {
    const orig = console[name].bind(console);
    console[name] = (...args) => {
      write(level, args);
      orig(...args);
    };
  }
  process.on('uncaughtException', (e) => write('ERROR', ['Uncaught:', e]));
  process.on('unhandledRejection', (e) => write('ERROR', ['Unhandled rejection:', e]));
  write('INFO', [`Havi Hub ${version} · ${process.platform} ${process.arch} · Electron ${process.versions.electron}`]);
}

// the page's warnings and errors, and a page that died (window.js)
function watchPage(webContents) {
  webContents.on('console-message', (...a) => {
    // Electron 35+: one event object; older: (event, level, message, line, sourceId)
    const e = a[0] && typeof a[0] === 'object' && 'message' in a[0] ? a[0] : { level: a[1], message: a[2], lineNumber: a[3], sourceId: a[4] };
    const lvl = typeof e.level === 'string' ? e.level : ['debug', 'info', 'warning', 'error'][e.level] || 'info';
    if (lvl !== 'warning' && lvl !== 'error') return;
    const where = e.sourceId ? ` (${String(e.sourceId).split('/').pop()}:${e.lineNumber || 0})` : '';
    write(lvl === 'error' ? 'ERROR' : 'WARN', [`[page] ${e.message}${where}`]);
  });
  webContents.on('render-process-gone', (_e, details) => write('ERROR', [`[page] gone: ${details && details.reason} (code ${details && details.exitCode})`]));
}

function logDir() {
  return dir;
}

module.exports = { install, watchPage, logDir, write };
