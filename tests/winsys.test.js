// Windows' own programs are run by their full path (src/main/util/winsys.js),
// and the program's folder isn't one to keep data in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sysExe, insideProgram } = require('../src/main/util/winsys');

const src = path.join(__dirname, '..', 'src', 'main');
const read = (...p) => fs.readFileSync(path.join(src, ...p), 'utf8');

test("a program of Windows' is given by its full path, wherever Windows is", (t) => {
  const before = process.env.SystemRoot;
  t.after(() => {
    if (before === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = before;
  });
  process.env.SystemRoot = 'D:\\WINNT';
  assert.equal(sysExe('taskkill.exe'), 'D:\\WINNT\\System32\\taskkill.exe');
  assert.equal(sysExe('powershell.exe'), 'D:\\WINNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  delete process.env.SystemRoot;
  assert.equal(sysExe('tasklist.exe'), 'C:\\Windows\\System32\\tasklist.exe');
});

test("no file of the program runs one of Windows' programs by its name alone", () => {
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => String(f).endsWith('.js'));
  assert.ok(files.length > 50);
  for (const f of files) assert.doesNotMatch(read(String(f)), /(?:execFile|spawn|run)(?:Sync)?\(\s*['"`](?:powershell|tasklist|taskkill|cmd|reg|where|icacls|netsh)(?:\.exe)?['"`]/i, String(f));
});

test('the program works in its own folder, not in the one of the file it was opened with', () => {
  const main = read('main.js');
  const at = main.indexOf('process.chdir(path.dirname(process.execPath))');
  assert.ok(at > main.indexOf('env.start()') && at < main.indexOf('registerIpc(api)'));
});

test("the folder an update deletes: the program's, and what is inside it", () => {
  const exe = 'C:\\Users\\Ana\\AppData\\Local\\Programs\\havihub\\Havi Hub.exe';
  const dir = path.win32.dirname(exe);
  assert.equal(insideProgram(dir, exe), true);
  assert.equal(insideProgram(`${dir}\\`, exe), true);
  assert.equal(insideProgram(`${dir}\\datos\\perfiles`, exe), true);
  assert.equal(insideProgram(dir.toUpperCase(), exe), true);
  assert.equal(insideProgram(`${dir}\\..datos`, exe), true);
  assert.equal(insideProgram(`${dir}-datos`, exe), false);
  assert.equal(insideProgram(path.win32.dirname(dir), exe), false);
  assert.equal(insideProgram('D:\\havihub', exe), false);
});

test("the tests' stand-in for the internet is only for the code run from its folder", () => {
  const text = read('app', 'env.js');
  const at = text.indexOf('if (app.isPackaged) delete process.env.HAVIHUB_MOCK_NET;');
  assert.ok(at > 0 && at < text.indexOf('require(process.env.HAVIHUB_MOCK_NET)'), 'dropped before it is looked at');
});
