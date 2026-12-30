// Loaded into every end-to-end test by e2e-all.mjs (node --require): when one
// fails, what was on the page as it gave up waiting for something, and the
// warnings and errors of Havi Hub's own log, which the test deletes with its
// folder. Nothing is said about a test that passes.
/* global document */
const fs = require('node:fs');
const path = require('node:path');

const notes = [];

// the logs, before their folder goes
const realRm = fs.rmSync;
fs.rmSync = function rmSync(dir, opts) {
  if (opts && opts.recursive && fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
    for (const f of fs.readdirSync(dir, { recursive: true })) {
      if (!/(^|[\\/])havihub(-\d)?\.log$/.test(String(f))) continue;
      try {
        const lines = fs.readFileSync(path.join(dir, String(f)), 'utf8').split('\n').filter((l) => /WARN|ERROR/.test(l));
        if (lines.length) notes.push(`(${f})\n${lines.slice(-15).join('\n')}`);
      } catch {
        // gone already
      }
    }
  }
  return realRm.call(this, dir, opts);
};

const { _electron: electron } = require('playwright');
const realLaunch = electron.launch;
electron.launch = async function launch(...a) {
  const app = await realLaunch.apply(this, a);
  const watched = new WeakSet();
  const watch = (page) => {
    if (watched.has(page)) return page;
    watched.add(page);
    const wait = page.waitForSelector;
    page.waitForSelector = async function waitForSelector(sel, ...more) {
      try {
        return await wait.call(this, sel, ...more);
      } catch (e) {
        const seen = await Promise.race([page.evaluate(() => `${document.visibilityState}, ${document.readyState}: ${document.body.innerText.replace(/\s+/g, ' ').slice(0, 500)}`), new Promise((r) => setTimeout(r, 3000, '(the page does not answer)'))]).catch((x) => String(x.message).split('\n')[0]);
        notes.push(`(waiting for ${sel}) ${page.url()} ${seen}`);
        throw e;
      }
    };
    return page;
  };
  const first = app.firstWindow;
  app.firstWindow = async (...x) => watch(await first.apply(app, x));
  return app;
};

process.on('exit', (code) => {
  if (code && notes.length) console.log(`--- why\n${notes.slice(-8).join('\n')}`);
});
