// The Windows installer and the portable .exe, as an update uses them
// (src/main/updateways.js): installed with its wizard, and without questions, updated with the
// program open, opened again by itself with everything in its place, cut half
// way and run again, and uninstalled, with the person's profiles, worlds and
// accounts as they were all along; and the portable .exe replaced while it is open. On a computer
// that is only for this (it installs and uninstalls Havi Hub):
//   node scripts/setup-test.mjs release
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SETUP_ARGS, startSwap } = require('../src/main/updateways.js');

if (process.platform !== 'win32') {
  console.log('Windows only');
  process.exit(0);
}
if (!process.env.CI) {
  console.error('It installs and uninstalls Havi Hub: only where CI is set.');
  process.exit(1);
}
const dir = path.resolve(process.argv[2] || 'release');
const find = (re) => path.join(dir, fs.readdirSync(dir).find((n) => re.test(n)));
const setup = find(/-Setup\.exe$/);
const portable = find(/-portable\.exe$/);
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'havihub');
const exe = path.join(home, 'Havi Hub.exe');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) if (fn()) return true;
  return false;
};
// the programs open now with that file name: their process numbers
const open = (name) =>
  execFileSync('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((l) => /^"[^"]+","(\d+)"/.exec(l))
    .filter(Boolean)
    .map((m) => Number(m[1]));
const kill = (name) => spawnSync('taskkill.exe', ['/F', '/T', '/IM', name], { stdio: 'ignore' });
const data = path.join(process.env.APPDATA, 'havihub');

// The wizard as a person uses it, by its buttons (1: Next, 3: Back), whatever
// its language: to the summary, all the way Back to the start, and then to the
// end, without opening Havi Hub. What it said on each page.
function wizard(file) {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class W {
  delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, F f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder s);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Cls(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString(); }
  static string Txt(IntPtr h) { var s = new StringBuilder(300); SendMessage(h, 13, (IntPtr)300, s); return s.ToString(); }
  public static IntPtr Find(uint pid) { IntPtr r = IntPtr.Zero; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h) && Cls(h) == "#32770" && GetDlgItem(h, 1) != IntPtr.Zero) { r = h; return false; } return true; }, IntPtr.Zero); return r; }
  public static string Texts(IntPtr w) { var o = new List<string>(); EnumChildWindows(w, (h, l) => { if (IsWindowVisible(h) && (Cls(h) == "Static" || Cls(h) == "Button")) { var t = Txt(h).Trim(); if (t != "") o.Add(t.Replace((char)13, (char)32).Replace((char)10, (char)32)); } return true; }, IntPtr.Zero); return String.Join(" | ", o); }
  public static bool Can(IntPtr w, int id) { var b = GetDlgItem(w, id); return b != IntPtr.Zero && IsWindowVisible(b) && IsWindowEnabled(b); }
  // (told to the wizard as its button does: a click on a button counts only in the window in front)
  public static void Click(IntPtr w, int id) { PostMessage(w, 0x111, (IntPtr)id, GetDlgItem(w, id)); }
  public static void Uncheck(IntPtr w) { EnumChildWindows(w, (h, l) => { if (Cls(h) == "Button" && IsWindowVisible(h) && SendMessage(h, 0xF0, IntPtr.Zero, null) == (IntPtr)1) SendMessage(h, 0xF1, IntPtr.Zero, null); return true; }, IntPtr.Zero); }
}
"@
$p = Start-Process -FilePath $env:HH_SETUP -PassThru
$w = [IntPtr]::Zero
for ($i = 0; $i -lt 120 -and $w -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 500; $w = [W]::Find($p.Id) }
if ($w -eq [IntPtr]::Zero) { 'no window'; exit 1 }
Start-Sleep 1
function Say($n) { if ($p.HasExited) { "$n CLOSED"; exit 1 }; "$n " + [W]::Texts($w) }
# one step: pressed when it can be, and over when the page is another one
function Step($id, $n) {
  for ($i = 0; $i -lt 40 -and -not [W]::Can($w, $id); $i++) { Start-Sleep -Milliseconds 250 }
  $was = [W]::Texts($w)
  [W]::Click($w, $id)
  for ($i = 0; $i -lt 40 -and -not $p.HasExited -and [W]::Texts($w) -eq $was; $i++) { Start-Sleep -Milliseconds 250 }
  Start-Sleep -Milliseconds 400
  if ($n) { Say $n }
}
Say 'page'
foreach ($i in 1..4) { Step 1 'page' }
foreach ($i in 1..4) { Step 3 'back' }
foreach ($i in 1..4) { Step 1 '' }
Step 1 'installing'
# (installed: it can only go on, not back)
for ($i = 0; $i -lt 360 -and -not $p.HasExited -and (-not [W]::Can($w, 1) -or [W]::Can($w, 3)); $i++) { Start-Sleep -Milliseconds 500 }
Start-Sleep 1
Say 'end'
[W]::Uncheck($w)
[W]::Click($w, 1)
if ($p.WaitForExit(20000)) { "code $($p.ExitCode)" } else { 'still open'; $p.Kill() }
`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: { ...process.env, HH_SETUP: file }, encoding: 'utf8', timeout: 330000 });
  const lines = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
  console.log(lines.map((l) => `     ${l.slice(0, 300)}`).join('\n') + (r.stderr ? `\n${r.stderr.slice(0, 1500)}` : ''));
  return { pages: lines.filter((l) => l.startsWith('page ')).map((l) => l.slice(5)), back: lines.filter((l) => l.startsWith('back ')).map((l) => l.slice(5)), end: lines.at(-1) };
}

try {
  // as a person installs it: and Back goes back, it doesn't close it
  const by = wizard(setup);
  // (the free space of the disk changes by itself)
  const same = (l) => JSON.stringify(l).replace(/[\d.,]+ ?[KMGT]B/g, '');
  check('the wizard has five pages before it installs, all different', by.pages.length === 5 && new Set(by.pages).size === 5);
  check('Back goes through them to the first one', by.back.length === 4 && same(by.back) === same(by.pages.slice(0, 4).reverse()));
  check('installed with the wizard', by.end === 'code 0' && fs.existsSync(exe), by.end);
  check('and not opened, with its box not ticked', !open('Havi Hub.exe').length);
  const out = spawnSync(path.join(home, 'Uninstall Havi Hub.exe'), ['/S', `_?=${home}`], { timeout: 180000 });
  check('and uninstalled', out.status === 0 && !fs.existsSync(exe), `code ${out.status}`);

  const first = spawnSync(setup, ['/S'], { timeout: 180000 });
  check('installed without questions', first.status === 0 && fs.existsSync(exe), `code ${first.status}`);
  spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  check('it opens', await until(() => open('Havi Hub.exe').length > 1 && fs.existsSync(path.join(data, 'config.json')), 60000));
  await wait(3000);
  fs.writeFileSync(path.join(data, 'mine.txt'), 'kept');
  // what a person has: a profile with its world and its mods, accounts, skins
  const mine = { 'launcher/instances/Mi perfil ñ/instance.cfg': '[General]\r\nname=Mi perfil ñ\r\n', 'launcher/instances/Mi perfil ñ/mmc-pack.json': '{"components":[],"formatVersion":1}', 'launcher/instances/Mi perfil ñ/minecraft/saves/Casa/level.dat': Buffer.alloc(3000, 7), 'launcher/instances/Mi perfil ñ/minecraft/saves/Casa/region/r.0.0.mca': Buffer.alloc(4 << 20, 9), 'launcher/instances/Mi perfil ñ/minecraft/mods/uno.jar': Buffer.alloc(90000, 1), 'launcher/accounts.json.sealed': 'kept as it is', 'launcher/skins/mine.png': 'skin' };
  for (const [f, what] of Object.entries(mine)) {
    fs.mkdirSync(path.dirname(path.join(data, f)), { recursive: true });
    fs.writeFileSync(path.join(data, f), what);
  }
  const theirs = () => Object.entries(mine).filter(([f, what]) => !fs.existsSync(path.join(data, f)) || !fs.readFileSync(path.join(data, f)).equals(Buffer.from(what))).map(([f]) => f);
  const before = new Set(open('Havi Hub.exe'));
  const was = fs.statSync(path.join(home, 'resources', 'app.asar'));

  // an update, with the program still open
  const again = spawnSync(setup, SETUP_ARGS, { timeout: 180000 });
  check('updated without questions, with it open', again.status === 0 && fs.existsSync(exe), `code ${again.status}`);
  check('it opened again by itself', await until(() => open('Havi Hub.exe').some((p) => !before.has(p)), 60000));
  check('the one before is closed', !open('Havi Hub.exe').some((p) => before.has(p)));
  check('its files are new, and whole', fs.statSync(path.join(home, 'resources', 'app.asar')).ino !== was.ino && fs.existsSync(path.join(home, 'resources', 'havihub-sandbox.exe')));
  check("the person's data stays", fs.readFileSync(path.join(data, 'mine.txt'), 'utf8') === 'kept');
  const links = [path.join(os.homedir(), 'Desktop', 'Havi Hub.lnk'), path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Havi Hub.lnk')];
  check('and so do its shortcuts', links.every((f) => fs.existsSync(f)), links.filter((f) => !fs.existsSync(f)).join(', '));
  await wait(3000);
  check("their profiles, worlds and accounts too", !theirs().length, theirs().join(', '));

  // cut half way (the power, the task manager), as its files are being replaced:
  // run again, it ends well, and nothing of the person's is missing
  kill('Havi Hub.exe');
  await wait(2000);
  const asar = path.join(home, 'resources', 'app.asar');
  const mark = fs.statSync(asar).ino;
  const cut = spawn(setup, SETUP_ARGS, { stdio: 'ignore' });
  const half = await (async () => {
    for (const end = Date.now() + 120000; Date.now() < end; await wait(20)) {
      const st = fs.statSync(asar, { throwIfNoEntry: false });
      if (!st || st.ino !== mark || !fs.existsSync(exe)) return true;
    }
    return false;
  })();
  spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(cut.pid)], { stdio: 'ignore' });
  kill('Havi Hub.exe');
  await wait(3000);
  check('an update cut half way', half, `the program ${fs.existsSync(exe) ? 'is' : 'is not'} there`);
  check("…leaves the person's things alone", !theirs().length, theirs().join(', '));
  const retry = spawnSync(setup, SETUP_ARGS, { timeout: 180000 });
  check('…and run again, it ends well', retry.status === 0 && fs.existsSync(exe) && fs.existsSync(path.join(home, 'resources', 'havihub-sandbox.exe')), `code ${retry.status}`);
  check('…and Havi Hub opens', await until(() => open('Havi Hub.exe').length > 1, 60000));
  check("…with the person's things in their place", !theirs().length, theirs().join(', '));
  await wait(3000);
  kill('Havi Hub.exe');
  await wait(2000);
  const gone = spawnSync(path.join(home, 'Uninstall Havi Hub.exe'), ['/S', `_?=${home}`], { timeout: 180000 });
  check('and everything of the person is still there', !theirs().length, theirs().join(', '));
  check('uninstalled', gone.status === 0 && !fs.existsSync(exe), `code ${gone.status}`);

  // the portable .exe
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-portable-'));
  const file = path.join(work, 'HaviHub.exe');
  const next = path.join(work, '.havihub-update-9.9.9-1-ab.exe');
  fs.copyFileSync(portable, file);
  spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
  check('the portable one opens', await until(() => open('HaviHub.exe').length > 0 && open('Havi Hub.exe').length > 1, 90000));
  // downloaded with it open (one that was there before is taken for what a
  // download cut half way left, and removed at the start)
  await wait(6000);
  // (the same program with something more at its end: another file)
  fs.copyFileSync(portable, next);
  fs.appendFileSync(next, 'x'.repeat(1000));
  const { size } = fs.statSync(next);
  // (the program that waits is the one of the build that was just made)
  startSwap(path.resolve('build', 'helper', 'havihub-windows.exe'), next, file);
  await wait(4000);
  check('it is not touched while it is open', fs.existsSync(next));
  const first1 = new Set(open('HaviHub.exe'));
  // (as a quit does: its window closes, and the .exe that unpacked it ends after it)
  spawnSync('taskkill.exe', ['/F', '/IM', 'Havi Hub.exe'], { stdio: 'ignore' });
  check('closed, it is replaced', await until(() => !fs.existsSync(next) && fs.statSync(file).size === size, 60000));
  check('and the new one opens by itself', await until(() => open('HaviHub.exe').some((p) => !first1.has(p)) && open('Havi Hub.exe').length > 1, 90000));
} catch (e) {
  check(e.message, false);
} finally {
  kill('Havi Hub.exe');
  kill('HaviHub.exe');
}
console.log(failed ? `${failed} FAILED` : 'all ok');
// and Havi Hub's own way: from one version to a newer one, downloaded by itself
const self = failed ? { status: 1 } : spawnSync(process.execPath, [path.resolve('scripts', 'selfupdate-test.mjs'), dir], { stdio: 'inherit' });
process.exit(self.status === 0 ? 0 : 1);
