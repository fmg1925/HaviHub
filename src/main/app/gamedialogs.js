// Linux: the "save as" and "open" of a mod, with the desktop's own dialog. The
// part of the sandbox that is outside it asks here (../sandbox.js DIALOG_SH):
// <sandbox>/saves/ask/<id>.req, with four lines (save|open, the folder it begins
// in, the name, its ending). Havi Hub says it is seeing to it (.on, with its
// process), shows the dialog and answers with the path chosen, or nothing (.ans).
// The game can't write there: what it said was checked by that part, and what is
// chosen goes back to it, not to the game. On Windows, the sandbox's helper does
// it by itself (build/helper/havihub-sandbox.c askWhere).
const { dialog, app } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { KINDS } = require('../../shared/exportkinds');

const REQ = /^([0-9a-f]{16})\.req$/;
const askDir = () => path.join(app.getPath('userData'), 'sandbox', 'saves', 'ask');
let watcher = null;
let timer = null;
let showing = false;

async function put(file, text) {
  await fsp.writeFile(`${file}.tmp`, text, { mode: 0o600 });
  await fsp.rename(`${file}.tmp`, file);
}

async function see(name) {
  const m = REQ.exec(name);
  if (!m || showing) return;
  const file = path.join(askDir(), name);
  const st = await fsp.lstat(file).catch(() => null);
  if (!st || !st.isFile() || st.size > 8192 || showing) return;
  showing = true;
  try {
    const [kind, dir, leaf, ext] = (await fsp.readFile(file, 'utf8')).split('\n');
    await fsp.rm(file, { force: true });
    if (!['save', 'open'].includes(kind) || !path.isAbsolute(dir || '') || path.basename(leaf || '') !== (leaf || '')) return;
    if (kind === 'save' && !KINDS.includes(ext)) return;
    const at = file.slice(0, -4);
    await put(`${at}.on`, String(process.pid));
    let to = '';
    try {
      if (kind === 'save') to = (await dialog.showSaveDialog({ defaultPath: path.join(dir, leaf), filters: [{ name: `*.${ext}`, extensions: [ext] }], properties: ['showOverwriteConfirmation', 'createDirectory'] })).filePath || '';
      else to = (await dialog.showOpenDialog({ defaultPath: `${dir}${path.sep}`, filters: [{ name: 'Minecraft', extensions: KINDS }], properties: ['openFile'] })).filePaths[0] || '';
    } finally {
      await put(`${at}.ans`, `${/[\r\n]/.test(to) ? '' : to}\n`);
    }
  } finally {
    showing = false;
  }
}

async function start() {
  if (process.platform !== 'linux' || watcher || timer) return;
  const dir = askDir();
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  for (const n of await fsp.readdir(dir).catch(() => [])) await fsp.rm(path.join(dir, n), { force: true }).catch(() => {});
  const seen = (n) => see(n).catch((e) => console.error('game dialogs', e.message));
  try {
    watcher = fs.watch(dir, { persistent: false }, (_e, n) => n && REQ.test(String(n)) && seen(String(n)));
  } catch {
    watcher = null; // (the look every second is enough)
  }
  timer = setInterval(async () => {
    for (const n of await fsp.readdir(dir).catch(() => [])) if (REQ.test(n)) await seen(n);
  }, 1000);
  timer.unref();
}

function stop() {
  if (watcher) watcher.close();
  clearInterval(timer);
  watcher = null;
  timer = null;
}

module.exports = { start, stop };
