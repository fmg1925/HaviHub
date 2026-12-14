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
  assert.deepEqual(sb.settingsOf({}), { enabled: true, network: true, downloads: false, folders: [], off: [] });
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
  assert.match(script, /--ro-bind "\$shims" \/run\/havihub\/bin --bind "\$ipc\/open" \/run\/havihub\/ipc\/open --setenv PATH "\/run\/havihub\/bin:/);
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
  assert.match(script, /xdg-open "\$f"/);
  // the game's exit code comes back, and the pipe closes with it
  assert.match(script, /"\$@" 9>&-\ncode=\$\?\nexec 9>&-\n(?:.*\n){0,2}exit \$code/);
  assert.match(sb.OPEN_SHIM, /\/run\/havihub\/ipc\/open/);
});

test('files shared with other profiles (store hard links) are mounted read-only in the sandbox', () => {
  const script = sb.linuxScript({ bwrap: 'bwrap', args: [] });
  assert.match(script, /for d in mods resourcepacks shaderpacks; do/);
  assert.match(script, /n=\$\(stat -c %h -- "\$f"/);
  assert.match(script, /set -- --ro-bind "\$f" "\$f" "\$@"/);
});

test('no game gets the microphones nor the cameras, except a profile with a voice chat mod', () => {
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
  assert.ok(script.includes(`case "\${INST_ID:-}" in\n  'Voz'|'Mi '\\''perfil'\\'\'') mic=1 ;;`));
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

test('a voice chat mod is found by its mod ID or its page, and only while it is on', () => {
  assert.equal(sb.usesMicrophone([{ modId: 'sodium' }, { modId: 'voicechat', enabled: true }]), true);
  assert.equal(sb.usesMicrophone([{ modId: 'plasmovoice' }]), true);
  assert.equal(sb.usesMicrophone([{ modId: '', meta: { slug: 'simple-voice-chat' } }]), true);
  assert.equal(sb.usesMicrophone([{ modId: 'voicechat', enabled: false }]), false);
  assert.equal(sb.usesMicrophone([{ modId: 'sodium' }, { modId: 'iris', meta: { slug: 'iris' } }]), false);
  assert.equal(sb.usesMicrophone([]), false);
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

    const exists = new Set(['/etc/machine-id', '/etc/fstab', '/proc/cmdline', '/proc/partitions', '/proc/swaps', '/sys/devices/pci0/usb1/1-6/product', '/sys/devices/pci0/usb1/1-6/serial']);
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
