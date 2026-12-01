// Linux: keep ~/.local/share/applications/havihub.desktop pointing at this
// copy (the AppImage can be moved), unless the user turned it off or a
// package (.deb) already put Havi Hub in the menu.
const { app } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { installUserMenuEntry, userMenuEntryState } = require('../prism/shortcuts');
const state = require('./state');
const env = require('./env');
const { selfCommand } = require('./system');

async function syncLinuxMenu(force = false) {
  if (process.platform !== 'linux' || (!app.isPackaged && !force)) return null;
  if (!force && state.config.get().linuxMenu === false) return null;
  const st = await userMenuEntryState();
  if (!force && !process.env.APPIMAGE && st.system) return st; // installed from a package
  const { exe, preArgs } = selfCommand();
  const iconPng = await fsp.readFile(path.join(env.RENDERER_DIR, 'static', 'icon.png')).catch(() => null);
  await installUserMenuEntry({ exe, preArgs, iconPng });
  return { supported: true, appImage: Boolean(process.env.APPIMAGE), ...(await userMenuEntryState()), enabled: true };
}

module.exports = { syncLinuxMenu };
