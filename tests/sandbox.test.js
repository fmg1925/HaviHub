// The game sandbox (src/main/sandbox.js): the wrapper command it puts in
// front of the person's own, the folders each game may reach, and the
// Linux launcher script. scripts/sandbox-test.mjs runs it for real.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const sb = require('../src/main/sandbox');

// the engine's own splitting of its wrapper command (Commandline::splitArgs)
function splitArgs(s) {
  const out = [];
  let cur = '';
  let quote = '';
  let esc = false;
  for (const c of s) {
    if (esc) {
      cur += c;
      esc = false;
    } else if (quote) {
      if (c === '\\') esc = true;
      else if (c === quote) quote = '';
      else cur += c;
    } else if (c === ' ') {
      if (cur) out.push(cur);
      cur = '';
    } else if (c === '"' || c === "'") quote = c;
    else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

test('the wrapper prefix survives the engine splitting it, spaces, quotes and accents included', () => {
  const linux = sb.wrapperPrefix({ launcher: '/home/ana/.config/Havi Hub/sandbox/havihub-sandbox.sh', platform: 'linux' });
  assert.deepEqual(splitArgs(linux), ['/home/ana/.config/Havi Hub/sandbox/havihub-sandbox.sh', '--']);
  const odd = sb.wrapperPrefix({ launcher: '/home/a"b\\c/havihub-sandbox.sh', platform: 'linux' });
  assert.deepEqual(splitArgs(odd), ['/home/a"b\\c/havihub-sandbox.sh', '--']);
  const win = sb.wrapperPrefix({ launcher: 'C:\\Program Files\\Havi Hub\\resources\\havihub-sandbox.exe', policy: 'C:\\Users\\Ñandú\\AppData\\Roaming\\Havi Hub\\sandbox\\havihub-sandbox.txt', platform: 'win32' });
  assert.deepEqual(splitArgs(win), ['C:/Program Files/Havi Hub/resources/havihub-sandbox.exe', '--policy', 'C:/Users/Ñandú/AppData/Roaming/Havi Hub/sandbox/havihub-sandbox.txt', '--']);
});

test("the person's own wrapper command stays theirs: added after the sandbox, shown without it", () => {
  const prefix = sb.wrapperPrefix({ launcher: 'C:\\HH\\havihub-sandbox.exe', policy: 'C:\\HH\\p.txt', platform: 'win32' });
  assert.equal(sb.withSandbox('', prefix), prefix);
  const both = sb.withSandbox('gamemoderun', prefix);
  assert.equal(both, `${prefix} gamemoderun`);
  assert.equal(sb.stripSandbox(both), 'gamemoderun');
  assert.equal(sb.prefixOf(both), prefix);
  // again with the sandbox already there: not twice
  assert.equal(sb.withSandbox(both, prefix), both);
  // sandbox off: only theirs
  assert.equal(sb.withSandbox(both, ''), 'gamemoderun');
  assert.equal(sb.stripSandbox('prime-run'), 'prime-run');
  assert.equal(sb.hasSandbox('prime-run'), false);
  assert.equal(sb.stripSandbox(undefined), '');
});

test('the settings: on by default, network and Downloads on, and only absolute folders', () => {
  assert.deepEqual(sb.settingsOf({}), { enabled: true, network: true, networkMode: 'all', netProfile: {}, limits: true, downloads: false, exports: true, folders: [], off: [], allow: {} });
  // the network: everything, servers and LAN without web pages, or nothing
  // (a setting from before the modes: on or off)
  assert.equal(sb.settingsOf({ sandbox: { network: false } }).networkMode, 'none');
  assert.equal(sb.settingsOf({ sandbox: { networkMode: 'games' } }).network, true);
  assert.equal(sb.settingsOf({ sandbox: { networkMode: 'none', network: true } }).network, false);
  assert.equal(sb.settingsOf({ sandbox: { networkMode: 'web?' } }).networkMode, 'all');
  assert.equal(sb.settingsOf({ sandbox: { limits: false } }).limits, false);
  // what each profile was given: only the known permissions, only when on
  assert.deepEqual(sb.settingsOf({ sandbox: { allow: { a: { mic: true, camera: false, root: true }, b: { usb: 'yes' }, c: null } } }).allow, { a: { mic: true } });
  // off only when turned off past the warning, not as saved by an earlier version
  assert.equal(sb.settingsOf({ sandbox: { enabled: false } }).enabled, true);
  assert.equal(sb.settingsOf({ sandbox: { enabled: false, optedOut: true } }).enabled, false);
  const s = sb.settingsOf({ sandbox: { enabled: true, network: false, folders: [{ path: 'relative' }, { path: path.resolve('/srv/maps'), write: true }, null], off: ['a', 3] } });
  assert.equal(s.enabled, true);
  assert.equal(s.network, false);
  assert.deepEqual(s.folders, [{ path: path.resolve('/srv/maps'), write: true }]);
  assert.deepEqual(s.off, ['a']);
});

test("a game reaches the engine's version folder, the shared libraries and assets, never the engine's copies of the accounts", () => {
  const engine = path.resolve('/hh/engine');
  const data = path.resolve('/hh/launcher');
  const settings = sb.settingsOf({ sandbox: { enabled: true, downloads: true, folders: [{ path: path.resolve('/srv/w'), write: true }] } });
  const p = sb.allowedPaths({ dataDir: data, engineExe: path.join(engine, 'versions', '11.1.1', 'PrismLauncher'), ownEngineDir: engine, downloadsDir: path.resolve('/home/a/Downloads'), settings });
  assert.deepEqual(p.ro, [path.join(engine, 'versions', '11.1.1'), path.join(data, 'libraries'), path.join(data, 'assets'), path.resolve('/home/a/Downloads')]);
  assert.deepEqual(p.rw, [path.resolve('/srv/w')]);
  assert.ok(!p.ro.some((d) => d === engine || d === data), 'not the engine folder (snapshot) nor the data folder (accounts.json)');
  const noDownloads = sb.allowedPaths({ dataDir: data, engineExe: '', downloadsDir: '/x', settings: sb.settingsOf({ sandbox: { downloads: false } }) });
  assert.ok(!noDownloads.ro.includes(path.resolve('/x')));
  // off unless the person turns it on
  const byDefault = sb.allowedPaths({ dataDir: data, engineExe: '', downloadsDir: '/x', settings: sb.settingsOf({ sandbox: {} }) });
  assert.ok(!byDefault.ro.includes(path.resolve('/x')));
});

test('an engine installed in ~/.local gives its jars, not the accounts and profiles it keeps beside them', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-engine-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const share = path.join(home, '.local', 'share', 'PrismLauncher');
  fs.mkdirSync(share, { recursive: true });
  fs.writeFileSync(path.join(share, 'NewLaunch.jar'), '');
  const given = () => sb.allowedPaths({ dataDir: '', engineExe: path.join(home, '.local', 'bin', 'prismlauncher'), downloadsDir: '', settings: sb.settingsOf({}) }).ro;
  assert.ok(given().includes(share), 'only jars there: the folder');
  fs.writeFileSync(path.join(share, 'accounts.json'), '{}');
  assert.ok(!given().includes(share) && !given().some((p) => p.includes('accounts')));
  assert.ok(given().includes(path.join(share, 'NewLaunch.jar')));
});

test('the Linux sandbox: an empty home and /tmp, no session bus, network only when allowed', () => {
  const env = { XDG_RUNTIME_DIR: '/run/user/1000', WAYLAND_DISPLAY: 'wayland-0', XAUTHORITY: '/run/user/1000/xauth', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' };
  const args = sb.linuxArgs({ ro: ['/data/libraries'], rw: [], network: true, assetsDir: '/data/assets', env, home: '/home/ana', lstat: () => null, readdir: () => ['nvidia0', 'null'], realpath: () => '' });
  const pairs = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
  assert.ok(pairs('--tmpfs').includes('/home/ana') && pairs('--tmpfs').includes('/tmp'));
  assert.ok(pairs('--tmpfs').includes('/data/assets/skins'), 'skins: a private folder for each game');
  assert.ok(args.indexOf('--tmpfs') < args.indexOf('/data/libraries'), 'the home is emptied before anything is put back');
  assert.ok(!args.includes('--unshare-net'));
  assert.ok(pairs('--unsetenv').includes('DBUS_SESSION_BUS_ADDRESS') && pairs('--unsetenv').includes('SSH_AUTH_SOCK'));
  assert.ok(!args.includes('/run/user/1000/bus'), 'not the session bus');
  assert.ok(args.includes('/run/user/1000/wayland-0') && args.includes('/run/user/1000/discord-ipc-0'));
  assert.ok(pairs('--dev-bind-try').includes('/dev/nvidia0') && !pairs('--dev-bind-try').includes('/dev/null'));
  assert.ok(sb.linuxArgs({ ro: [], rw: [], network: false, env: {}, home: '/h', lstat: () => null, readdir: () => [], realpath: () => '' }).includes('--unshare-net'));
});

test('the Linux launcher: the profile read-only, its game folder writable, and profiles left out run as they are', () => {
  const script = sb.linuxScript({ bwrap: '/usr/bin/bwrap', args: ['--tmpfs', "/home/o'neil"], off: ['Mi perfil'] });
  assert.match(script, /--ro-bind "\$INST_DIR" "\$INST_DIR"/);
  // and where they really are, behind links, the real one first
  assert.match(script, /--ro-bind "\$ireal" "\$ireal" \\\n\s+--ro-bind "\$INST_DIR"/);
  assert.match(script, /--bind "\$mreal" "\$mreal" \\\n\s+--bind "\$INST_MC_DIR"/);
  assert.match(script, /--bind "\$INST_MC_DIR" "\$INST_MC_DIR"/);
  assert.match(script, /'\/home\/o'\\''neil'/);
  assert.match(script, /'Mi perfil'\) exec "\$@" ;;/);
  // without the profile's folders it refuses rather than running the game unprotected
  assert.match(script, /if \[ -z "\$\{INST_DIR:-\}" \][^\n]*\n[^\n]*\n\s+exit 1/);
  // a Java folder that is a link is made again as a link (bwrap can't mount on one)
  assert.match(script, /if \[ -L "\$jhome" \]; then\n\s+set -- --symlink "\$\(readlink -- "\$jhome"\)" "\$jhome" -- "\$@"/);
});

test('the Windows policy lists every folder and the skins folder Minecraft writes', () => {
  const text = sb.windowsPolicy({ ro: ['C:\\hh\\libraries'], rw: ['D:\\maps'], network: false, assetsDir: 'C:\\hh\\assets', off: ['x'] });
  assert.equal(text, `name\tHaviHub.GameSandbox\r\nnet\t0\r\nro\tC:\\hh\\libraries\r\nrw\t${path.join('C:\\hh\\assets', 'skins')}\r\nrw\tD:\\maps\r\noff\tx\r\n`);
});

test("the Linux sandbox gives the graphics card whole, and every place a driver or the DNS lives", () => {
  const links = { '/home/ana': '/var/home/ana', '/data/libraries': '/disk/libraries', '/etc/resolv.conf': '/var/run/NetworkManager/resolv.conf', '/etc/localtime': '/usr/share/zoneinfo/America/Santiago' };
  const dirs = { '/dev': ['nvidia0', 'nvidiactl', 'nvidia-caps', 'nvidia-uvm', 'dma_heap', 'null', 'sda'], '/run': ['nvidia-persistenced', 'user'] };
  const lstat = (p) => (p === '/var/run' ? { isSymbolicLink: () => true, isDirectory: () => false } : null);
  const env = { XDG_RUNTIME_DIR: '/run/user/1000', VK_ICD_FILENAMES: '/home/ana/mesa/icd.json:/usr/share/vulkan/icd.d/x.json', LD_LIBRARY_PATH: '/home/ana:/home/ana/.config:/home/ana/HaviHub', LD_PRELOAD: 'libgamemodeauto.so.0', PULSE_SERVER: 'unix:/tmp/pulse-sock' };
  const args = sb.linuxArgs({ ro: ['/data/libraries'], rw: ['/srv/maps'], network: true, assetsDir: '/data/assets', env, home: '/home/ana', lstat, readlink: () => '../run', readdir: (d) => dirs[d] || [], realpath: (p) => links[p] || '', protect: ['/home/ana/HaviHub/data'] });
  const pairs = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
  for (const d of ['/dev/nvidia0', '/dev/nvidiactl', '/dev/nvidia-caps', '/dev/nvidia-uvm', '/dev/dma_heap', '/dev/dri']) assert.ok(pairs('--dev-bind-try').includes(d), d);
  assert.ok(!pairs('--dev-bind-try').includes('/dev/sda'), 'not the disks');
  for (const d of ['/sys/module', '/sys/devices', '/run/udev', '/run/nvidia-persistenced', '/var/run/NetworkManager/resolv.conf']) assert.ok(pairs('--ro-bind-try').includes(d), d);
  assert.ok(!pairs('--ro-bind-try').includes('/usr/share/zoneinfo/America/Santiago'), 'already there with /usr');
  assert.ok(args.join(' ').includes('--symlink ../run /var/run'));
  // a home that is a link, and folders behind links, by both names
  assert.ok(pairs('--tmpfs').includes('/var/home/ana'));
  assert.ok(pairs('--ro-bind-try').includes('/data/libraries') && pairs('--ro-bind-try').includes('/disk/libraries'));
  // what the environment points to, but never the home, ~/.config or Havi Hub's data
  assert.ok(pairs('--ro-bind-try').includes('/home/ana/mesa/icd.json'));
  // the person's sound server isn't given as it is (the wrapper starts one
  // of the game's own): neither its socket nor PipeWire's
  assert.ok(!args.includes('/tmp/pulse-sock') && !args.some((a) => /pulse\/native|pipewire-0/.test(a)));
  for (const d of ['/home/ana', '/home/ana/.config', '/home/ana/HaviHub']) assert.ok(!pairs('--ro-bind-try').includes(d), d);
  assert.ok(!args.includes('libgamemodeauto.so.0'));
});

test("the Linux sandbox never gets the person's keys, browsers or Steam account, even through a variable", () => {
  const links = { '/opt/mylibs': '/home/ana/.ssh' };
  const env = { LD_LIBRARY_PATH: '/home/ana/.ssh/x:/home/ana/.local/share:/home/ana/.local/share/Steam:/home/ana/.local/share/Steam/ubuntu12_64:/home/ana/.mozilla/firefox:/home/ana/.config/google-chrome/Default', VK_LAYER_PATH: '/opt/mylibs:/home/ana/.steam/steam/config', LD_PRELOAD: '/home/ana/.local/share/Steam/ubuntu12_64/gameoverlayrenderer.so' };
  const args = sb.linuxArgs({ ro: [], rw: [], network: true, env, home: '/home/ana', lstat: () => null, readdir: () => [], realpath: (p) => links[p] || '' });
  const given = args.flatMap((a, i) => (a === '--ro-bind-try' ? [args[i + 1]] : []));
  for (const d of ['/home/ana/.ssh/x', '/home/ana/.local/share', '/home/ana/.local/share/Steam', '/home/ana/.mozilla/firefox', '/home/ana/.config/google-chrome/Default', '/opt/mylibs', '/home/ana/.steam/steam/config']) assert.ok(!given.includes(d), d);
  // Steam's libraries and overlay still can be
  assert.ok(given.includes('/home/ana/.local/share/Steam/ubuntu12_64'));
  assert.ok(given.includes('/home/ana/.local/share/Steam/ubuntu12_64/gameoverlayrenderer.so'));
});

test("links and folders the game asks to open go through the wrapper, outside the sandbox", () => {
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [], shims: '/u/sandbox/bin', open: ['/home/a/Downloads'] });
  // the game's xdg-open is the shim, and the pipe is the only way out
  assert.match(script, /--bind "\$ipc\/open" \/run\/havihub\/ipc\/open/);
  // (and the "save as" of the mods, also where there is no xdg-open)
  assert.match(script, /--ro-bind "\$shims" \/run\/havihub\/bin --setenv PATH "\/run\/havihub\/bin:/);
  // only web pages, the folders it may use and pictures or text in its game folder
  assert.match(script, /http:\/\/\*\|https:\/\/\*\)/);
  assert.match(script, /for d in "\$mreal" "\$ireal" '\/home\/a\/Downloads'; do/);
  assert.match(script, /\*\.png\|\*\.PNG\) kind=png ;;/);
  assert.match(script, /\*\.txt\|\*\.log\) kind=text ;;/);
  // a private copy is what gets checked and opened
  // (from the file as it was opened once and checked: no link can be put in the way)
  assert.match(script, /exec 8<"\$r"/);
  assert.match(script, /r=\$\(readlink -- \/proc\/self\/fd\/8/);
  assert.match(script, /head -c 67108864 <&8 >"\$f"/);
  assert.match(script, /show file "\$f"/);
  // the game's exit code comes back, and the pipe closes with it
  assert.match(script, /"\$@" 9>&-\ncode=\$\?\nexec 9>&-[^\n]*\n(?:.*\n){0,2}exit \$code/);
  assert.match(sb.OPEN_SHIM, /\/run\/havihub\/ipc\/open/);
});

test('files shared with other profiles (store hard links) are mounted read-only in the sandbox', () => {
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [] });
  assert.match(script, /for d in mods resourcepacks shaderpacks; do/);
  assert.match(script, /n=\$\(stat -c %h -- "\$f"/);
  assert.match(script, /set -- --ro-bind "\$f" "\$f" "\$@"/);
});

test('no game gets the microphones nor the cameras, except a profile given them', () => {
  const dirs = { '/dev': ['video0', 'video1', 'media0', 'dri', 'null'], '/dev/snd': ['by-id', 'controlC0', 'controlC2', 'pcmC0D0c', 'pcmC0D0p', 'pcmC0D3p', 'pcmC2D0c', 'seq', 'timer'] };
  const args = sb.linuxArgs({ ro: [], rw: [], network: true, env: { XDG_RUNTIME_DIR: '/run/user/1000', PIPEWIRE_REMOTE: '/run/user/1000/pipewire-0' }, home: '/home/ana', lstat: () => null, readdir: (d) => dirs[d] || [], realpath: () => '' });
  const devs = args.flatMap((a, i) => (a === '--dev-bind-try' ? [args[i + 1]] : []));
  // playing sound: yes; recording devices (pcm…c) and cameras: no
  for (const d of ['/dev/snd/controlC0', '/dev/snd/pcmC0D0p', '/dev/snd/pcmC0D3p', '/dev/snd/seq', '/dev/snd/by-id']) assert.ok(devs.includes(d), d);
  for (const d of ['/dev/snd', '/dev/snd/pcmC0D0c', '/dev/snd/pcmC2D0c', '/dev/video0', '/dev/media0']) assert.ok(!args.includes(d), d);
  assert.ok(!args.includes('/run/user/1000/pipewire-0'), "not PipeWire's socket");
  assert.ok(args.join(' ').includes('--unsetenv PIPEWIRE_REMOTE'));

  // the wrapper: a sound server of the game's own that won't record nor load
  // modules; a profile with a voice chat mod may record, and gets the devices
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [], mic: ['Voz', "Mi 'perfil'"] });
  assert.ok(script.includes(`case "\${INST_ID:-}" in\n  'Voz'|'Mi '\\''perfil'\\''') mic=1 ;;`));
  assert.match(script, /pulse\.allow-module-loading = false/);
  assert.match(script, /quirks = \[ block-record-stream \]/);
  assert.match(script, /\[ -n "\$mic" \] && rules=""/);
  assert.match(script, /\[ -n "\$mic" \] && set -- --dev-bind-try \/dev\/snd \/dev\/snd/);
  assert.match(script, /--ro-bind "\$sound\/native" "\$run\/pulse\/native" --setenv PULSE_SERVER/);
  // no profile with one: nobody gets it
  assert.doesNotMatch(sb.linuxScript({ bwrap: 'bwrap', args: [] }), /mic=1/);

  // Windows: the microphone capability for those profiles only
  const text = sb.windowsPolicy({ ro: [], rw: [], network: true, mic: ['Voz'] });
  assert.ok(text.includes('mic\tVoz\r\n'));
  assert.ok(!sb.windowsPolicy({ ro: [], rw: [], network: true }).includes('mic\t'));
});

test("the game sees only the person's own user, a machine ID of its own, and nothing of the disks or how the system starts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-sbfiles-'));
  try {
    const files = await sb.sandboxFiles(dir, { user: { username: 'ana:x\nroot', uid: 1000, gid: 1000, homedir: '/home/ana', shell: '/bin/bash' }, groupName: 'ana' });
    const passwd = fs.readFileSync(files.passwd, 'utf8');
    assert.equal(passwd, 'root:x:0:0::/root:/bin/sh\nanaxroot:x:1000:1000::/home/ana:/bin/bash\nnobody:x:65534:65534::/:/sbin/nologin\n');
    assert.equal(fs.readFileSync(files.group, 'utf8'), 'root:x:0:\nana:x:1000:\nnobody:x:65534:\n');
    assert.equal(fs.readFileSync(files.empty, 'utf8'), '');
    const id = fs.readFileSync(files.machineId, 'utf8');
    assert.match(id, /^[0-9a-f]{32}\n$/);
    await sb.sandboxFiles(dir, { user: { username: 'ana', uid: 1000, gid: 1000, homedir: '/home/ana' } });
    assert.equal(fs.readFileSync(files.machineId, 'utf8'), id, 'made up once, then kept');
    assert.equal(sb.groupNameOf(1000, () => 'root:x:0:\nwheel:x:10:ana\nana:x:1000:\n'), 'ana');

    const exists = new Set(['/etc/machine-id', '/etc/fstab', '/proc/cmdline', '/proc/partitions', '/proc/swaps', '/sys/devices/pci0/usb1/1-6/product', '/sys/devices/pci0/usb1/1-6/serial', '/sys/devices/virtual/block', '/sys/devices/virtual/nvme-subsystem', '/sys/devices/virtual/dmi']);
    const dirs = { '/sys/class': ['block', 'drm', 'dmi', 'input', 'net', 'nvme', 'sound'], '/sys/block': ['nvme0n1', 'sda', 'zram0'], '/sys/class/net': ['wlan0'], '/sys/class/video4linux': ['video0'], '/sys/bus/usb/devices': ['1-6', 'usb1'], '/run/udev/data': ['b259:0', 'c13:64', 'c116:3', 'c189:1', 'c226:0', 'n2', '+usb:1-6', '+input:input5', '+dmi:id'] };
    const links = {
      '/sys/block/nvme0n1': '/sys/devices/pci0/nvme/nvme0/nvme0n1',
      '/sys/block/sda': '/sys/devices/pci0/ata1/host0/target0:0:0/0:0:0:0/block/sda',
      '/sys/block/zram0': '/sys/devices/virtual/block/zram0',
      '/sys/class/net/wlan0': '/sys/devices/pci0/net/wlan0',
      '/sys/class/video4linux/video0': '/sys/devices/pci0/usb1/1-6/1-6:1.0/video4linux/video0',
      '/sys/bus/usb/devices/1-6': '/sys/devices/pci0/usb1/1-6',
      '/sys/bus/usb/devices/usb1': '/sys/devices/pci0/usb1',
    };
    const args = sb.linuxArgs({ ro: [], rw: [], network: true, env: {}, home: '/home/ana', lstat: (p) => (exists.has(p) ? {} : null), readdir: (d) => dirs[d] || [], realpath: (p) => links[p] || '', files });
    const binds = args.flatMap((a, i) => (a === '--ro-bind' ? [`${args[i + 1]} -> ${args[i + 2]}`] : []));
    const tmpfs = args.flatMap((a, i) => (a === '--tmpfs' ? [args[i + 1]] : []));
    const tries = args.flatMap((a, i) => (a === '--ro-bind-try' ? [args[i + 1]] : []));
    for (const b of [`${files.passwd} -> /etc/passwd`, `${files.group} -> /etc/group`, `${files.machineId} -> /etc/machine-id`, `${files.empty} -> /etc/fstab`, `${files.empty} -> /proc/cmdline`, `${files.empty} -> /proc/partitions`, `${files.empty} -> /proc/swaps`, `${files.empty} -> /sys/devices/pci0/usb1/1-6/product`, `${files.empty} -> /sys/devices/pci0/usb1/1-6/serial`]) assert.ok(binds.includes(b), b);
    assert.ok(!binds.includes(`${files.empty} -> /etc/crypttab`), 'only what this system has');
    // the screen's, sound's and controllers' classes only; no /sys/block
    assert.deepEqual(tries.filter((p) => p.startsWith('/sys/class/')), ['/sys/class/drm', '/sys/class/input', '/sys/class/sound']);
    assert.ok(!tries.includes('/sys/block') && !tries.includes('/sys/class'));
    // the disks' controllers, the virtual disks, NVMe subsystems, network cards, cameras and the model hidden
    for (const d of ['/sys/devices/pci0/nvme/nvme0', '/sys/devices/pci0/ata1/host0/target0:0:0/0:0:0:0', '/sys/devices/virtual/block', '/sys/devices/virtual/nvme-subsystem', '/sys/devices/virtual/dmi', '/sys/devices/pci0/net/wlan0', '/sys/devices/pci0/usb1/1-6/1-6:1.0/video4linux/video0']) assert.ok(tmpfs.includes(d), d);
    assert.ok(!tmpfs.includes('/sys/devices/virtual/block/zram0'), 'already inside a hidden folder');
    // a computer without some of them (a virtual machine, an ARM board): only
    // what it has, or bubblewrap can't start the game (/sys is read-only)
    exists.delete('/sys/devices/virtual/dmi');
    exists.delete('/sys/devices/virtual/nvme-subsystem');
    const fewer = sb.linuxArgs({ ro: [], rw: [], network: true, env: {}, home: '/home/ana', lstat: (p) => (exists.has(p) ? {} : null), readdir: (d) => dirs[d] || [], realpath: (p) => links[p] || '', files });
    const fewerTmpfs = fewer.flatMap((a, i) => (a === '--tmpfs' ? [fewer[i + 1]] : []));
    assert.ok(!fewerTmpfs.includes('/sys/devices/virtual/dmi') && !fewerTmpfs.includes('/sys/devices/virtual/nvme-subsystem'), 'nothing hidden that is not there');
    assert.ok(fewerTmpfs.includes('/sys/devices/virtual/block') && fewerTmpfs.includes('/sys/devices/pci0/net/wlan0'));
    // udev's notes: the screen's, sound's and controllers' only
    assert.ok(tmpfs.includes('/run/udev/data'));
    assert.deepEqual(tries.filter((p) => p.startsWith('/run/udev/data/')), ['/run/udev/data/+input:input5', '/run/udev/data/c116:3', '/run/udev/data/c13:64', '/run/udev/data/c226:0']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the wrapper is valid shell, whatever it is given, and starts the Wayland helper', { skip: process.platform === 'win32' }, () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-sbsh-'));
  try {
    for (const opts of [{}, { off: ['a b'], mic: ["it's"], shims: '/u/bin', open: ['/x y'], wayland: '/u/havihub-wayland.py' }]) {
      const file = path.join(dir, 'w.sh');
      fs.writeFileSync(file, sb.linuxScript({ bwrap: 'bwrap', args: ['--tmpfs', '/home/a'], ...opts }));
      execFileSync('sh', ['-n', file]);
    }
    const script = sb.linuxScript({ bwrap: 'bwrap', args: [], wayland: '/u/havihub-wayland.py' });
    assert.match(script, /helper='\/u\/havihub-wayland\.py'/);
    assert.match(script, /set -- --ro-bind "\$wl\/wayland" "\$wsock" "\$@"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a profile given the camera, USB, disks, screen or identity gets just that back', () => {
  const dirs = {
    '/sys/block': ['nvme0n1', 'sda'],
    '/sys/class/net': ['enp3s0'],
    '/sys/class/video4linux': ['video0'],
    '/sys/bus/usb/devices': ['1-2'],
    '/run/udev/data': ['b259:0', 'c81:0', 'c189:1', 'c226:0', 'n2', '+usb:1-2'],
  };
  const real = {
    '/sys/block/nvme0n1': '/sys/devices/pci0000:00/0000:00:1d.0/0000:3d:00.0/nvme/nvme0/nvme0n1',
    '/sys/block/sda': '/sys/devices/pci0000:00/0000:00:14.0/usb2/2-1/2-1:1.0/host6/target6:0:0/6:0:0:0/block/sda',
    '/sys/class/net/enp3s0': '/sys/devices/pci0000:00/0000:00:1c.0/0000:03:00.0/net/enp3s0',
    '/sys/class/video4linux/video0': '/sys/devices/pci0000:00/0000:00:14.0/usb1/1-5/1-5:1.0/video4linux/video0',
    '/sys/bus/usb/devices/1-2': '/sys/devices/pci0000:00/0000:00:14.0/usb1/1-2',
  };
  const exists = new Set(['/etc/fstab', '/proc/partitions', '/etc/passwd', '/etc/machine-id', '/sys/devices/pci0000:00/0000:00:14.0/usb1/1-2/serial', '/sys/class/net', '/sys/block', '/sys/class/video4linux', '/sys/class/block', '/sys/devices/virtual/dmi']);
  const opts = { readdir: (d) => dirs[d] || [], realpath: (p) => real[p] || '', lstat: (p) => (exists.has(p) ? { isSymbolicLink: () => false, isDirectory: () => true } : null), exists: (p) => exists.has(p) };
  const by = sb.hiddenHardwareByKind(opts);
  assert.deepEqual(by.camera, ['/sys/devices/pci0000:00/0000:00:14.0/usb1/1-5/1-5:1.0/video4linux/video0']);
  assert.deepEqual(by.identity, ['/sys/devices/pci0000:00/0000:00:1c.0/0000:03:00.0/net/enp3s0', '/sys/devices/virtual/dmi']);
  assert.ok(by.disks.includes('/sys/devices/pci0000:00/0000:00:1d.0/0000:3d:00.0/nvme/nvme0'));
  assert.deepEqual(sb.hiddenHardware(opts).sort(), [...by.camera, ...by.identity, ...by.disks].sort(), 'what is hidden for everyone is the same as before');
  const g = sb.grantArgs(opts);
  const pairs = (list) => list.filter((a, i) => i % 3 === 1);
  assert.ok(pairs(g.camera).includes('/run/udev/data/c81:0'));
  assert.ok(!pairs(g.camera).some((p) => /nvme|net|serial/.test(p)), 'the camera gives nothing else');
  assert.ok(pairs(g.usb).includes('/sys/devices/pci0000:00/0000:00:14.0/usb1/1-2/serial'));
  assert.ok(pairs(g.usb).includes('/run/udev/data/c189:1'));
  assert.ok(pairs(g.disks).includes('/etc/fstab') && pairs(g.disks).includes('/proc/partitions') && pairs(g.disks).includes('/run/udev/data/b259:0'));
  assert.ok(!pairs(g.disks).includes('/etc/passwd'));
  assert.ok(pairs(g.identity).includes('/etc/passwd') && pairs(g.identity).includes('/etc/machine-id') && pairs(g.identity).includes('/run/udev/data/n2'));

  const script = sb.linuxScript({ bwrap: 'bwrap', args: [], grants: { cam: ['camera'], all: ['mic', 'camera', 'usb', 'disks', 'screen', 'identity'] }, extra: g });
  assert.ok(script.includes(`case "\${INST_ID:-}" in\n  'cam'|'all') camera=1 ;;`));
  assert.ok(script.includes(`case "\${INST_ID:-}" in\n  'all') mic=1 ;;`));
  assert.ok(script.includes(`case "\${INST_ID:-}" in\n  'all') screen=1 ;;`));
  assert.match(script, /for d in \/dev\/video\* \/dev\/media\* \/dev\/v4l; do \[ -e "\$d" \] && set -- --dev-bind "\$d" "\$d" "\$@"; done/);
  assert.match(script, /for d in \/dev\/bus\/usb \/dev\/hidraw\*/);
  assert.match(script, /\[ -n "\$disks" \] && set -- .*'--ro-bind-try' '\/etc\/fstab' '\/etc\/fstab'.* "\$@"/);
  assert.match(script, /if \[ -z "\$screen" \] && \[ -f "\$helper" \]/, 'given the screen: no Wayland security context');
  // nobody given anything: none of it
  const none = sb.linuxScript({ bwrap: 'bwrap', args: [] });
  assert.doesNotMatch(none, /camera=1|usb=1|disks=1|screen=1|identity=1|mic=1/);

  // Windows: the camera capability only for profiles given it
  const text = sb.windowsPolicy({ ro: [], rw: [], network: true, camera: ['cam'] });
  assert.ok(text.includes('cam\tcam\r\n'));
  assert.ok(!sb.windowsPolicy({ ro: [], rw: [], network: true }).includes('cam\t'));
});

test('bubblewrap missing: the install command of this Linux', () => {
  const cmd = (text) => sb.bwrapInstallCommand(() => text);
  assert.equal(cmd('NAME="CachyOS Linux"\nID=cachyos\nID_LIKE=arch\n'), 'sudo pacman -S bubblewrap');
  assert.equal(cmd('ID=steamos\nID_LIKE=arch\n'), 'sudo pacman -S bubblewrap');
  assert.equal(cmd('ID=ubuntu\nID_LIKE=debian\n'), 'sudo apt install bubblewrap');
  assert.equal(cmd('ID=linuxmint\nID_LIKE="ubuntu debian"\n'), 'sudo apt install bubblewrap');
  assert.equal(cmd('ID=bazzite\nID_LIKE="fedora"\n'), 'sudo dnf install bubblewrap');
  assert.equal(cmd('ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n'), 'sudo zypper install bubblewrap');
  assert.equal(cmd('ID=void\n'), 'sudo xbps-install bubblewrap');
  assert.equal(sb.bwrapInstallCommand(() => {
    throw new Error('no file');
  }), 'sudo apt install bubblewrap');
});

test('the wrapper: no Java agents, none of the person\'s keys, the system call filter, and limits when asked', () => {
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [], seccomp: '/u/sandbox/havihub-seccomp.bpf', limits: true, benchDir: '/d/libraries/havihub' });
  assert.match(script, /-javaagent\*\|-agentpath\*\|-agentlib\*\|-Xrun\*\|-Xbootclasspath\*\|-XX:OnError\*\|-XX:OnOutOfMemoryError\*\|-XX:VMOptionsFile\*\|-XX:Flags\*\|@\?\*\)/);
  assert.match(script, /for v in JAVA_TOOL_OPTIONS _JAVA_OPTIONS JDK_JAVA_OPTIONS; do/);
  assert.ok(script.includes("awk -v ok='-javaagent:/d/libraries/havihub/havihub-bench-'"));
  assert.match(script, /set -- --unsetenv "\$v" "\$@"/);
  assert.match(script, /exec 7<"\$sc"/);
  assert.match(script, /set -- --seccomp 7 "\$@"/);
  // dash (sh on Debian and Ubuntu) reads "exec 10<f" as a command named 10
  assert.doesNotMatch(script, /(^|[\s;])[0-9]{2,}[<>]/m);
  assert.match(script, /systemd-run --user --scope --quiet --collect --unit=havihub-game-\$\$ -p TasksMax=4096/);
  assert.match(script, /\n\$scope 'bwrap' \\\n/);
  // without limits nor a filter: neither
  const plain = sb.linuxScript({ bwrap: 'bwrap', args: [] });
  assert.doesNotMatch(plain, /systemd-run/);
  assert.match(plain, /\nsc=''\n/);
  // servers and LAN without web pages: the proxy outside, the guard inside
  const games = sb.linuxScript({ bwrap: 'bwrap', args: [], netMode: 'games', guard: '/u/sandbox/havihub-guard.py', proxy: '/u/sandbox/havihub-proxy.py' });
  assert.ok(games.includes("'/u/sandbox/havihub-proxy.py' \"$pdir/port\" 'mojang.com' 'minecraft.net' 'minecraftservices.com' 'minecraft-services.net'"));
  assert.ok(games.includes(`--block ${sb.WEB_PORTS.join(',')} --proxy "$proxyport" -- "$@"`));
  assert.ok(games.includes("[ -n \"$proxyport\" ] && set -- --ro-bind '/u/sandbox/havihub-guard.py' /run/havihub/havihub-guard.py \"$@\""));
  assert.doesNotMatch(plain, /havihub-proxy\.py/);
});

test('which variables the game doesn\'t get, and which agents it may have', () => {
  const { execFileSync } = require('node:child_process');
  let awk = '';
  for (const a of ['gawk', 'mawk', 'awk']) {
    try {
      execFileSync(a, ['BEGIN { exit 0 }']);
      awk = a;
      break;
    } catch {
      /* next */
    }
  }
  if (!awk) return;
  const env = { PATH: process.env.PATH, GITHUB_TOKEN: 'x', my_api_key: 'y', AWS_SECRET_ACCESS_KEY: 'z', SSH_AUTH_SOCK: 's', XAUTHORITY: 'keep', INST_ID: 'keep', DISPLAY: 'keep', LD_PRELOAD: '', MANGOHUD: 'keep' };
  const out = execFileSync(awk, [sb.SECRET_AWK], { env }).toString().trim().split('\n').sort();
  assert.deepEqual(out, ['AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'SSH_AUTH_SOCK', 'my_api_key']);
  const agent = (v) => {
    try {
      // the quote as awk's \047: Git for Windows' awk (MSYS) takes a ' in its
      // arguments for the start of a quoted one, and loses the rest
      execFileSync(awk, ['-v', 'ok=-javaagent:/d/libraries/havihub/havihub-bench-', '-v', 'q=\\047', sb.AGENT_AWK], { input: `${v}\n` });
      return 'ok';
    } catch {
      return 'refused';
    }
  };
  assert.equal(agent('-Xss2m -Dfile.encoding=UTF-8'), 'ok');
  assert.equal(agent('-javaagent:/d/libraries/havihub/havihub-bench-0123456789ab.jar=20261214-001122-a1b2c3'), 'ok');
  assert.equal(agent('"-javaagent:/d/libraries/havihub/havihub-bench-0123456789ab.jar=20261214-001122-a1b2c3"'), 'ok');
  assert.equal(agent('-javaagent:/home/a/evil.jar'), 'refused');
  assert.equal(agent('-javaagent:/d/libraries/havihub/havihub-bench-0123456789ab.jar=1 -agentpath:/x.so'), 'refused');
  assert.equal(agent("'-agentlib:jdwp=transport=dt_socket,server=y'"), 'refused');
  assert.equal(agent('-javaagent:/d/libraries/havihub/havihub-bench-../../evil.jar=1'), 'refused');
  // the old form of -agentlib, and a file of more options where any could be
  assert.equal(agent('-Xrunjdwp:transport=dt_socket,server=y,address=*:5005'), 'refused');
  assert.equal(agent('-XX:VMOptionsFile=/d/opts.txt'), 'refused');
  assert.equal(agent('-XX:Flags=/d/.hotspotrc'), 'refused');
  assert.equal(agent('-Xmx2G @/d/args.txt'), 'refused');
  assert.equal(agent('-Dmod.mail=me@example.com'), 'ok');
});

test('Windows: the limits go in the policy', () => {
  assert.match(sb.windowsPolicy({ ro: [], rw: [], network: true, limits: true }), /\r\nlimits\t1\r\n/);
  assert.doesNotMatch(sb.windowsPolicy({ ro: [], rw: [], network: true }), /limits/);
});

test('a profile that would start Java with an agent is found, in its own settings or the general ones', () => {
  const { javaAgents } = require('../src/main/prism/launchsettings');
  const { IniFile } = require('../src/main/util/ini');
  const own = new IniFile('[General]\nOverrideJavaArgs=true\nJvmArgs=-Xmx4G -javaagent:/x/a.jar -XX:+UseG1GC -agentlib:jdwp=transport=dt_socket\nOverrideEnv=true\nEnv="{\\"JAVA_TOOL_OPTIONS\\":\\"-agentpath:/lib/x.so\\",\\"OTHER\\":\\"-javaagent:no\\"}"\n');
  const global = new IniFile('[General]\nJvmArgs=-javaagent:global.jar\n');
  assert.deepEqual(javaAgents(own, global), [
    { key: 'JvmArgs', value: '-javaagent' },
    { key: 'JvmArgs', value: '-agentlib' },
    { key: 'Env JAVA_TOOL_OPTIONS', value: '-agentpath' },
  ]);
  // a profile with no settings of its own uses the general ones
  assert.deepEqual(javaAgents(new IniFile(''), global), [{ key: 'JvmArgs', value: '-javaagent' }]);
  // its own arguments, without agents, are what count
  assert.deepEqual(javaAgents(new IniFile('[General]\nOverrideJavaArgs=true\nJvmArgs=-XX:+UseZGC -Dfoo=-javaagent\n'), global), []);
  // quoted (the engine takes the quotes away), the old -Xrun, and the files
  // of more options Java reads
  const args = (a) => javaAgents(new IniFile(`[General]\nOverrideJavaArgs=true\nJvmArgs=${a}\n`), global).map((f) => f.value);
  assert.deepEqual(args('"-javaagent:x.jar"'), ['-javaagent']);
  assert.deepEqual(args('-Xrunjdwp:transport=dt_socket,server=y,address=*:5005'), ['-Xrun']);
  assert.deepEqual(args('-XX:VMOptionsFile=opts.txt -XX:Flags=f @args.txt'), ['-XX:VMOptionsFile', '-XX:Flags', '@…']);
  assert.deepEqual(args('-Dmail=me@example.com -Dx=@y'), []);
});

// The proxy of the network "Solo servidores y LAN" asks Havi Hub about a site
// that isn't Mojang's (app/firewall.js answers): denied, allowed for this
// game, or in the profile's list (not asked)
test('the games proxy asks about other sites and does what the answer says', { skip: process.platform === 'win32' || require('node:child_process').spawnSync('python3', ['-c', '1']).status !== 0, timeout: 60000 }, async () => {
  const { spawn } = require('node:child_process');
  const net = require('node:net');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-'));
  const ask = path.join(dir, 'ask');
  fs.mkdirSync(ask);
  const allow = path.join(dir, 'p.txt');
  fs.writeFileSync(allow, 'listed.havi.invalid\n');
  const script = path.join(dir, 'proxy.py');
  fs.writeFileSync(script, sb.PROXY_PY);
  const portFile = path.join(dir, 'port');
  const proc = spawn('python3', ['-I', '-S', script, portFile, '--ask', ask, '--allow', allow, '--profile', 'p', 'minecraft.net'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  proc.stderr.on('data', (d) => (err += d));
  const wait = async (fn, ms = 8000) => {
    const until = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > until) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  // a SOCKS5 connection to port 80 that sends an HTTP request for `host`
  const request = async (host) => {
    const port = Number(fs.readFileSync(portFile, 'utf8'));
    const s = net.connect(port, '127.0.0.1');
    await new Promise((r) => s.once('connect', r));
    s.write(Buffer.from([5, 1, 0]));
    s.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, 0, 80]));
    s.write(`GET / HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
    return new Promise((resolve) => {
      s.on('error', () => {});
      s.on('close', resolve);
      // (read: a socket nobody reads never says it closed)
      s.resume();
    });
  };
  try {
    await wait(() => fs.existsSync(portFile));
    // denied
    const closed = request('pack.havi.invalid');
    const req = await wait(() => fs.readdirSync(ask).find((f) => f.endsWith('.req')));
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(ask, req), 'utf8'))).sort(), ['at', 'host', 'port', 'profile']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ask, req), 'utf8')).host, 'pack.havi.invalid');
    fs.writeFileSync(path.join(ask, req.replace('.req', '.ans')), 'deny');
    await closed;
    await wait(() => err.includes('refused a connection from the game to pack.havi.invalid'));
    await wait(() => !fs.readdirSync(ask).length);
    // allowed for this game: no refusal (the connection itself fails: no such site)
    const second = request('skins.havi.invalid');
    const req2 = await wait(() => fs.readdirSync(ask).find((f) => f.endsWith('.req')));
    fs.writeFileSync(path.join(ask, req2.replace('.req', '.ans')), 'once');
    await second;
    // a site in the profile's list: no question
    await request('listed.havi.invalid');
    assert.deepEqual(fs.readdirSync(ask).filter((f) => f.endsWith('.req')), []);
    assert.ok(!err.includes('skins.havi.invalid') && !err.includes('listed.havi.invalid'), err);
  } finally {
    proc.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Each profile can have a network of its own (Opciones del perfil), the
// general one being the default
test('a profile\'s own network: in the Linux script by profile, and in the Windows policy', () => {
  const st = sb.settingsOf({ sandbox: { networkMode: 'games', netProfile: { vanilla: 'all', dudoso: 'none', raro: 'web?', '': 'none' } } });
  assert.deepEqual(st.netProfile, { vanilla: 'all', dudoso: 'none' });
  assert.equal(sb.netModeOf(st, 'vanilla'), 'all');
  assert.equal(sb.netModeOf(st, 'dudoso'), 'none');
  assert.equal(sb.netModeOf(st, 'otro'), 'games');
  // Linux: the network is chosen when the game starts, by its profile
  const sh = sb.linuxScript({ args: ['--ro-bind', '/usr', '/usr'], netMode: 'all', netProfile: { "it's mine": 'none', b: 'games' }, guard: '/g.py', proxy: '/p.py', netDir: '/n' });
  assert.match(sh, /^netmode=all$/m);
  assert.match(sh, /'it'\\''s mine'\) netmode=none ;;/);
  assert.match(sh, /'b'\) netmode=games ;;/);
  assert.match(sh, /if \[ "\$netmode" = games \]; then/);
  assert.match(sh, /\[ "\$netmode" = none \] && set -- --unshare-net --tmpfs \/run\/systemd\/resolve "\$@"/);
  // nothing for 'games' when no profile uses it
  assert.doesNotMatch(sb.linuxScript({ args: [], netMode: 'all' }), /netmode" = games|havihub-proxy\.XXXXXX/);
  // with 'games' as the general one, a profile with all the network skips it
  assert.match(sb.linuxScript({ args: [], netMode: 'games', netProfile: { a: 'all' } }), /^netmode=games$/m);
  // Windows: the profiles with and without network, besides the general one
  const pol = sb.windowsPolicy({ ro: [], rw: [], network: false, netOn: ['a'], netOff: ['b'] });
  assert.match(pol, /^net\t0\r$/m);
  assert.match(pol, /^neton\ta\r$/m);
  assert.match(pol, /^netoff\tb\r$/m);
  // servers and LAN only (Windows too): net 2, the profiles with it, and each one's proxy port
  const games = sb.windowsPolicy({ ro: [], rw: [], netMode: 'games', netGames: ['c'], proxies: { 'Mi perfil': 51234, bad: 0, 'x\ty': 1 } });
  assert.match(games, /^net\t2\r$/m);
  assert.match(games, /^netgames\tc\r$/m);
  assert.match(games, /^proxy\t51234\tMi perfil\r$/m);
  assert.doesNotMatch(games, /proxy\t0|x\ty/, 'a wrong port or id is left out');
});

test('Windows: each profile network of its own goes to the policy as the helper reads it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-winpolicy-'));
  try {
    const settings = sb.settingsOf({ sandbox: { enabled: true, networkMode: 'all', netProfile: { a: 'games', b: 'none', c: 'all' } } });
    await sb.writeSandbox({ dir, platform: 'win32', helperExe: 'C:\\hh\\havihub-sandbox.exe', settings, paths: { ro: [], rw: [] }, assetsDir: '', proxies: { a: 40000 } });
    const pol = fs.readFileSync(path.join(dir, `${sb.SANDBOX_NAME}.txt`), 'utf8');
    assert.match(pol, /^net\t1\r$/m);
    assert.match(pol, /^netgames\ta\r$/m);
    assert.match(pol, /^netoff\tb\r$/m);
    assert.match(pol, /^neton\tc\r$/m);
    assert.doesNotMatch(pol, /^neton\ta\r$/m, 'servers only is not the whole network any more');
    assert.match(pol, /^proxy\t40000\ta\r$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the per-profile network runs for real: the wrapper is valid shell for each mode', { skip: process.platform === 'win32' }, () => {
  const { spawnSync } = require('node:child_process');
  const sh = sb.linuxScript({ args: ['--ro-bind', '/usr', '/usr'], netMode: 'games', netProfile: { a: 'none', b: 'all' }, guard: '/g.py', proxy: '/p.py', netDir: '/n', seccomp: '' });
  const r = spawnSync('sh', ['-n'], { input: sh });
  assert.equal(r.status, 0, String(r.stderr));
});

// ---- the script run for real, with a stand-in for bubblewrap that says how it was called
const { spawnSync: runSync } = require('node:child_process');
const real = { skip: process.platform !== 'linux' };
function stage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-script-'));
  const root = path.join(dir, 'instances', "it's mine");
  const mc = path.join(root, 'minecraft');
  fs.mkdirSync(mc, { recursive: true });
  const bwrap = path.join(dir, 'bwrap');
  fs.writeFileSync(bwrap, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const run = (opts = {}, env = {}) => {
    const script = path.join(dir, 'run.sh');
    fs.writeFileSync(script, sb.linuxScript({ bwrap, args: [], profiles: [path.join(dir, 'instances')], path: process.env.PATH, ...opts }), { mode: 0o755 });
    return runSync('sh', [script, '--', 'java'], { env: { PATH: process.env.PATH, INST_ID: "it's mine", INST_DIR: root, INST_MC_DIR: mc, ...env }, encoding: 'utf8' });
  };
  return { dir, root, mc, run };
}

test('the Linux script starts only a profile: its folder, its name and its game folder go together', real, () => {
  const { dir, root, mc, run } = stage();
  try {
    assert.equal(run().status, 0);
    const other = path.join(dir, 'instances', 'Other');
    fs.mkdirSync(path.join(other, 'minecraft'), { recursive: true });
    for (const env of [{ INST_ID: '' }, { INST_ID: 'Other' }, { INST_MC_DIR: dir }, { INST_MC_DIR: `${mc}/..` }, { INST_MC_DIR: path.join(other, 'minecraft') }, { INST_DIR: dir, INST_ID: path.basename(dir), INST_MC_DIR: path.join(dir, 'minecraft') }, { INST_ID: '..', INST_DIR: `${root}/..`, INST_MC_DIR: `${root}/../minecraft` }]) {
      const r = run({ off: ['Other'] }, env);
      assert.equal(r.status, 1, JSON.stringify(env));
      assert.equal(r.stdout, '', JSON.stringify(env));
    }
    // the profiles' folder behind a link is the same one
    fs.symlinkSync(path.join(dir, 'instances'), path.join(dir, 'link'));
    const via = path.join(dir, 'link', "it's mine");
    assert.equal(run({}, { INST_DIR: via, INST_MC_DIR: path.join(via, 'minecraft') }).status, 0);
    assert.equal(run({ profiles: [path.join(dir, 'link')] }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the script goes by Havi Hub's PATH; the game gets the one of its profile", real, () => {
  const { dir, mc, run } = stage();
  try {
    fs.writeFileSync(path.join(mc, 'readlink'), '#!/bin/sh\necho bad >&2\n', { mode: 0o755 });
    const r = run({}, { PATH: `${mc}:${process.env.PATH}` });
    assert.equal(r.status, 0);
    assert.doesNotMatch(r.stderr, /bad/);
    assert.ok(r.stdout.includes(`--setenv\nPATH\n${mc}:${process.env.PATH}\n`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the programs the script calls look for their settings where Havi Hub's do; the game, where its profile says", real, () => {
  const { dir, mc, run } = stage();
  try {
    const session = { HOME: "/home/o'neil", XDG_RUNTIME_DIR: dir };
    const env = { XDG_CONFIG_HOME: `${mc}/a "b" $c`, XDG_DATA_DIRS: '/usr/share', HOME: session.HOME, XDG_RUNTIME_DIR: mc };
    // (what bubblewrap itself is started with, after what it is given)
    fs.appendFileSync(path.join(dir, 'bwrap'), 'echo "outside:$HOME|${XDG_CONFIG_HOME-none}|${XDG_DATA_DIRS-none}|$XDG_RUNTIME_DIR"\n');
    const r = run({ session }, env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(`outside:${session.HOME}|none|none|${dir}\n`), r.stdout);
    assert.ok(r.stdout.includes(`--setenv\nXDG_CONFIG_HOME\n${env.XDG_CONFIG_HOME}\n`));
    assert.ok(r.stdout.includes('--setenv\nXDG_DATA_DIRS\n/usr/share\n'));
    assert.ok(!/--setenv\n(HOME|XDG_RUNTIME_DIR)\n/.test(r.stdout), 'the same value is not set again');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a file shared with other profiles is read-only in its folder, and a copy of its own anywhere else', real, () => {
  const { dir, mc, run } = stage();
  try {
    const store = path.join(dir, 'store');
    fs.writeFileSync(store, 'shared');
    const at = (rel) => {
      fs.mkdirSync(path.dirname(path.join(mc, rel)), { recursive: true });
      fs.linkSync(store, path.join(mc, rel));
      return path.join(mc, rel);
    };
    const kept = at('mods/a b.jar');
    const copied = ['mods/1.20/sub.jar', 'mods/.dot.jar', "old 'mods'/x\ny.jar", 'x.jar', '.x/a', 'Mods/a.jar'].map(at);
    // a mods folder that leads somewhere else brings nothing from there
    fs.symlinkSync(dir, path.join(mc, 'shaderpacks'));
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    for (const f of copied) assert.deepEqual([fs.statSync(f).nlink, fs.readFileSync(f, 'utf8')], [1, 'shared'], f);
    assert.equal(fs.statSync(kept).ino, fs.statSync(store).ino);
    assert.ok(r.stdout.includes(`--ro-bind\n${kept}\n${kept}\n`));
    assert.ok(!r.stdout.includes('shaderpacks'));
    assert.deepEqual(fs.readdirSync(path.join(mc, 'mods')).sort(), ['.dot.jar', '1.20', 'a b.jar'], 'nothing left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('links the game opens: none without network, only what the game may reach without web pages', real, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-open-'));
  try {
    for (const d of ['ask', 'allow']) fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, 'allow', 'P.txt'), 'allowed.example\n');
    // the script's own functions, with an xdg-open that only says what it was given
    const fake = path.join(dir, 'bin');
    fs.mkdirSync(fake);
    fs.writeFileSync(path.join(fake, 'xdg-open'), `#!/bin/sh\necho "$1" >>'${dir}/opened'\n`, { mode: 0o755 });
    // (nobody is there to answer: a question ends at once)
    fs.writeFileSync(path.join(fake, 'sleep'), `#!/bin/sh\nfor f in '${dir}'/ask/*.req; do cat "$f" >>'${dir}/asked'; echo >>'${dir}/asked'; echo "$ANSWER" >"\${f%.req}.ans"; done\n`, { mode: 0o755 });
    const opened = (netMode, answer, ...urls) => {
      fs.rmSync(path.join(dir, 'opened'), { force: true });
      const script = sb.linuxScript({ args: [], netMode, netDir: dir, guard: '/g', proxy: '/p' });
      const mode = /^netmode=.*$/m.exec(script)[0];
      const body = script.slice(script.indexOf('\nfront='), script.indexOf('# Sound: a sound server'));
      const calls = urls.map((u) => `open_for_game '${u}'`).join('\n');
      const r = runSync('sh', ['-c', `${mode}\nmreal=/m\nireal=/i\n${body}\n${calls}\nwait\n`], { env: { PATH: `${fake}:${process.env.PATH}`, INST_ID: 'P', ANSWER: answer }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return fs.existsSync(path.join(dir, 'opened')) ? fs.readFileSync(path.join(dir, 'opened'), 'utf8').trim().split('\n').sort() : [];
    };
    const site = 'https://site.example/?q=1';
    assert.deepEqual(opened('all', '', site), [site]);
    assert.deepEqual(opened('none', 'always', site, 'https://www.minecraft.net/a'), []);
    const good = ['HTTPS://x', 'https://www.minecraft.net/a', 'https://minecraft.net?x', 'http://allowed.example:80/a'];
    assert.deepEqual(opened('games', 'deny', ...good), good.slice(1).sort());
    assert.deepEqual(opened('games', 'deny', site, 'https://minecraft.net@site.example/', 'https://minecraft.net.site.example/', 'https://xminecraft.net/', 'https://localhost/', 'https://a.example:8443/'), []);
    assert.match(fs.readFileSync(path.join(dir, 'asked'), 'utf8'), /^\{"profile":"P","host":"site\.example","port":443,"at":\d+\}$/m);
    assert.deepEqual(opened('games', 'once', site), [site]);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'ask')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('what the game asks to open is opened once, whatever the desktop is', real, () => {
  const { FRONT_PY, FRONT_HELPER } = require('../src/main/infront');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-front-'));
  try {
    fs.writeFileSync(path.join(dir, FRONT_HELPER), FRONT_PY);
    for (const n of ['xdg-open', 'swaymsg', 'hyprctl', 'niri', 'dbus-send']) fs.writeFileSync(path.join(dir, n), n === 'xdg-open' ? `#!/bin/sh\necho "$1" >>'${dir}/opened'\n` : '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    // no display, one that doesn't answer, and desktops whose own program fails
    for (const env of [{}, { DISPLAY: ':987' }, { WAYLAND_DISPLAY: 'w', XDG_CURRENT_DESKTOP: 'KDE' }, { WAYLAND_DISPLAY: 'w', SWAYSOCK: '/x' }, { WAYLAND_DISPLAY: 'w', HYPRLAND_INSTANCE_SIGNATURE: 'x' }, { WAYLAND_DISPLAY: 'w', NIRI_SOCKET: '/x' }]) {
      const r = runSync('python3', ['-I', '-S', path.join(dir, FRONT_HELPER), 'folder', '/a b/resourcepacks'], { env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, XDG_RUNTIME_DIR: dir, ...env }, encoding: 'utf8', timeout: 15000 });
      assert.equal(r.status, 0, r.stderr);
      for (let i = 0; i < 40 && !fs.existsSync(path.join(dir, 'opened')); i++) runSync('sleep', ['0.05']);
      assert.equal(fs.readFileSync(path.join(dir, 'opened'), 'utf8'), '/a b/resourcepacks\n', JSON.stringify(env));
      fs.rmSync(path.join(dir, 'opened'));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('of /dev/input, the controllers only: never a keyboard or a mouse', () => {
  const caps = {
    // a keyboard, a mouse, an Xbox gamepad, a joystick, a keyboard with a gamepad in it, one that can't be read
    event0: { key: '402000000 3803078f800d001 feffffdfffefffff fffffffffffffffe', abs: '0' },
    event1: { key: '1f0000 0 0 0 0', abs: '0' },
    event2: { key: '7cdb000000000000 0 0 0 0', abs: '3003f' },
    event3: { key: 'fff00000000 0 0 0 0', abs: '3' },
    event4: { key: '7cdb000000000000 0 0 fffffffffffffffe', abs: '3003f' },
    event6: { key: '7cdb000000000000 0 0 0 0', abs: '0' },
  };
  const readFile = (p) => {
    const m = /^\/sys\/class\/input\/(\w+)\/device\/capabilities\/(key|abs)$/.exec(p);
    return m && caps[m[1]] ? `${caps[m[1]][m[2]]}\n` : '';
  };
  const readdir = (d) => (d === '/dev/input' ? ['by-id', 'by-path', 'event0', 'event1', 'event2', 'event3', 'event4', 'event5', 'event6', 'js0', 'mice', 'mouse0'] : []);
  assert.deepEqual(sb.controllers({ readdir, readFile, wordBits: 64 }), ['/dev/input/event2', '/dev/input/event3', '/dev/input/js0']);
  const args = sb.linuxArgs({ ro: [], rw: [], network: true, env: {}, home: '/h', lstat: () => null, readdir, realpath: () => '', readFile });
  assert.ok(!args.includes('/dev/input') && !args.includes('/dev/input/event0') && args.includes('/dev/input/js0'));
  // written in words of 32 bits
  assert.deepEqual(sb.controllers({ readdir: () => ['event2'], readFile: (p) => (p.endsWith('key') ? '7cdb0000 0 0 0 0 0 0 0 0 0' : '3003f'), wordBits: 32 }), ['/dev/input/event2']);
});

test('a Downloads folder that is the home itself (or holds it) is not given to the game', () => {
  const settings = sb.settingsOf({ sandbox: { downloads: true } });
  const given = (dir) => sb.allowedPaths({ dataDir: '', engineExe: '', downloadsDir: dir, settings }).ro;
  const home = os.homedir();
  assert.deepEqual(given(home), []);
  assert.deepEqual(given(home + path.sep), []);
  assert.deepEqual(given(path.dirname(home)), []);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-home-'));
  try {
    fs.symlinkSync(home, path.join(tmp, 'link'), 'junction');
    assert.deepEqual(given(path.join(tmp, 'link')), [], 'nor through a link');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert.deepEqual(given(path.join(home, 'Descargas')), [path.join(home, 'Descargas')]);
});

test('the sound, the graphics cache and the capabilities of a sandboxed game on Linux', () => {
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [], cacheDir: '/d/cache/games', home: "/home/o'neil", netMode: 'games', guard: '/g', proxy: '/p' });
  // PulseAudio still in charge of the sound: its server, and not one of PipeWire's with no way out
  assert.match(script, /pulse\/pid/);
  assert.match(script, /"\$own" != pulseaudio \] && \[ -S "\$run\/pipewire-0" \]/);
  // a cache for each profile, and nothing else of the home folder
  assert.ok(script.includes(`--bind '/d/cache/games'"/$INST_ID" '/home/o'\\''neil/.cache'`));
  assert.doesNotMatch(sb.linuxScript({ bwrap: 'bwrap', args: [] }), /\.cache/);
  // the system's Python, though one of the person's own comes first in PATH
  assert.match(script, /for p in \/usr\/bin\/python3 \/bin\/python3/);
  const args = sb.linuxArgs({ ro: [], rw: [], network: true, env: {}, home: '/h', lstat: () => null, readdir: () => [], realpath: () => '' });
  assert.equal(args[args.indexOf('--cap-drop') + 1], 'ALL');
});

test('the Windows policy says which pages a game without web pages may open', () => {
  const policy = (o) => sb.windowsPolicy({ ro: [], rw: [], ...o }).split('\r\n').filter((l) => l.startsWith('link\t'));
  assert.deepEqual(policy({ netMode: 'games' }), sb.MOJANG_DOMAINS.map((d) => `link\t${d}`));
  assert.deepEqual(policy({ netGames: ['a'] }), sb.MOJANG_DOMAINS.map((d) => `link\t${d}`));
  assert.deepEqual(policy({}), []);
});

test('a mod\'s "save as" on Linux: what the game asks can\'t run anything nor go anywhere else', { skip: process.platform !== 'linux' }, (t) => {
  const { execFileSync } = require('node:child_process');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-dialog-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const saves = path.join(work, 'user data', 'sandbox', 'saves');
  const home = path.join(work, 'home');
  const mc = path.join(work, 'data', 'instances', 'P', 'minecraft');
  for (const d of [saves, home, path.join(work, 'bin'), path.join(work, 'ipc', 'answers'), path.join(work, 'given'), path.join(mc, 'exports')]) fs.mkdirSync(d, { recursive: true });
  // zenity's place: says what it was asked, and chooses the name it was given in Escritorio
  fs.writeFileSync(path.join(work, 'bin', 'zenity'), `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >>'${work}/asked'; case "$a" in --filename=*) f=\${a#--filename=} ;; esac; done\n[ -s '${work}/pick' ] && cat '${work}/pick' || printf '%s\\n' "${home}/\${f##*/}"\n`, { mode: 0o755 });
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [], shims: '/s', front: '', savesDir: saves, netMode: 'all', session: {} });
  const part = script.slice(script.indexOf("# (the desktop's own dialog"), script.indexOf('open_for_game() {'));
  const ask = (request, pick = '') => {
    fs.writeFileSync(path.join(work, 'pick'), pick);
    fs.rmSync(path.join(work, 'asked'), { force: true });
    for (const n of fs.readdirSync(path.join(work, 'ipc', 'answers'))) fs.rmSync(path.join(work, 'ipc', 'answers', n));
    for (const n of fs.readdirSync(saves)) fs.rmSync(path.join(saves, n));
    execFileSync('sh', ['-c', `ipc='${work}/ipc'; mreal='${mc}'; ireal='${path.dirname(mc)}'; INST_MC_DIR='${mc}'; INST_ID=P; handed='${work}/given'\n${part}\ndialog_for_game "$REQUEST"`], { env: { PATH: `${work}/bin:/usr/bin:/bin`, HOME: home, REQUEST: request }, cwd: work });
    const [n] = fs.readdirSync(path.join(work, 'ipc', 'answers'));
    return { answer: n ? fs.readFileSync(path.join(work, 'ipc', 'answers', n), 'utf8').trim() : null, asked: fs.existsSync(path.join(work, 'asked')), notes: fs.readdirSync(saves).filter((x) => x.endsWith('.txt') && x !== 'last.txt').map((x) => fs.readFileSync(path.join(saves, x), 'utf8').trim().split('\n')) };
  };
  const id = '0123456789abcdef';
  assert.deepEqual(ask(`save:${id} /x/clip.mp4`).notes, [['P', 'clip.mp4', path.join(home, 'clip.mp4')]]);
  // names that a shell, a program or a folder could take for something else
  for (const [name, as] of [
    ['$(touch pwned).mp4', '$(touch pwned).mp4'],
    ['`touch pwned`.mp4', '`touch pwned`.mp4'],
    ["a'; touch pwned; '.mp4", "a'; touch pwned; '.mp4"],
    ['--help.mp4', 'help.mp4'],
    ['../../../etc/x.mp4', 'x.mp4'],
    ['.. ..mp4', 'mp4'],
    ['a|b&c>d.mp4', 'a|b&c>d.mp4'],
  ]) {
    const r = ask(`save:${id} ${name}`);
    if (as === 'mp4') continue;
    assert.deepEqual([r.answer, r.notes[0] && r.notes[0][2]], [`name ${as}`, path.join(home, as)], name);
  }
  assert.ok(!fs.existsSync(path.join(work, 'pwned')) && !fs.existsSync(path.join(mc, 'pwned')));
  // programs, and requests that aren't one: no dialog at all
  for (const bad of [`save:${id} virus.exe`, `save:${id} x.desktop`, `save:${id} x.sh`, `save:${id} x.jar`, `save:${id} sin-final`, 'save:../../x a.mp4', 'save:0123 a.mp4', `save:${id.toUpperCase()} a.mp4`, `save:${id} a\u0007.mp4`]) {
    const r = ask(bad);
    assert.ok(!r.asked && !r.notes.length && (r.answer === null || r.answer === 'none'), bad);
  }
  // to open: a kind that isn't given, the accounts, a link
  const put = (p, s = 'x') => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, s), p);
  const accounts = put(path.join(work, 'data', 'accounts.json'));
  const config = put(path.join(work, 'user data', 'config.json'));
  const key = put(path.join(home, 'id_rsa'));
  const pic = put(path.join(home, 'casa ñ $(x).png'), 'picture');
  fs.symlinkSync(key, path.join(home, 'link.png'));
  for (const p of [accounts, config, key, path.join(home, 'link.png'), path.join(home, 'nope.png'), home]) assert.equal(ask(`pick:${id} /`, `${p}\n`).answer, 'no', p);
  assert.equal(ask(`pick:${id} /`, `${pic}\n`).answer, `given ${id}/casa ñ $(x).png`);
  assert.equal(fs.readFileSync(path.join(work, 'given', id, 'casa ñ $(x).png'), 'utf8'), 'picture');
});
