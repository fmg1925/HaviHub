// A game in full screen doesn't show Havi Hub: the desktop says it too, and a
// click brings Havi Hub to the front. Not when the person is looking at it.
// text(say): { title, body }; say({ es, en, pt }) is the one of Havi Hub's language
const { Notification } = require('electron');
const state = require('./state');

function headsUp(text) {
  try {
    if (!Notification.isSupported() || (state.win && !state.win.isDestroyed() && state.win.isFocused())) return;
    const n = new Notification(text(require('./tray').words));
    // (also from the tray, or put away to give its memory to the game: the page
    // it is made again with still gets the question, events.js)
    n.on('click', () => require('./tray').bringToFront());
    n.show();
  } catch {
    /* only a heads-up */
  }
}

module.exports = { headsUp };
