// Shortcuts that open Havi Hub and start an instance ("--launch <id>"), and
// Havi Hub's own entry in the Linux application menu.
//   Windows: a .lnk on the desktop
//   Linux:   a .desktop file on the desktop and in ~/.local/share/applications
//   macOS:   a .command file on the desktop
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { safeName, isMissing, writeFileAtomic } = require('../util/fsx');
const { UserError } = require('../../shared/usertext');

// Havi Hub's name on Linux: its menu entry, its icon and its window class.
// The old name was "havi-hub"; what was left under that name is replaced when found.
const APP_ICON = 'havihub';
const LEGACY_ICON = 'havi-hub';
const APP_DESKTOP = `${APP_ICON}.desktop`;
const LEGACY_DESKTOP = `${LEGACY_ICON}.desktop`;
// .mrpack files open with Havi Hub (it asks before importing them)
const MRPACK_MIME = 'application/x-modrinth-modpack+zip';
const MRPACK_MIME_XML = `<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="${MRPACK_MIME}">
    <comment>Modrinth modpack</comment>
    <sub-class-of type="application/zip"/>
    <glob pattern="*.mrpack"/>
  </mime-type>
</mime-info>
`;

// Build a .ico that embeds a PNG image (supported since Windows Vista).
function pngToIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(w >= 256 ? 0 : w, 0);
  entry.writeUInt8(h >= 256 ? 0 : h, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

// One argument of a .desktop Exec line (Desktop Entry spec: quote with double
// quotes, backslash-escape " ` $ \ inside them, and double every %).
function desktopArg(s) {
  const v = String(s).replace(/%/g, '%%');
  if (!/[\s"'\\`$<>~|&;*?#()]/.test(v) && v !== '') return v;
  // shell-style escape inside the quotes, then the key-file escape (\\ for \)
  const quoted = v.replace(/([\\"`$])/g, '\\$1').replace(/\\/g, '\\\\');
  return `"${quoted}"`;
}

// A value of a .desktop key: one line, with \n \t \\ escaped.
function desktopValue(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '');
}

function desktopEntry({ name, comment, exec, icon, extra = [] }) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    `Name=${desktopValue(name)}`,
    `Comment=${desktopValue(comment)}`,
    `Exec=${exec}`,
    `Icon=${desktopValue(icon || 'applications-games')}`,
    'Terminal=false',
    'Categories=Game;',
    ...extra,
    '',
  ].join('\n');
}

// File managers only run desktop files the user marked as trusted (GNOME:
// metadata::trusted, Xfce: a checksum of the file). Best effort.
function markTrusted(file) {
  return new Promise((resolve) => {
    let sum = '';
    try {
      sum = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    } catch {
      /* ignore */
    }
    execFile('gio', ['set', file, 'metadata::trusted', 'true'], () => {
      if (!sum) return resolve();
      execFile('gio', ['set', '-t', 'string', file, 'metadata::xfce-exe-checksum', sum], () => resolve());
    });
  });
}

function refreshMenus(dir) {
  execFile('update-desktop-database', [dir], () => {});
}

function linuxAppsDir() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'applications');
}

function linuxIconsDir() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'icons', 'hicolor');
}

function slugOf(id) {
  const s = String(id)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const h = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 6);
  return `${s || 'instancia'}-${h}`;
}

// a word of a shell script, exactly as it is
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// macOS: the .command file that starts this program with these arguments
const commandFile = (args) => `#!/bin/sh\n${args.map(sh).join(' ')} &\n`;

// Where a profile's shortcut goes on the desktop: its own one again, or the
// first name nobody has ("Steam (2)"). A program, or another profile, may have
// one called the same. mine(file): whether that one opens this profile
async function shortcutPlace(desktop, label, ext, mine) {
  for (let n = 1; ; n++) {
    const file = path.join(desktop, `${n > 1 ? `${label} (${n})` : label}${ext}`);
    if (!(await fsp.lstat(file).catch((e) => (isMissing(e) ? null : Promise.reject(e))))) return file;
    if (await Promise.resolve(mine(file)).catch(() => false)) return file;
  }
}

async function createDesktopShortcut({ electron, exe, preArgs = [], instanceId, name, iconPng, instanceRoot, iconDir }) {
  const desktop = electron ? electron.app.getPath('desktop') : path.join(os.homedir(), 'Desktop');
  const label = safeName(name, 'Minecraft');
  const q = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
  const argString = [...preArgs.map(q), '--launch', q(instanceId)].join(' ');
  if (process.platform === 'win32') {
    let icon;
    if (iconPng) {
      icon = path.join(instanceRoot, 'icon.ico');
      await fsp.writeFile(icon, pngToIco(iconPng));
    }
    const file = await shortcutPlace(desktop, label, '.lnk', async (f) => (electron.shell.readShortcutLink(f).args || '').endsWith(`--launch ${q(instanceId)}`));
    const ok = electron.shell.writeShortcutLink(file, 'create', {
      target: exe,
      cwd: path.dirname(exe),
      args: argString,
      description: `Jugar ${name} (Havi Hub)`,
      ...(icon ? { icon, iconIndex: 0 } : {}),
    });
    if (!ok) throw new UserError('Windows no permitió crear el acceso directo');
    return { files: [file] };
  }
  if (process.platform === 'linux') {
    const slug = slugOf(instanceId);
    let icon = '';
    if (iconPng) {
      // kept outside the instance so the shortcut keeps its picture
      const dir = iconDir || path.join(linuxIconsDir(), '256x256', 'apps');
      await fsp.mkdir(dir, { recursive: true });
      icon = path.join(dir, `${APP_ICON}-${slug}.png`);
      await fsp.writeFile(icon, iconPng);
    }
    const exec = [exe, ...preArgs, '--launch', instanceId].map(desktopArg).join(' ');
    const mark = `X-HaviHub-Instance=${desktopValue(instanceId)}`;
    const content = desktopEntry({
      name,
      comment: `Jugar ${name} en Havi Hub`,
      exec,
      icon: icon || APP_ICON,
      extra: ['StartupNotify=true', mark],
    });
    const files = [];
    await fsp.mkdir(desktop, { recursive: true });
    const onDesktop = await shortcutPlace(desktop, label, '.desktop', async (f) => (await fsp.readFile(f, 'utf8')).split('\n').includes(mark));
    // (a new file in its place: never written through a link)
    await writeFileAtomic(onDesktop, content);
    await fsp.chmod(onDesktop, 0o755).catch(() => {});
    await markTrusted(onDesktop);
    files.push(onDesktop);
    const apps = linuxAppsDir();
    await fsp.mkdir(apps, { recursive: true });
    const inMenu = path.join(apps, `${APP_ICON}-${slug}.desktop`);
    await fsp.writeFile(inMenu, content, { mode: 0o755 });
    // the same profile's entry under the old name, so it isn't listed twice
    await fsp.rm(path.join(apps, `${LEGACY_ICON}-${slug}.desktop`), { force: true }).catch(() => {});
    refreshMenus(apps);
    files.push(inMenu);
    return { files };
  }
  if (process.platform === 'darwin') {
    const words = ['--launch', instanceId];
    const file = await shortcutPlace(desktop, label, '.command', async (f) => (await fsp.readFile(f, 'utf8')).endsWith(` ${words.map(sh).join(' ')} &\n`));
    await writeFileAtomic(file, commandFile([exe, ...preArgs, ...words]));
    await fsp.chmod(file, 0o755);
    return { files: [file] };
  }
  throw new UserError('Esto no funciona en tu sistema');
}

// ---- Havi Hub in the Linux application menu (AppImage / unpacked builds)

function appDesktopEntry(exe, preArgs = []) {
  const exec = [exe, ...preArgs].map(desktopArg).join(' ');
  return desktopEntry({
    name: 'Havi Hub',
    comment: 'Launcher de Minecraft',
    exec: `${exec} %U`,
    icon: APP_ICON,
    extra: ['StartupNotify=true', `StartupWMClass=${APP_ICON}`, 'Keywords=minecraft;mods;modpack;launcher;curseforge;modrinth;', `MimeType=${MRPACK_MIME};`, 'X-HaviHub=1'],
  });
}

// The menu entry with the old name (havi-hub.desktop) and its icon, if they are
// Havi Hub's own (a package's files are left to the package). True if removed.
async function removeLegacyUserEntry(apps) {
  const file = path.join(apps, LEGACY_DESKTOP);
  const text = await fsp.readFile(file, 'utf8').catch(() => '');
  if (!/^X-HaviHub=1$/m.test(text)) return false;
  await fsp.rm(file, { force: true }).catch(() => {});
  await fsp.rm(path.join(linuxIconsDir(), '512x512', 'apps', `${LEGACY_ICON}.png`), { force: true }).catch(() => {});
  return true;
}

// ~/.local/share/applications/havihub.desktop + its icon. Rewritten when the
// AppImage moved; returns what changed.
async function installUserMenuEntry({ exe, preArgs = [], iconPng }) {
  const apps = linuxAppsDir();
  const file = path.join(apps, APP_DESKTOP);
  const content = appDesktopEntry(exe, preArgs);
  const current = await fsp.readFile(file, 'utf8').catch(() => '');
  const iconFile = path.join(linuxIconsDir(), '512x512', 'apps', `${APP_ICON}.png`);
  let changed = await removeLegacyUserEntry(apps);
  if (iconPng) {
    const old = await fsp.readFile(iconFile).catch(() => null);
    if (!old || !old.equals(iconPng)) {
      await fsp.mkdir(path.dirname(iconFile), { recursive: true });
      await fsp.writeFile(iconFile, iconPng);
      changed = true;
    }
  }
  if (current !== content) {
    await fsp.mkdir(apps, { recursive: true });
    await fsp.writeFile(file, content, { mode: 0o755 });
    changed = true;
  }
  if (changed) {
    refreshMenus(apps);
    execFile('gtk-update-icon-cache', ['-f', '-t', linuxIconsDir()], () => {});
  }
  await registerMrpackType().catch(() => {});
  return { file, icon: iconFile, changed };
}

// The .mrpack file type in ~/.local/share/mime, and Havi Hub as the program
// that opens it unless the person already chose another one
async function registerMrpackType() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const mimeDir = path.join(base, 'mime');
  const file = path.join(mimeDir, 'packages', 'havihub-mrpack.xml');
  const current = await fsp.readFile(file, 'utf8').catch(() => '');
  if (current !== MRPACK_MIME_XML) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, MRPACK_MIME_XML);
    execFile('update-mime-database', [mimeDir], () => {});
  }
  await new Promise((resolve) => {
    execFile('xdg-mime', ['query', 'default', MRPACK_MIME], { timeout: 5000 }, (err, out) => {
      if (err || String(out || '').trim()) return resolve();
      execFile('xdg-mime', ['default', APP_DESKTOP, MRPACK_MIME], { timeout: 5000 }, () => resolve());
    });
  });
}

// A program for addresses of its own ("discord-123://…"), without a menu
// entry: ~/.local/share/applications/<scheme>.desktop
async function installSchemeEntry({ scheme, exe, preArgs = [] }) {
  const apps = linuxAppsDir();
  const file = path.join(apps, `${scheme}.desktop`);
  const content = desktopEntry({ name: 'Havi Hub', comment: 'Discord', exec: `${[exe, ...preArgs].map(desktopArg).join(' ')} %u`, icon: APP_ICON, extra: ['NoDisplay=true', `MimeType=x-scheme-handler/${scheme};`] });
  if ((await fsp.readFile(file, 'utf8').catch(() => '')) === content) return false;
  await fsp.mkdir(apps, { recursive: true });
  await fsp.writeFile(file, content, { mode: 0o755 });
  refreshMenus(apps);
  await new Promise((resolve) => {
    execFile('xdg-mime', ['default', `${scheme}.desktop`, `x-scheme-handler/${scheme}`], { timeout: 5000 }, () => resolve());
  });
  return true;
}

async function removeSchemeEntry(scheme) {
  const file = path.join(linuxAppsDir(), `${scheme}.desktop`);
  if (!(await fsp.access(file).then(() => true, () => false))) return;
  await fsp.rm(file, { force: true });
  refreshMenus(linuxAppsDir());
}

async function removeUserMenuEntry() {
  const apps = linuxAppsDir();
  await fsp.rm(path.join(apps, APP_DESKTOP), { force: true });
  await removeLegacyUserEntry(apps);
  refreshMenus(apps);
}

async function userMenuEntryState() {
  const file = path.join(linuxAppsDir(), APP_DESKTOP);
  const user = await fsp.readFile(file, 'utf8').catch(() => '');
  // an older package (or copy for every user) may still use the old name
  let systemFile = '';
  for (const name of [APP_DESKTOP, LEGACY_DESKTOP]) {
    const f = path.join('/usr/share/applications', name);
    if (!systemFile && (await fsp.readFile(f, 'utf8').catch(() => ''))) systemFile = f;
  }
  return { user: Boolean(user), userFile: file, system: Boolean(systemFile), systemFile: systemFile || path.join('/usr/share/applications', APP_DESKTOP) };
}

// For every user: copy the AppImage to /opt/havihub and add the menu entry
// to /usr/share/applications. Needs the administrator password (pkexec).
// A copy under the old name (/opt/havi-hub) is replaced.
function installSystemMenuEntry({ appImage, iconFile }) {
  const target = '/opt/havihub/HaviHub.AppImage';
  const legacyTarget = '/opt/havi-hub/HaviHub.AppImage';
  const legacyDesktop = `/usr/share/applications/${LEGACY_DESKTOP}`;
  const desktop = appDesktopEntry(target);
  const script = [
    'set -e',
    `if [ -f ${legacyDesktop} ] && grep -q ${sh(legacyTarget)} ${legacyDesktop}; then rm -f ${legacyDesktop} /usr/share/icons/hicolor/512x512/apps/${LEGACY_ICON}.png; fi`,
    `rm -f ${legacyTarget}`,
    'rmdir /opt/havi-hub 2>/dev/null || true',
    'mkdir -p /opt/havihub /usr/share/applications /usr/share/icons/hicolor/512x512/apps',
    `cp -f ${sh(appImage)} ${sh(target)}`,
    `chmod 755 ${sh(target)}`,
    iconFile ? `cp -f ${sh(iconFile)} /usr/share/icons/hicolor/512x512/apps/${APP_ICON}.png` : 'true',
    `printf '%s' ${sh(desktop)} > /usr/share/applications/${APP_DESKTOP}`,
    `chmod 644 /usr/share/applications/${APP_DESKTOP}`,
    'command -v update-desktop-database >/dev/null && update-desktop-database /usr/share/applications || true',
    'command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -f -t /usr/share/icons/hicolor || true',
  ].join('\n');
  return new Promise((resolve, reject) => {
    execFile('pkexec', ['sh', '-c', script], { timeout: 5 * 60 * 1000 }, (err, stdout, stderr) => {
      if (!err) return resolve({ file: `/usr/share/applications/${APP_DESKTOP}`, exe: target });
      const msg = String(stderr || err.message || '');
      if (err.code === 126 || /dismissed|Not authorized|cancel/i.test(msg)) return reject(Object.assign(new UserError('Se canceló: hace falta la contraseña de administrador.'), { code: 'CANCELLED' }));
      if (err.code === 'ENOENT') return reject(new UserError('Falta pkexec (polkit). Instala Havi Hub con el paquete .deb.'));
      return reject(new Error(msg.trim() || 'No se pudo instalar para todos los usuarios'));
    });
  });
}

// The program an Exec line starts (its first argument, unquoted)
function execProgram(exec) {
  const m = /^"((?:[^"\\]|\\.)*)"/.exec(exec);
  const raw = m ? m[1].replace(/\\\\/g, '\\').replace(/\\(.)/g, '$1') : exec.split(/\s+/)[0] || '';
  return raw.replace(/%%/g, '%');
}

// Linux: shortcuts of profiles (made by createDesktopShortcut) whose program no
// longer exists — the package moved to /opt/havihub, or the AppImage was
// replaced by a newer file — start this copy instead. Those that show Havi
// Hub's icon by its old name ("havi-hub") get the current one. Returns how
// many changed.
async function repairLinuxShortcuts({ dirs, exe, preArgs = [] }) {
  let fixed = 0;
  for (const dir of dirs) {
    const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.desktop'));
    for (const n of names) {
      const file = path.join(dir, n);
      const text = await fsp.readFile(file, 'utf8').catch(() => '');
      const id = /^X-HaviHub-Instance=(.*)$/m.exec(text);
      const exec = /^Exec=(.*)$/m.exec(text);
      if (!id || !exec) continue;
      let out = text.replace(new RegExp(`^Icon=${LEGACY_ICON}$`, 'm'), () => `Icon=${APP_ICON}`);
      const program = execProgram(exec[1]);
      if (program && !(await fsp.access(program).then(() => true, () => false))) {
        const instanceId = id[1].replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
        const line = `Exec=${[exe, ...preArgs, '--launch', instanceId].map(desktopArg).join(' ')}`;
        out = out.replace(exec[0], () => line);
      }
      if (out === text) continue;
      try {
        await fsp.writeFile(file, out, { mode: 0o755 });
        fixed++;
      } catch {
        // read-only: left as it is
      }
    }
  }
  if (fixed) refreshMenus(linuxAppsDir());
  return fixed;
}

module.exports = {
  repairLinuxShortcuts,
  createDesktopShortcut,
  commandFile,
  pngToIco,
  desktopArg,
  desktopEntry,
  installUserMenuEntry,
  removeUserMenuEntry,
  installSchemeEntry,
  removeSchemeEntry,
  userMenuEntryState,
  installSystemMenuEntry,
  appDesktopEntry,
  slugOf,
};
