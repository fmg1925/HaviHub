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

const macro = (name) => code.match(new RegExp(`^!macro ${name}\\b[^\\n]*\\n([\\s\\S]*?)^!macroend`, 'm'))[1];

test("no folder is deleted whole but the program's own, and only with nothing else in it", () => {
  const whole = [...code.matchAll(/RMDir \/r "?([^"\n]+)"?/g)].map((m) => m[1]);
  assert.deepEqual(whole, ['$R5\\${NAME}', '$INSTDIR', '${BASE}\\engine-removing', '${BASE}\\engine-removing']);
  // the one of $INSTDIR: after looking inside
  const remove = macro('customRemoveFiles');
  assert.match(remove, /StrCpy \$R5 "\$INSTDIR"\n\s*!insertmacro havihubLookInside\n\s*\$\{if\} \$R3 == "program"\n[\s\S]*RMDir \/r \$INSTDIR\n\s*\$\{else\}\n[\s\S]*havihubRemoveProgram/);
  assert.deepEqual([...macro('havihubProgramFolders').matchAll(/"([^"]+)"/g)].map((m) => m[1]), ['locales', 'resources']);
});

test('the program is not installed into a folder with something else in it', () => {
  // the folder chosen, and the one of a silent install (/D=…)
  assert.match(macro('customPageAfterChangeDir'), /havihubOldFolder[\s\S]*havihubOwnFolder/);
  const check = macro('customCheckAppRunning');
  assert.match(check, /havihubOwnFolder\n[\s\S]*havihubKeepOthers/);
  // an earlier version's uninstaller, which deletes everything, isn't run there
  assert.match(macro('havihubKeepOthers'), /\$R3 == "others"\n\s*!insertmacro havihubRemoveProgram\n\s*DeleteRegValue SHELL_CONTEXT "\$\{UNINSTALL_REGISTRY_KEY\}" UninstallString/);
});

test("the installer knows every file of the program's folder", (t) => {
  const dist = path.join(__dirname, '..', 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(path.join(dist, 'electron.exe'))) return t.skip("only Windows' Electron has the files");
  const known = new Set([...(macro('havihubProgramFiles') + macro('havihubProgramFolders')).matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  // (electron-builder renames or leaves out these)
  const renamed = new Set(['electron.exe', 'electron_wer.dll', 'version', 'LICENSE']);
  assert.deepEqual(fs.readdirSync(dist).filter((n) => !known.has(n) && !renamed.has(n)), []);
});

test('the wizard: a page that is always shown comes first, so Back never falls off the start', () => {
  const first = macro('customWelcomePage');
  assert.match(first, /!insertmacro MUI_PAGE_WELCOME/);
  // an update by itself (--updated) shows none of them
  assert.match(first, /skipPageIfUpdated[\s\S]*MUI_PAGE_WELCOME/);
  const pages = macro('licensePage');
  assert.deepEqual([...pages.matchAll(/!insertmacro (MUI_PAGE_\w+|skipPageIfUpdated)/g)].map((m) => m[1]), ['MUI_PAGE_LICENSE', 'skipPageIfUpdated', 'MUI_PAGE_LICENSE']);
  assert.match(macro('customPageAfterChangeDir'), /\$\{if\} \$\{isUpdated\}\n\s*Abort/);
});

test('every text of the wizard is in its three languages, and is used', () => {
  const by = new Map();
  for (const [, name, lang] of code.matchAll(/^(?:LangString|\s*LicenseLangString) (\w+) (\d+) /gm)) by.set(name, [...(by.get(name) || []), lang]);
  assert.ok(by.size > 20);
  for (const [name, langs] of by) {
    assert.deepEqual(langs, ['1033', '3082', '1046'], name);
    assert.ok(code.includes(`$(${name})`), `${name} is not used`);
  }
  for (const l of ['en', 'es', 'pt']) {
    const rtf = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer', `info-${l}.rtf`), 'latin1');
    assert.match(rtf, /^\{\\rtf1/);
    assert.doesNotMatch(rtf, /[^\x00-\x7f]/); // (accents go as \uN?: the same in every Windows)
  }
});
