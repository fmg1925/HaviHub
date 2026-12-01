// Small things several API methods use: the system's file dialogs, the trash,
// and turning what the page sends (bytes, data: URLs) into Buffers.
const { dialog, shell, nativeImage } = require('electron');
const state = require('./state');

const trash = (p) => shell.trashItem(p);

async function pickFiles(opts = {}) {
  const r = await dialog.showOpenDialog(state.win, {
    properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
    filters: opts.filters,
    title: opts.title,
  });
  return r.canceled ? [] : r.filePaths;
}

async function saveDialog(opts = {}) {
  const r = await dialog.showSaveDialog(state.win, { defaultPath: opts.defaultPath, filters: opts.filters, title: opts.title });
  return r.canceled ? '' : r.filePath;
}

// a PNG as raw pixels (to tell whether two skins are the same picture)
function decodePng(buf) {
  try {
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
  if (typeof bytes === 'string' && bytes.startsWith('data:')) return Buffer.from(bytes.split(',')[1], 'base64');
  if (bytes instanceof ArrayBuffer) return Buffer.from(new Uint8Array(bytes));
  return Buffer.from(bytes);
}

module.exports = { trash, pickFiles, saveDialog, decodePng, toBuffer };
