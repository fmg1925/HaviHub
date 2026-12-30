// Small things several API methods use: the system's file dialogs, the trash,
// and turning what the page sends (bytes, data: URLs) into Buffers.
const path = require('node:path');
const { dialog, shell, nativeImage } = require('electron');
const state = require('./state');
const { headerSize, safeToDecode } = require('../util/image');
const { listDir } = require('../util/fsx');
const { gameDirOf } = require('../prism/instances');
const { UserError } = require('../../shared/usertext');
const { openWith } = require('../util/openpath');

const trash = (p) => shell.trashItem(p);
// an error the person can read when it can't be opened
const openPath = (p) => openWith(shell, p);

// What the person chose in a dialog of this session: the settings that make
// Havi Hub run a program or use a folder for its data take only those, never
// a path the page made up
const picked = new Set();
const remember = (list) => {
  for (const p of list) if (p) picked.add(path.resolve(p));
  return list;
};
const wasPicked = (p) => Boolean(p) && picked.has(path.resolve(String(p)));

async function pickFiles(opts = {}) {
  const r = await dialog.showOpenDialog(state.win, {
    properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
    filters: opts.filters,
    title: opts.title,
  });
  return r.canceled ? [] : remember(r.filePaths);
}

async function pickFolder(opts = {}) {
  const r = await dialog.showOpenDialog(state.win, { properties: ['openDirectory', 'createDirectory'], title: opts.title, defaultPath: opts.defaultPath });
  return r.canceled ? '' : remember(r.filePaths)[0];
}

async function saveDialog(opts = {}) {
  const r = await dialog.showSaveDialog(state.win, { defaultPath: opts.defaultPath, filters: opts.filters, title: opts.title });
  return r.canceled ? '' : r.filePath;
}

// a PNG as raw pixels (to tell whether two skins are the same picture)
function decodePng(buf) {
  try {
    if (!safeToDecode(headerSize(buf))) return null;
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return null;
    const { width, height } = img.getSize();
    return { width, height, data: img.toBitmap() };
  } catch {
    return null;
  }
}

function toBuffer(bytes) {
  if (!bytes) return null;
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes);
  if (typeof bytes === 'string' && bytes.startsWith('data:')) return Buffer.from(bytes.split(',')[1] || '', 'base64');
  if (bytes instanceof ArrayBuffer) return Buffer.from(new Uint8Array(bytes));
  return Buffer.from(bytes);
}

// Copying the worlds of a profile that is being played would leave parts of
// each from different moments. Everything else can be copied meanwhile.
async function refuseOpenWorlds(id) {
  const { launcher, instances } = state.services || {};
  if (!launcher || !launcher.isRunning(id)) return;
  const saves = await listDir(path.join(gameDirOf(await instances.locate(id)), 'saves'));
  if (saves.some((e) => !e.isFile())) throw new UserError('Cierra el juego antes de copiar sus mundos, o hazlo sin ellos.');
}

module.exports = { trash, openPath, pickFiles, pickFolder, wasPicked, saveDialog, decodePng, toBuffer, refuseOpenWorlds };
