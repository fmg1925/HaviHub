// A game in full screen doesn't show Havi Hub: the desktop says it too, and a
// click brings Havi Hub to the front. Not when the person is looking at it.
// text(spanish): { title, body }
const { Notification } = require('electron');
const state = require('./state');

function headsUp(text) {
  try {
    if (!Notification.isSupported() || (state.win && !state.win.isDestroyed() && state.win.isFocused())) return;
    const n = new Notification(text(require('./tray').uiSpanish()));
    n.on('click', () => {
      if (state.win && !state.win.isDestroyed()) {
        state.win.show();
        state.win.focus();
      }
    });
    n.show();
  } catch {
    /* only a heads-up */
  }
}

module.exports = { headsUp };
