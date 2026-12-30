// What the web pages shown inside Havi Hub may do: YouTube's player (and the
// frames its ads bring), the social networks and CurseForge's site.
//   - havihub:// (the page's files and the person's pictures) answers only to
//     Havi Hub's own page;
//   - no permission but full screen for a video;
//   - the browser opens only just after a click or a key;
//   - no download: a "Save as" over Havi Hub's window, with the name the page
//     likes, would look like Havi Hub's own (an update, say).
const OWN = 'havihub://app/';
const own = (url) => String(url || '').startsWith(OWN);

// details of webRequest.onBeforeRequest: whether it may be answered.
// windowId: Havi Hub's window (its webContents)
function mayAsk(d, windowId) {
  // (the window's own page: where it may go is decided by will-navigate, window.js)
  if (d.resourceType === 'mainFrame') return true;
  try {
    // (a frame that is already gone: no)
    if (!d.frame) return false;
    if (own(d.frame.url)) return true;
    // The window's page while it opens: its first requests (its script, its
    // styles) can come before Electron says where the frame is now, and refused
    // they would leave the window blank. Only the window itself, which never
    // goes to another page: what is shown inside it is in frames under that
    // one, or in a webview with an id of its own.
    return windowId !== undefined && d.webContentsId === windowId && d.frame.parent === null;
  } catch {
    return false;
  }
}

// The page copies text by itself: 'clipboard-sanitized-write' just after a
// click, and 'clipboard-read' (Electron's name for "any use of it") later
const OWN_PERMISSIONS = ['clipboard-sanitized-write', 'clipboard-read'];
function allowed(permission, { requestingUrl, isMainFrame } = {}) {
  if (permission === 'fullscreen') return true;
  return OWN_PERMISSIONS.includes(permission) && isMainFrame === true && own(requestingUrl);
}

// every session with web pages in it; before its first page
// ownDownloads: the session's downloads are looked at elsewhere (curseforge-site.js)
function guardSession(ses, { ownDownloads = false } = {}) {
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(allowed(permission, details)));
  ses.setPermissionCheckHandler((_wc, permission, _origin, details) => allowed(permission, details));
  ses.setDevicePermissionHandler(() => false);
  // (what Havi Hub's own page saves: the colors of a theme)
  if (!ownDownloads) ses.on('will-download', (e, item) => item.getURL().startsWith(`blob:${OWN}`) || e.preventDefault());
}

// (one listener of each kind per session: this must stay the only onBeforeRequest of the default one)
function guardFiles(ses, windowId = () => undefined) {
  ses.webRequest.onBeforeRequest({ urls: ['havihub://*/*'] }, (d, cb) => cb({ cancel: !mayAsk(d, windowId()) }));
}

// Whether the person clicked or pressed a key in this page (any of its frames)
// a moment ago; each one counts once. (navigator.userActivation doesn't reach here,
// and a link of Havi Hub's own page has no referrer to know it by.)
const RECENT = 2000;
function clicks(contents, now = Date.now) {
  let last = -Infinity;
  contents.on('before-mouse-event', (_e, m) => (m.type === 'mouseDown' || m.type === 'mouseUp') && (last = now()));
  contents.on('before-input-event', (_e, i) => i.type === 'keyDown' && (last = now()));
  // (a finger on the screen: Electron tells of it only here, and not inside other frames)
  contents.on('input-event', (_e, i) => ['touchEnd', 'gestureTap'].includes(i.type) && (last = now()));
  return () => {
    const ok = now() - last < RECENT;
    last = -Infinity;
    return ok;
  };
}

module.exports = { mayAsk, allowed, guardSession, guardFiles, clicks };
