// What the web pages shown inside Havi Hub may do (src/main/app/web-guard.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mayAsk, allowed, clicks, guardSession } = require('../src/main/app/web-guard');

const OWN = 'havihub://app/index.html';
const VIDEO = 'https://www.youtube.com/embed/abcdefghijk';

test("only Havi Hub's own page is given files", () => {
  assert.equal(mayAsk({ resourceType: 'mainFrame', frame: { url: '' } }), true);
  assert.equal(mayAsk({ resourceType: 'image', frame: { url: OWN } }), true);
  assert.equal(mayAsk({ resourceType: 'xhr', frame: { url: VIDEO } }), false);
  assert.equal(mayAsk({ resourceType: 'subFrame', frame: { url: '' } }), false, 'a frame being made');
  assert.equal(mayAsk({ resourceType: 'xhr', frame: null }), false);
  const gone = {
    get url() {
      throw new Error('Render frame was disposed');
    },
  };
  assert.equal(mayAsk({ resourceType: 'image', frame: gone }), false);
  assert.equal(mayAsk({ resourceType: 'image', frame: { url: 'havihub://application/x' } }), false);
});

test("the window's page is given its script also before Electron knows where it is", () => {
  const top = (url) => ({ url, parent: null });
  const ask = (webContentsId, frame) => mayAsk({ resourceType: 'script', webContentsId, frame }, 1);
  assert.equal(ask(1, top('')), true);
  assert.equal(ask(1, top('about:blank')), true);
  assert.equal(ask(1, { url: '', parent: top(OWN) }), false, 'a video in the page');
  assert.equal(ask(2, top('')), false, 'a webview, or another window');
  assert.equal(ask(1, null), false);
  assert.equal(mayAsk({ resourceType: 'script', webContentsId: 1, frame: top('') }), false, 'no window yet');
});

test('a page gets full screen and nothing else; the own one copies text', () => {
  for (const p of ['openExternal', 'media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'storage-access']) assert.equal(allowed(p, { requestingUrl: VIDEO, isMainFrame: false }), false, p);
  assert.equal(allowed('fullscreen', { requestingUrl: VIDEO, isMainFrame: false }), true);
  for (const p of ['clipboard-read', 'clipboard-sanitized-write']) {
    assert.equal(allowed(p, { requestingUrl: OWN, isMainFrame: true }), true, p);
    assert.equal(allowed(p, { requestingUrl: OWN, isMainFrame: false }), false, p);
    assert.equal(allowed(p, { requestingUrl: 'https://x.example/', isMainFrame: true }), false, p);
  }
  assert.equal(allowed('openExternal', { requestingUrl: OWN, isMainFrame: true }), false);
  assert.equal(allowed('media'), false);
});

test('the browser opens only just after a click, a key or a touch, and once for each', () => {
  const page = new EventEmitter();
  let now = 1e6;
  const clicked = clicks(page, () => now);
  assert.equal(clicked(), false);
  page.emit('before-mouse-event', {}, { type: 'mouseMove' });
  assert.equal(clicked(), false);
  for (const [ev, type] of [
    ['before-mouse-event', 'mouseUp'],
    ['before-input-event', 'keyDown'],
    ['input-event', 'gestureTap'],
  ]) {
    page.emit(ev, {}, { type });
    now += 1500;
    assert.equal(clicked(), true, ev);
    assert.equal(clicked(), false, 'once');
    page.emit(ev, {}, { type });
    now += 2500;
    assert.equal(clicked(), false, 'too late');
  }
});

test('a web page offers no file to save; Havi Hub itself does', () => {
  const make = (opts) => {
    const ses = Object.assign(new EventEmitter(), { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {} });
    guardSession(ses, opts);
    return (url) => {
      let refused = false;
      ses.emit('will-download', { preventDefault: () => (refused = true) }, { getURL: () => url });
      return !refused;
    };
  };
  const saves = make();
  assert.equal(saves('blob:havihub://app/1b2c'), true);
  for (const url of ['blob:https://www.youtube.com/1b2c', 'https://evil.example/HaviHub-Setup.exe', 'data:text/plain,x', 'blob:havihub://application/x', '']) assert.equal(saves(url), false, url);
  assert.equal(make({ ownDownloads: true })('https://mediafilez.forgecdn.net/a.jar'), true, "CurseForge's own window looks at its own");
});
