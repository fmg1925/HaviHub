// Linux: profile shortcuts keep working when the program they start moved
// (the package now installs to /opt/havihub; an AppImage carries its version in its name)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repairLinuxShortcuts, desktopEntry, desktopArg, commandFile } = require('../src/main/prism/shortcuts');

// .desktop files only exist on Linux, and their paths are written as on Linux
const linuxOnly = { skip: process.platform !== 'linux' };

test('a profile shortcut whose program is gone is pointed to this copy; working ones and foreign files stay', linuxOnly, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sc-'));
  const exe = path.join(dir, 'opt', 'havihub', 'havihub');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, '');
  const other = path.join(dir, 'Other Copy.AppImage');
  fs.writeFileSync(other, '');
  const entry = (program, id) =>
    desktopEntry({ name: 'Vanilla', comment: 'Jugar', exec: [program, '--launch', id].map(desktopArg).join(' '), icon: '/home/u/.local/share/icons/hicolor/256x256/apps/havihub-vanilla.png', extra: ['StartupNotify=true', `X-HaviHub-Instance=${id}`] });
  const gone = path.join(dir, 'gone.desktop');
  const works = path.join(dir, 'works.desktop');
  const foreign = path.join(dir, 'foreign.desktop');
  fs.writeFileSync(gone, entry('/opt/havi-hub/havi-hub', 'Mi Perfil 1'));
  fs.writeFileSync(works, entry(other, 'p2'));
  fs.writeFileSync(foreign, '[Desktop Entry]\nType=Application\nName=X\nExec="/opt/Havi Hub/havi-hub" --launch p3\n');
  const before = { works: fs.readFileSync(works, 'utf8'), foreign: fs.readFileSync(foreign, 'utf8') };
  assert.equal(await repairLinuxShortcuts({ dirs: [dir, path.join(dir, 'missing')], exe, preArgs: [] }), 1);
  const out = fs.readFileSync(gone, 'utf8');
  assert.match(out, new RegExp(`^Exec=${exe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} --launch "Mi Perfil 1"$`, 'm'));
  assert.match(out, /^X-HaviHub-Instance=Mi Perfil 1$/m);
  assert.match(out, /^Name=Vanilla$/m);
  assert.equal(fs.readFileSync(works, 'utf8'), before.works);
  assert.equal(fs.readFileSync(foreign, 'utf8'), before.foreign);
  assert.equal(await repairLinuxShortcuts({ dirs: [dir], exe, preArgs: [] }), 0);
});

test('a profile shortcut that shows Havi Hub\'s icon by its old name gets the current one', linuxOnly, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sc-icon-'));
  const exe = path.join(dir, 'havihub');
  fs.writeFileSync(exe, '');
  const file = path.join(dir, 'p.desktop');
  fs.writeFileSync(file, desktopEntry({ name: 'P', comment: 'Jugar', exec: [exe, '--launch', 'p'].map(desktopArg).join(' '), icon: 'havi-hub', extra: [`X-HaviHub-Instance=p`] }));
  assert.equal(await repairLinuxShortcuts({ dirs: [dir], exe, preArgs: [] }), 1);
  const out = fs.readFileSync(file, 'utf8');
  assert.match(out, /^Icon=havihub$/m);
  assert.match(out, new RegExp(`^Exec=${exe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} --launch p$`, 'm'), 'a program that still exists is kept');
  assert.equal(await repairLinuxShortcuts({ dirs: [dir], exe, preArgs: [] }), 0);
});

test('Discord opens Havi Hub: registered and taken back (Linux), and the uninstaller knows its id', async () => {
  const sh = require('../src/main/prism/shortcuts');
  const { DISCORD_APP_ID } = require('../src/main/buildinfo');
  const read = (f) => require('node:fs').readFileSync(f, 'utf8');
  assert.ok(read(require('node:path').join(__dirname, '../build/installer.nsh')).includes(`"Software\\Classes\\discord-${DISCORD_APP_ID}"`));
  if (process.platform !== 'linux') return;
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'hh-scheme-'));
  const old = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = dir;
  try {
    const file = require('node:path').join(dir, 'applications', 'discord-123.desktop');
    assert.strictEqual(await sh.installSchemeEntry({ scheme: 'discord-123', exe: '/opt/Havi Hub/havihub' }), true);
    assert.match(read(file), /^Exec="\/opt\/Havi Hub\/havihub" %u$/m);
    assert.match(read(file), /^MimeType=x-scheme-handler\/discord-123;$/m);
    assert.match(read(file), /^NoDisplay=true$/m);
    assert.strictEqual(await sh.installSchemeEntry({ scheme: 'discord-123', exe: '/opt/Havi Hub/havihub' }), false);
    await sh.removeSchemeEntry('discord-123');
    assert.ok(!require('node:fs').existsSync(file));
  } finally {
    if (old === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = old;
    require('node:fs').rmSync(dir, { recursive: true, force: true });
  }
});

test("macOS: a shortcut hands the program each word as it is, whatever the profile's name", { skip: process.platform === 'win32' }, () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-command-'));
  try {
    const words = ['Pack $(echo x)', 'a`echo x`b', 'q"x', "it's", 'back\\slash', '-x', '$HOME', 'dos  espacios'];
    const file = path.join(dir, 'x.command');
    fs.writeFileSync(file, commandFile(['/usr/bin/env', 'printf', '%s\\n', ...words]));
    // (the program goes to the background: its output is the shell's)
    assert.deepEqual(execFileSync('/bin/sh', [file], { cwd: dir, encoding: 'utf8' }).trimEnd().split('\n'), words);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a profile's shortcut never takes the place of another one", linuxOnly, async (t) => {
  const { createDesktopShortcut } = require('../src/main/prism/shortcuts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-desktop-'));
  const old = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = path.join(dir, 'share');
  t.after(() => {
    if (old === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const desktop = path.join(dir, 'Desktop');
  fs.mkdirSync(desktop);
  // the program's own, which the desktop has as a link
  const steam = path.join(dir, 'steam.desktop');
  fs.writeFileSync(steam, '[Desktop Entry]\nExec=steam\n');
  fs.symlinkSync(steam, path.join(desktop, 'Steam.desktop'));
  const make = async (instanceId, name) => path.basename((await createDesktopShortcut({ electron: { app: { getPath: () => desktop } }, exe: '/opt/havihub/havihub', instanceId, name })).files[0]);
  assert.equal(await make('Steam', 'Steam'), 'Steam (2).desktop');
  assert.equal(fs.readFileSync(steam, 'utf8'), '[Desktop Entry]\nExec=steam\n');
  assert.equal(await make('Vida', 'Vida'), 'Vida.desktop');
  assert.equal(await make('Vida (2)', 'Vida'), 'Vida (2).desktop');
  assert.match(fs.readFileSync(path.join(desktop, 'Vida.desktop'), 'utf8'), /--launch Vida$/m);
  // again: the same one
  assert.equal(await make('Vida (2)', 'Vida'), 'Vida (2).desktop');
  assert.equal(fs.statSync(path.join(desktop, 'Vida.desktop')).mode & 0o111, 0o111);
  assert.equal(fs.readdirSync(desktop).length, 4);
});

test('Windows: the same, by what the shortcut opens', { skip: process.platform === 'win32' }, async (t) => {
  const { createDesktopShortcut } = require('../src/main/prism/shortcuts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-desktop-'));
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
  t.after(() => {
    Object.defineProperty(process, 'platform', real);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const shell = {
    readShortcutLink: (f) => JSON.parse(fs.readFileSync(f, 'utf8')),
    writeShortcutLink: (f, how, o) => (fs.writeFileSync(f, JSON.stringify(o)), true),
  };
  fs.writeFileSync(path.join(dir, 'Steam.lnk'), JSON.stringify({ target: 'steam.exe' }));
  const make = async (instanceId, name) => path.basename((await createDesktopShortcut({ electron: { app: { getPath: () => dir }, shell }, exe: 'C:\\havihub\\Havi Hub.exe', instanceId, name })).files[0]);
  assert.equal(await make('Steam', 'Steam'), 'Steam (2).lnk');
  assert.equal(await make('Steam', 'Steam'), 'Steam (2).lnk');
  assert.equal(await make('Otro', 'Steam'), 'Steam (3).lnk');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'Steam.lnk'), 'utf8')), { target: 'steam.exe' });
});
