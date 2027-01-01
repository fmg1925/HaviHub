// Havikun's channels (social.js): whether they may load on their own, the
// window to sign in to a network, and the rules for the networks' own pages
// shown inside the app.
const { app, BrowserWindow, session, shell } = require('electron');
const path = require('node:path');
const { isSocialEmbed, SOCIALS } = require('../../shared/socials');
const state = require('./state');
const env = require('./env');
const events = require('./events');
const { clicks } = require('./web-guard');

// Havikun's channels on the Home page load on their own only once the person
// said so in Ajustes → Privacidad (a new installation gets "only when opened"
// from the welcome; someone updating from a version that never asked gets a
// dialog, App.jsx). Until then, or while they are hidden, nothing connects to
// them.
function socialAutoload() {
  const p = state.config && state.config.get().privacy;
  return Boolean(p && !p.socialHidden && p.socialAsked === true && p.socialAutoload !== false);
}

// Signing in to a network (X shows its posts only to people signed in): its own
// page, in a window of Havi Hub that shares its cookies with that network's
// panel and with nothing else. Havi Hub never sees the password.
let socialSignInWindow = null;
// its title says the site it is on, as its own page can't (a look-alike's name shows as it is)
function titleFor(name, url) {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    // not on a site yet
  }
  return `Havi Hub · ${name}${host ? ` — ${host}` : ''}`;
}
function openSocialSignIn(id) {
  const s = SOCIALS.find((x) => x.id === id && x.signIn);
  if (!s) throw new Error('unknown network');
  if (socialSignInWindow && !socialSignInWindow.isDestroyed()) {
    socialSignInWindow.focus();
    return true;
  }
  const ses = session.fromPartition('persist:social');
  const { win } = state;
  const w = new BrowserWindow({
    width: 520,
    height: 760,
    parent: win && !win.isDestroyed() && win.isVisible() ? win : undefined,
    title: `Havi Hub · ${s.name}`,
    icon: path.join(env.RENDERER_DIR, 'static', 'icon.png'),
    backgroundColor: '#0d0d0d',
    autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  socialSignInWindow = w;
  w.removeMenu();
  w.webContents.setUserAgent(app.userAgentFallback.replace(/\s(?:Electron|havi-hub|HaviHub)\/\S+/gi, ''));
  // "sign in with Google/Apple" opens in this same window; anything else stays https
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) setImmediate(() => !w.isDestroyed() && w.loadURL(url));
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (!/^https:\/\//.test(url)) e.preventDefault();
  });
  // (a server's redirect is not a navigation for Electron)
  w.webContents.on('will-redirect', (e) => {
    if (e.isMainFrame && !/^https:\/\//.test(e.url) && !process.env.HAVIHUB_SOCIAL_TEST) e.preventDefault();
  });
  w.on('page-title-updated', (e) => e.preventDefault());
  w.webContents.on('did-navigate', (_e, url) => !w.isDestroyed() && w.setTitle(titleFor(s.name, url)));
  w.on('closed', () => {
    socialSignInWindow = null;
    events.emit('social:signed', id);
  });
  w.loadURL(process.env.HAVIHUB_SOCIAL_TEST ? `${process.env.HAVIHUB_SOCIAL_TEST}/signin` : s.signIn);
  return true;
}

// The only guest pages the app shows are the social networks' own embeddable
// pages (Instagram, X, TikTok). A guest gets no access to the app, stays on
// those hosts, and every link in it opens in the person's browser, when they
// click it (an ad in the page would open whatever it wants by itself).
function guardGuestPages() {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      webPreferences.webSecurity = true;
      webPreferences.allowRunningInsecureContent = false;
      if (!isSocialEmbed(params.src) || params.partition !== 'persist:social') event.preventDefault();
    });
    if (contents.getType() !== 'webview') return;
    // a link inside a network's page (a post, a profile): in the default browser
    const clicked = clicks(contents);
    const outside = (url) => {
      if (!/^https:\/\//i.test(url) || !clicked()) return;
      if (process.env.HAVIHUB_MOCK_NET) (global.__havihubOpened = global.__havihubOpened || []).push(url); // tests: only noted
      else shell.openExternal(url);
    };
    contents.setWindowOpenHandler(({ url }) => {
      outside(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (e, url) => {
      if (isSocialEmbed(url)) return;
      e.preventDefault();
      outside(url);
    });
    // (a server's redirect is not a navigation for Electron)
    contents.on('will-redirect', (e) => {
      if (e.isMainFrame && !isSocialEmbed(e.url)) e.preventDefault();
    });
    // (permissions: web-guard.js, for the whole session)
  });
}

module.exports = { titleFor, socialAutoload, openSocialSignIn, guardGuestPages };
