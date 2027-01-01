// The build's version number (scripts/version.cjs) and a theme chosen during a
// season winning over the season's colors (src/shared/seasons.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { appVersion, tagVersion, parse, notesOf } = require('../scripts/version.cjs');
const { seasonColorsOn } = require('../src/shared/seasons.js');
const pkg = require('../package.json');

test('version: MAJOR.MINOR from package.json, PATCH counted from git', () => {
  const [major, minor, patch] = parse(pkg.version);
  assert.equal(appVersion({ env: {}, gitPatch: () => 0 }), pkg.version);
  assert.equal(appVersion({ env: {}, gitPatch: () => 12 }), `${major}.${minor}.${patch + 12}`);
  // without git, package.json's as it is
  assert.equal(appVersion({ env: {}, gitPatch: () => null }), pkg.version);
});

test('version: a tag build takes the tag', () => {
  assert.equal(tagVersion({ GITHUB_REF: 'refs/tags/v2.3.4' }), '2.3.4');
  assert.equal(tagVersion({ GITHUB_REF: 'refs/heads/main' }), '');
  assert.equal(tagVersion({ GITHUB_REF: 'refs/tags/v2.3' }), '');
  assert.equal(appVersion({ env: { GITHUB_REF: 'refs/tags/v9.8.7' }, gitPatch: () => 5 }), '9.8.7');
});

test('version: this checkout counts its own commits', () => {
  // whatever git says here, the result is a plain MAJOR.MINOR.PATCH at least as high as package.json's
  const v = parse(appVersion({ env: {} }));
  const base = parse(pkg.version);
  assert.ok(v, 'a MAJOR.MINOR.PATCH number');
  assert.deepEqual(v.slice(0, 2), base.slice(0, 2));
  assert.ok(v[2] >= base[2]);
});

test("release notes: a minor version's are for its first release only", () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hh-notes-'));
  try {
    fs.mkdirSync(path.join(dir, 'docs/releases'), { recursive: true });
    for (const v of ['1.7', '1.7.170', '1.8']) fs.writeFileSync(path.join(dir, 'docs/releases', `${v}.md`), 'notes');
    assert.equal(notesOf('1.7.160', [], dir), 'docs/releases/1.7.md');
    assert.equal(notesOf('1.7.160', ['', 'v1.6.9', 'v1.70.1', 'v1.7.160'], dir), 'docs/releases/1.7.md', 'other minors, or itself built again');
    assert.equal(notesOf('1.7.165', ['v1.7.160'], dir), '', 'the first was out: no notes of its own, none');
    assert.equal(notesOf('1.7.170', ['v1.7.160'], dir), 'docs/releases/1.7.170.md');
    assert.equal(notesOf('1.7.170', [], dir), 'docs/releases/1.7.170.md', 'its own go first');
    assert.equal(notesOf('1.8.0', ['v1.7.160'], dir), 'docs/releases/1.8.md');
    assert.equal(notesOf('1.9.3', ['v1.8.0'], dir), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('season colors: on until a theme is chosen during that same season', () => {
  const dec = new Date(2026, 11, 12);
  assert.equal(seasonColorsOn(dec, 'christmas', {}), true);
  assert.equal(seasonColorsOn(dec, 'christmas', undefined), true);
  assert.equal(seasonColorsOn(dec, 'christmas', { christmas: '2026' }), false);
  // chosen last year: this year's season has its colors again
  assert.equal(seasonColorsOn(dec, 'christmas', { christmas: '2025' }), true);
  // turned back on from Settings
  assert.equal(seasonColorsOn(dec, 'christmas', { christmas: '' }), true);
  // another season's choice doesn't count
  assert.equal(seasonColorsOn(dec, 'christmas', { halloween: '2026' }), true);
  // New Year's week in January belongs to the year it started
  assert.equal(seasonColorsOn(new Date(2027, 0, 1), 'newyear', { newyear: '2026' }), false);
  assert.equal(seasonColorsOn(dec, null, {}), false);
});

test('the scene along the bottom: one opacity for the three seasons, started from the old per-season one', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { AppConfig } = require('../src/main/appconfig');
  const load = async (saved) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-backdrop-'));
    if (saved) fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(saved));
    const cfg = new AppConfig(dir);
    await cfg.load();
    fs.rmSync(dir, { recursive: true, force: true });
    return cfg.get().seasonBackdropOpacity;
  };
  assert.equal(await load(null), 40);
  assert.equal(await load({ backdropOpacity: { christmas: 40, halloween: 40, newyear: 40 } }), 40);
  // one season was changed: that value is kept for all three
  assert.equal(await load({ backdropOpacity: { christmas: 40, halloween: 15, newyear: 40 } }), 15);
  assert.equal(await load({ backdropOpacity: { christmas: 0 } }), 0);
  // the new setting, once there, wins
  assert.equal(await load({ seasonBackdropOpacity: 70, backdropOpacity: { halloween: 15 } }), 70);
});
