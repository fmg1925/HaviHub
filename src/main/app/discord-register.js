// Havi Hub as a game Discord knows on this computer. A friend's "Unirse" needs
// it: Discord looks for the program of "discord-<application id>://" to know
// that the game is here, and opens it when it is closed (the way Discord's own
// SDK registers a game). For this person only, and pointing to this copy of
// Havi Hub each time it starts; off with Ajustes → Privacidad.
//   Windows: HKCU\Software\Classes\discord-<id>
//   Linux:   ~/.local/share/applications/discord-<id>.desktop
const { app } = require('electron');
const { selfCommand } = require('./system');
const { installSchemeEntry, removeSchemeEntry } = require('../prism/shortcuts');

async function registerWithDiscord(appId, on) {
  // (the code run as it is, in development or a test, is not a copy to leave registered)
  if (!/^\d{1,24}$/.test(String(appId)) || (!app.isPackaged && !process.env.HAVIHUB_DISCORD_REGISTER)) return;
  const scheme = `discord-${appId}`;
  const { exe, preArgs } = selfCommand();
  if (process.platform === 'linux') {
    if (on) await installSchemeEntry({ scheme, exe, preArgs });
    else await removeSchemeEntry(scheme);
    return;
  }
  if (on) {
    if (!app.setAsDefaultProtocolClient(scheme, exe, preArgs)) throw new Error('not registered');
  } else app.removeAsDefaultProtocolClient(scheme, exe, preArgs);
}

module.exports = { registerWithDiscord };
