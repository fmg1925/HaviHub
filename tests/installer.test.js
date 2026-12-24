// The Windows installer's additions (build/installer.nsh), as text: they are
// compiled only when a release is built.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8').replace(/\r\n/g, '\n');
const code = text.replace(/^\s*;.*$/gm, '');

test("the installer runs Windows' own programs by their full path", () => {
  assert.ok(code.includes('/C $SYSDIR\\tasklist.exe ') && code.includes('/C $SYSDIR\\taskkill.exe '));
  for (const [, before] of code.matchAll(/(.{0,8})\b(?:tasklist|taskkill|findstr|cmd)(?:\.exe)?\b/g)) assert.ok(before.endsWith('$SYSDIR\\'), before);
  // (a quote right after /C changes how the whole line is read)
  assert.doesNotMatch(code, /\/C "/);
});

test("the uninstaller reads both kinds of a profile's container name whole", () => {
  const name = `HaviHub.GameSandbox.${'0'.repeat(16)}`;
  const kind = '.NoWeb';
  assert.ok(code.includes(`StrCpy $R2 $R1 ${kind.length} ${name.length}\n      \${if} $R2 == "${kind}"\n        StrCpy $R1 $R1 ${name.length + kind.length}\n      \${else}\n        StrCpy $R1 $R1 ${name.length}\n      \${endIf}`));
  // the names the helper writes
  const helper = fs.readFileSync(path.join(__dirname, '..', 'build', 'helper', 'havihub-sandbox.c'), 'utf8');
  assert.ok(helper.includes(`L"%ls.%016llx${kind}"`));
});

test('every block of the installer is closed', () => {
  const count = (re) => (code.match(re) || []).length;
  assert.equal(count(/\$\{if(?:Not)?\}/gi), count(/\$\{endif\}/gi));
  assert.equal(count(/^!macro /gm), count(/^!macroend/gm));
});
