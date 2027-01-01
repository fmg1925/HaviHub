// The bug report of the sidebar (src/shared/bugreport.js): the GitHub link
// fills the repository's bug form and the Discord text fits one message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { issueUrl, discordText, DISCORD_HEADER, DISCORD_MAX, INSTALL } = require('../src/shared/bugreport.js');

const report = {
  title: 'El juego se cierra',
  what: 'Al entrar a un mundo se cierra sin aviso.',
  steps: '1. Abrir el perfil\n2. Jugar',
  version: '1.0.0',
  install: 'setup',
  os: 'Windows 11 (build 26100)',
  layout: 'modrinth',
  profile: 'PVP (1.21.8 con Fabric)',
  log: 'https://mclo.gs/abc123',
};

test('the GitHub link fills every field of the Spanish form', () => {
  const u = new URL(issueUrl(report, 'es'));
  assert.equal(u.origin + u.pathname, 'https://github.com/havihub/HaviHub/issues/new');
  const q = Object.fromEntries(u.searchParams);
  assert.deepEqual(q, {
    template: 'bug_report.yml',
    title: 'El juego se cierra',
    what: report.what,
    steps: report.steps,
    version: '1.0.0',
    install: 'Instalador de Windows (Setup.exe)',
    os: report.os,
    layout: 'Modrinth',
    profile: report.profile,
    logs: report.log,
  });
});

test('in English it uses the English form and its options', () => {
  const q = new URL(issueUrl({ ...report, install: 'appimage', layout: 'curseforge' }, 'en')).searchParams;
  assert.equal(q.get('template'), 'bug_report_en.yml');
  assert.equal(q.get('install'), 'Linux AppImage');
  assert.equal(q.get('layout'), 'CurseForge');
  const pt = new URL(issueUrl({ ...report, install: 'deb' }, 'pt')).searchParams;
  assert.deepEqual([pt.get('template'), pt.get('install')], ['bug_report_pt.yml', 'Pacote .deb do Linux']);
});

test('empty fields are left out of the link', () => {
  const q = new URL(issueUrl({ title: 'x', what: 'y', install: '' }, 'es')).searchParams;
  assert.deepEqual([...q.keys()], ['template', 'title', 'what']);
});

// the dropdown is filled only when the text is exactly one of its options
test('the install options match the GitHub forms word for word', () => {
  const root = path.join(__dirname, '..');
  const forms = ['bug_report.yml', 'bug_report_en.yml', 'bug_report_pt.yml'].map((f) => fs.readFileSync(path.join(root, '.github/ISSUE_TEMPLATE', f), 'utf8'));
  for (const [es, en, pt] of Object.values(INSTALL)) {
    assert.ok(forms[0].includes(`- ${es}\n`), es);
    assert.ok(forms[1].includes(`- ${en}\n`), en);
    assert.ok(forms[2].includes(`- ${pt}\n`), pt);
  }
  for (const id of ['what', 'steps', 'version', 'install', 'os', 'layout', 'profile', 'logs']) {
    for (const f of forms) assert.ok(f.includes(`id: ${id}\n`), id);
  }
});

test('the Discord text starts with the fixed header and has the details', () => {
  const text = discordText(report, 'es');
  assert.ok(text.startsWith(`${DISCORD_HEADER}\n`));
  assert.match(text, /## El juego se cierra/);
  assert.match(text, /\*\*Instalación:\*\* Instalador de Windows \(Setup\.exe\)/);
  assert.match(text, /\*\*Log:\*\* https:\/\/mclo\.gs\/abc123/);
  assert.ok(discordText(report, 'en').startsWith(`${DISCORD_HEADER}\n`));
});

test('a long report still fits one Discord message and keeps its details', () => {
  const text = discordText({ ...report, what: 'a'.repeat(3000), steps: 'b'.repeat(1500) }, 'es');
  assert.ok(text.length <= DISCORD_MAX, String(text.length));
  assert.ok(text.startsWith(DISCORD_HEADER));
  assert.match(text, /\*\*Log:\*\* https:\/\/mclo\.gs\/abc123$/);
  assert.match(text, /a…/);
});
