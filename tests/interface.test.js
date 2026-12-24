// Things of the interface's source that have to agree with each other: read
// from the files, the app isn't opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', f), 'utf8');

test('the notice about environment variables goes to the page of Settings that has them', () => {
  const store = read('lib/store.jsx');
  const settings = read('pages/Settings.jsx');
  const notice = store.slice(store.indexOf('const envNotice'));
  const id = /section: '(\w+)'/.exec(notice)[1];
  const page = settings.slice(settings.indexOf(`section === '${id}' ? (`));
  assert.ok(page.slice(0, page.indexOf('</>')).includes('<EnvVarsEditor'), `Ajustes → ${id} has no environment variables`);
  // and it is named as the menu of Settings names it
  const label = new RegExp(`id: '${id}',[^\\n]*t\\('([^']+)'\\)`).exec(settings)[1];
  assert.ok(notice.slice(0, notice.indexOf('navigate(')).includes(`Ajustes → ${label}`));
});
