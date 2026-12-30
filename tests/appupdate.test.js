// Havi Hub's own updates (src/main/appupdate.js), against stand-ins for its
// releases on GitHub. The AppImages here are shell scripts that answer like
// the real one does when it is tried.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const http = require('../src/main/util/http');
const { AppUpdater, ownAppImage, sumOf, TRY_ARG, LATER_MS } = require('../src/main/appupdate');

const ways = require('../src/main/updateways');
const { NAMES } = ways;
const appImageName = NAMES.appimage;
const linux = process.platform === 'linux';
const REPO = 'https://github.com/havihub/HaviHub';
let tmp;
let n = 0;
test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-update-test-'));
});
test.after(async () => {
  http.setFetch(null);
  await fsp.rm(tmp, { recursive: true, force: true });
});

// a stand-in AppImage of a version; says: the version it says it is
const image = (version, { says = version, code = 0 } = {}) => Buffer.from(`#!/bin/sh\n# ${version}\n[ "$1" = "${TRY_ARG}" ] && echo "havihub ${says}" && exit ${code}\nexit 9\n${'#'.repeat(4096)}\n`);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// GitHub with these releases, { version: the AppImage's bytes }; the last one is the latest
function github(releases, { sums = {}, cut = false, onDownload, name = appImageName } = {}) {
  const asked = [];
  http.setFetch(async (input, init = {}) => {
    const url = String(input);
    asked.push(url);
    const versions = Object.keys(releases);
    const latest = versions[versions.length - 1];
    if (url === `${REPO}/releases/latest`) {
      assert.equal(init.redirect, 'manual');
      return new Response(null, { status: 302, headers: { location: latest ? `${REPO}/releases/tag/v${latest}` : `${REPO}/releases` } });
    }
    const m = /\/releases\/download\/v([^/]+)\/(.+)$/.exec(url);
    const file = m && releases[m[1]];
    if (!file) return new Response('', { status: 404 });
    if (m[2] === 'SHA256SUMS.txt') return new Response(sums[m[1]] === undefined ? `${sha(Buffer.from('x'))}  HaviHub-${m[1]}-other.exe\n${sha(file)}  ${name(m[1])}\n` : sums[m[1]]);
    if (m[2] !== name(m[1])) return new Response('', { status: 404 });
    if (onDownload) await onDownload();
    return new Response(cut ? file.subarray(0, 100) : file, { headers: { 'content-length': String(file.length) } });
  });
  return asked;
}

async function setup(opts = {}) {
  const dir = path.join(tmp, `case ${++n}`);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'HaviHub-1.7.131-linux-x86_64.AppImage');
  await fsp.writeFile(file, image('1.7.131'), { mode: 0o750 });
  const events = [];
  const set = { auto: true, game: false };
  const make = (more) =>
    new AppUpdater({
      version: '1.7.131',
      channel: 'appimage',
      file,
      arch: 'x64',
      settle: 20,
      stateFile: path.join(dir, 'state', 'update.json'),
      autoUpdate: () => set.auto,
      gameOpen: () => set.game,
      emit: (channel, payload) => channel !== 'update:status' && events.push([channel, payload.version]),
      ...opts,
      ...more,
    }).load();
  await fsp.mkdir(path.join(dir, 'state'));
  return { dir, file, events, set, make, u: await make(), version: () => /# (.+)/.exec(fs.readFileSync(file, 'utf8'))[1], names: () => fs.readdirSync(dir).filter((x) => x !== 'state') };
}
// the person said yes in the window
const yes = (u) => u.check({ asked: true, install: true });
const text = (st) => (st.error ? st.error.text : '');

test('the files it asks for are the ones the release has', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  // (electron-builder writes x64 as x86_64 in an AppImage's name)
  for (const t of [pkg.build.linux.artifactName, pkg.build.appImage.artifactName]) assert.equal(t.replace('${version}', '1.7.140').replace('${arch}', 'x86_64').replace('${ext}', 'AppImage'), appImageName('1.7.140'));
  const release = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8');
  assert.match(release, /sha256sum HaviHub-\* > SHA256SUMS\.txt/);
  assert.match(release, /gh release create "v\$VERSION" files\/\*/);
  assert.equal(pkg.repository.url, `${REPO}.git`);
});

test('the AppImage of another program is never taken for this one', () => {
  const own = { APPIMAGE: '/home/ana/HaviHub.AppImage', APPDIR: '/tmp/.mount_HaviHuAbc' };
  assert.equal(ownAppImage(own, '/tmp/.mount_HaviHuAbc/havihub'), own.APPIMAGE);
  // the .deb opened from a terminal that is itself an AppImage
  assert.equal(ownAppImage({ APPIMAGE: '/home/ana/Terminal.AppImage', APPDIR: '/tmp/.mount_Term1' }, '/opt/havihub/havihub'), '');
  assert.equal(ownAppImage({ ...own, APPDIR: '/tmp/.mount_Havi' }, '/tmp/.mount_HaviHuAbc/havihub'), '');
  assert.equal(ownAppImage({ APPIMAGE: own.APPIMAGE }, '/opt/havihub/havihub'), '');
  const cwd = process.cwd();
  process.chdir(path.parse(cwd).root); // (an empty folder name is not this one)
  assert.equal(ownAppImage({ APPIMAGE: own.APPIMAGE }, '/opt/havihub/havihub'), '');
  process.chdir(cwd);
  assert.equal(ownAppImage({}, '/opt/havihub/havihub'), '');
  // a temporary folder that is a link to another
  if (linux) {
    const real = path.join(tmp, 'real tmp', '.mount_HaviHuAbc');
    fs.mkdirSync(real, { recursive: true });
    fs.symlinkSync(path.join(tmp, 'real tmp'), path.join(tmp, 'link'));
    assert.equal(ownAppImage({ ...own, APPDIR: path.join(tmp, 'link', '.mount_HaviHuAbc') }, path.join(real, 'havihub')), own.APPIMAGE);
  }
});

test('a checksum is only the one of that file', () => {
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  assert.equal(sumOf(`${a}  other-x.AppImage\n${b} *x.AppImage\n`, 'x.AppImage'), b);
  assert.equal(sumOf(`${a}  x.AppImage.old\r\n${b}  y\r\n`, 'x.AppImage'), '');
  assert.equal(sumOf(`${'a'.repeat(63)}  x.AppImage`, 'x.AppImage'), '');
});

test('a new version takes the place of the AppImage, under the same name', { skip: !linux }, async () => {
  const c = await setup();
  const asked = github({ '1.7.132': image('1.7.132') });
  const st = await yes(c.u);
  assert.equal(st.error, null);
  assert.equal(st.ready, '1.7.132');
  assert.equal(c.version(), '1.7.132');
  assert.deepEqual(c.names(), [path.basename(c.file)], 'nothing is left next to it');
  assert.equal((await fsp.stat(c.file)).mode & 0o777, 0o750, 'who may run it stays');
  assert.deepEqual(c.events, [['update:ready', '1.7.132']]);
  // looked for again: it is already there
  const before = asked.length;
  assert.equal((await yes(c.u)).newer, false);
  assert.deepEqual(asked.slice(before), [`${REPO}/releases/latest`]);
});

test('a copy open while two versions come out ends with the last one', { skip: !linux }, async () => {
  const c = await setup();
  github({ '1.7.132': image('1.7.132') });
  await yes(c.u);
  github({ '1.7.133': image('1.7.133') });
  assert.equal((await yes(c.u)).ready, '1.7.133');
  assert.equal(c.version(), '1.7.133');
});

test('the same version, an older one, or none published: nothing changes', async () => {
  const c = await setup();
  for (const [releases, published] of [[{ '1.7.131': image('1.7.131') }, true], [{ '1.7.9': image('1.7.9') }, true], [{}, false]]) {
    const asked = github(releases);
    const st = await c.u.check();
    assert.deepEqual([st.newer, st.ready, st.error, st.published], [false, '', null, published]);
    assert.equal(asked.length, 1);
  }
  assert.equal(c.version(), '1.7.131');
});

test('damaged, cut or without its checksum: the old file stays as it was', { skip: !linux }, async () => {
  const cases = [
    [{ sums: { '1.7.132': `${'0'.repeat(64)}  ${appImageName('1.7.132')}\n` } }, /SHA-256 no coincide/],
    [{ cut: true }, /SHA-256 no coincide/],
    [{ sums: { '1.7.132': '' } }, /no trae cómo comprobar/],
  ];
  for (const [opts, message] of cases) {
    const c = await setup();
    const before = fs.statSync(c.file).ino;
    github({ '1.7.132': image('1.7.132') }, opts);
    const st = await yes(c.u);
    assert.match(text(st), message);
    assert.equal(st.ready, '');
    assert.equal(fs.statSync(c.file).ino, before);
    assert.equal(c.version(), '1.7.131');
    assert.deepEqual(c.names(), [path.basename(c.file)]);
  }
});

test('one that does not start here is not installed, nor offered again', { skip: !linux }, async () => {
  for (const bad of [image('1.7.132', { code: 1 }), image('1.7.132', { says: '1.7.100' }), Buffer.from('not a program')]) {
    const c = await setup();
    const asked = github({ '1.7.132': bad });
    assert.match(text(await yes(c.u)), /no pudo abrirse en este equipo/);
    assert.equal(c.version(), '1.7.131');
    assert.deepEqual(c.names(), [path.basename(c.file)]);
    // (the next start: only looked for; it is still there to be tried by hand)
    const u = await c.make();
    const before = asked.length;
    assert.equal((await u.check()).newer, true);
    assert.equal(asked.length, before + 1, 'only the look');
    assert.deepEqual(c.events, []);
    // the next version is offered
    github({ '1.7.133': image('1.7.133') });
    await u.check();
    assert.deepEqual(c.events, [['update:available', '1.7.133']]);
    assert.equal((await yes(u)).ready, '1.7.133');
  }
});

test('one that hangs when tried is ended', { skip: !linux }, async () => {
  const { tryStart } = require('../src/main/appupdate');
  const file = path.join(tmp, 'hangs');
  await fsp.writeFile(file, '#!/bin/sh\nsleep 60\n', { mode: 0o755 });
  const t0 = Date.now();
  assert.equal(await tryStart(file, '1.7.132', { timeout: 300 }), 'bad');
  assert.ok(Date.now() - t0 < 10000);
  // and when Havi Hub closes meanwhile, which is not the new version's fault
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 200);
  assert.equal(await tryStart(file, '1.7.132', { signal: ctrl.signal }), 'ended');
  // ended by the system (a shutdown, no memory left)
  await fsp.writeFile(file, '#!/bin/sh\nkill -9 $$\n');
  assert.equal(await tryStart(file, '1.7.132'), 'ended');
  // a good one that leaves something behind with its output open
  await fsp.writeFile(file, '#!/bin/sh\necho "havihub 1.7.132"\nsetsid sleep 20 &\n');
  assert.equal(await tryStart(file, '1.7.132'), 'ok');
  // something it left behind keeps its output open
  await fsp.writeFile(file, '#!/bin/sh\nsetsid sleep 20 &\nsleep 60\n');
  const t1 = Date.now();
  assert.equal(await tryStart(file, '1.7.132', { timeout: 300 }), 'bad');
  assert.ok(Date.now() - t1 < 5000);
});

test('nothing is downloaded until the person says yes', { skip: !linux }, async () => {
  const c = await setup();
  const asked = github({ '1.7.132': image('1.7.132') });
  const st = await c.u.check();
  assert.deepEqual([st.newer, st.latest, st.ready, st.news], [true, '1.7.132', '', `${REPO}/releases/tag/v1.7.132`]);
  assert.deepEqual(asked, [`${REPO}/releases/latest`]);
  assert.deepEqual(c.events, [['update:available', '1.7.132']]);
  assert.equal(c.version(), '1.7.131');
  assert.equal((await yes(c.u)).ready, '1.7.132');
  assert.equal(c.version(), '1.7.132');
  // looked for by hand: the page has its button, no window over it
  const d = await setup();
  assert.equal((await d.u.check({ asked: true })).newer, true);
  assert.deepEqual(d.events, []);
  // turned off, nothing is asked at all
  d.set.auto = false;
  const before = asked.length;
  await d.u.check();
  assert.equal(asked.length, before);
});

test('"Ahora no": that version is not offered again for some days, also after a restart; a newer one is', async (t) => {
  const c = await setup();
  github({ '1.7.132': image('1.7.132') });
  await c.u.check();
  await c.u.later();
  const u = await c.make();
  await u.check();
  assert.equal(c.events.length, 1);
  assert.equal(u.status().newer, true, 'it stays in Ajustes');
  github({ '1.7.133': image('1.7.133') });
  await u.check();
  assert.deepEqual(c.events[1], ['update:available', '1.7.133']);
  await u.later();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + LATER_MS + 1000);
  await u.check();
  assert.equal(c.events.length, 3);
  // (a clock that was days ahead when it was said doesn't silence it for long)
  t.mock.restoreAll();
  u.state.later = { version: '1.7.133', until: now + 100 * LATER_MS };
  await u.check();
  assert.equal(c.events.length, 4);
});

test('during a game it does not even look, and goes on when the game closes', async () => {
  const c = await setup();
  c.set.game = true;
  const asked = github({ '1.7.132': image('1.7.132') });
  await c.u.check();
  c.u.afterGame(); // (another game is still open)
  assert.deepEqual(asked, []);
  c.set.game = false;
  c.u.afterGame();
  await c.u.working;
  assert.deepEqual(c.events, [['update:available', '1.7.132']]);
});

test('a game opened during the download: not even tried until it closes', { skip: !linux }, async () => {
  const c = await setup();
  const mark = path.join(c.dir, 'state', 'tried');
  const body = Buffer.from(String(image('1.7.132')).replace('#!/bin/sh\n', `#!/bin/sh\ntouch '${mark}'\n`));
  github({ '1.7.132': body }, { onDownload: () => (c.set.game = true) });
  const done = yes(c.u);
  while (!c.u.holding) await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.u.status().holding, '1.7.132');
  c.u.afterGame(); // (another one is open)
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(mark), false);
  assert.equal(c.version(), '1.7.131');
  c.set.game = false;
  c.u.afterGame();
  assert.equal((await done).ready, '1.7.132');
  // and when Havi Hub closes with the game still open
  const d = await setup();
  github({ '1.7.132': image('1.7.132') }, { onDownload: () => (d.set.game = true) });
  const other = yes(d.u);
  while (!d.u.holding) await new Promise((r) => setTimeout(r, 10));
  d.u.stop();
  assert.equal((await other).error, null);
  assert.deepEqual(d.names(), [path.basename(d.file)]);
});

test('turned off and on again, or asked to install, while it is at work', { skip: !linux }, async () => {
  const c = await setup();
  let first = true;
  github({ '1.7.132': image('1.7.132') }, {
    onDownload: () => {
      if (!first) return;
      first = false;
      c.u.stop();
      c.again = yes(c.u);
    },
  });
  await yes(c.u);
  assert.equal((await c.again).ready, '1.7.132');
  // a look that would only offer it, and the button pressed meanwhile
  const d = await setup();
  d.set.auto = false;
  github({ '1.7.132': image('1.7.132') });
  const look = d.u.check({ asked: true });
  const install = d.u.check({ asked: true, install: true });
  assert.equal((await look).ready, '');
  assert.equal((await install).ready, '1.7.132');
});

test('turned off while another call waits for it: that one does not go on', { skip: !linux }, async () => {
  const c = await setup();
  let joined;
  const asked = github({ '1.7.132': image('1.7.132') }, {
    onDownload: () => {
      joined = c.u.check({ asked: true, install: true });
      c.set.auto = false;
      c.u.stop();
    },
  });
  await yes(c.u);
  assert.equal((await joined).ready, '');
  assert.equal(asked.filter((x) => x.endsWith('.AppImage')).length, 1);
  assert.equal(c.version(), '1.7.131');
});

test('a game opened while the new one is tried: it takes its place when it closes', { skip: !linux }, async () => {
  const c = await setup();
  const mark = path.join(c.dir, 'state', 'tried');
  c.u.tryEnv = () => ((c.set.game = true), process.env);
  github({ '1.7.132': Buffer.from(String(image('1.7.132')).replace('#!/bin/sh\n', `#!/bin/sh\ntouch '${mark}'\n`)) });
  const done = yes(c.u);
  while (!c.u.holding) await new Promise((r) => setTimeout(r, 10));
  assert.equal(fs.existsSync(mark), true);
  assert.equal(c.version(), '1.7.131');
  c.set.game = false;
  c.u.afterGame();
  assert.equal((await done).ready, '1.7.132');
});

test('ended by the system twice when tried: not offered again', { skip: !linux }, async () => {
  const c = await setup();
  github({ '1.7.132': Buffer.from('#!/bin/sh\nkill -9 $$\n') });
  for (let i = 0; i < 2; i++) {
    assert.match(text(await yes(await c.make())), /no pudo abrirse en este equipo/);
    c.events.length = 0;
    await (await c.make()).check();
    assert.equal(c.events.length, i ? 0 : 1); // (once: it can happen to a good one)
  }
});

test('a file that can not be replaced after all: by hand from then on', { skip: !linux }, async (t) => {
  const c = await setup();
  const asked = github({ '1.7.132': image('1.7.132') });
  const rename = fsp.rename;
  t.mock.method(fsp, 'rename', (from, to) => (to === c.file ? Promise.reject(Object.assign(new Error('no'), { code: 'EPERM' })) : rename(from, to)));
  const st = await yes(c.u);
  assert.deepEqual([st.mode, st.locked, st.ready], ['manual', true, '']);
  const u = await c.make(); // the next start
  assert.equal((await yes(u)).mode, 'manual');
  assert.equal(asked.filter((x) => x.endsWith('.AppImage')).length, 1);
  // put somewhere else, it updates again
  t.mock.restoreAll();
  await fsp.copyFile(c.file, `${c.file}.copy`);
  await fsp.rename(`${c.file}.copy`, c.file);
  assert.equal((await yes(await c.make())).ready, '1.7.132');
});

test("someone else's file in a folder like /tmp: only told", { skip: !linux || process.getuid() === 0 }, async (t) => {
  const c = await setup();
  const stat = fsp.stat;
  t.mock.method(fsp, 'stat', async (p) => {
    const st = await stat(p);
    if (p === c.dir) Object.assign(st, { mode: st.mode | 0o1000, uid: 0 });
    if (p === c.file) st.uid = 0;
    return st;
  });
  assert.equal((await c.make()).mode, 'manual');
});

test('changed on the disk after the download: not even tried', { skip: !linux }, async () => {
  const c = await setup();
  github({ '1.7.132': image('1.7.132') }, { onDownload: () => (c.set.game = true) });
  const done = yes(c.u);
  while (!c.u.holding) await new Promise((r) => setTimeout(r, 10));
  const part = c.names().find((x) => x.startsWith('.havihub-update-'));
  fs.appendFileSync(path.join(c.dir, part), '\n# more\n');
  c.set.game = false;
  c.u.afterGame();
  assert.match(text(await done), /SHA-256 no coincide/);
  assert.equal(c.version(), '1.7.131');
});

test('a repository that changed its name is followed; any other address is an error', async () => {
  const c = await setup();
  let to = 'https://github.com/other/Name/releases/latest';
  http.setFetch(async (input) => new Response(null, { status: 301, headers: { location: String(input).includes('/other/') ? 'https://github.com/other/Name/releases/tag/v1.7.100' : to } }));
  const st = await c.u.check();
  assert.deepEqual([st.latest, st.published, st.error], ['1.7.100', true, null]);
  for (to of ['https://github.com/login', `${REPO}/releases/latest`]) assert.match(text(await c.u.check()), /GitHub no respondió bien/);
});

test('stopped half way (turned off, or Havi Hub closing): no trace, and no error', { skip: !linux }, async () => {
  const c = await setup();
  github({ '1.7.132': image('1.7.132') }, { onDownload: () => c.u.stop() });
  const st = await yes(c.u);
  assert.deepEqual([st.error, st.ready], [null, '']);
  assert.equal(c.version(), '1.7.131');
  assert.deepEqual(c.names(), [path.basename(c.file)]);
});

test('what an update cut by a crash left is removed at the next start, and nothing else', { skip: !linux }, async () => {
  const c = await setup();
  const gone = 4194304 + 7; // (no such process: above the highest number Linux gives)
  const other = `.havihub-update-1.7.132-${process.ppid}-ab12.AppImage.part`; // another copy, at work
  for (const name of [`.havihub-update-1.7.132-${gone}-ab12.AppImage`, `.havihub-update-1.7.132-${gone}-ab12.AppImage.part`, `.havihub-update-1.7.132-${gone}-ab12.AppImage.2.part`, other, '.havihub-update-notes', 'world.zip']) await fsp.writeFile(path.join(c.dir, name), 'x');
  await c.make();
  assert.deepEqual(c.names().sort(), [other, '.havihub-update-notes', path.basename(c.file), 'world.zip'].sort());
  fs.utimesSync(path.join(c.dir, other), 1, 1);
  await c.make();
  assert.ok(!c.names().includes(other), 'nor one from days ago');
});

test('a file moved or replaced by hand meanwhile is left alone', { skip: !linux }, async () => {
  const c = await setup();
  github({ '1.7.132': image('1.7.132') }, {
    onDownload: async () => {
      await fsp.writeFile(`${c.file}.new`, image('1.7.140'), { mode: 0o755 });
      await fsp.rename(`${c.file}.new`, c.file);
    },
  });
  assert.match(text(await yes(c.u)), /cambió de lugar o de versión/);
  assert.equal(c.version(), '1.7.140');
  // (and not downloaded again for nothing)
  const asked = github({ '1.7.140': image('1.7.140'), '1.7.141': image('1.7.141') });
  await yes(c.u);
  assert.equal(asked.length, 1);
  const d = await setup();
  github({ '1.7.132': image('1.7.132') }, { onDownload: () => fsp.rename(d.file, `${d.file}.moved`) });
  assert.match(text(await yes(d.u)), /cambió de lugar o de versión/);
  assert.deepEqual(d.names(), [`${path.basename(d.file)}.moved`]);
});

test('opened through a link: the file changes and the link stays', { skip: !linux }, async () => {
  const c = await setup();
  const link = path.join(c.dir, 'state', 'havihub');
  await fsp.symlink(c.file, link);
  const u = await new AppUpdater({ version: '1.7.131', channel: 'appimage', file: link, arch: 'x64', stateFile: path.join(c.dir, 'state', 'b.json') }).load();
  github({ '1.7.132': image('1.7.132') });
  assert.equal((await yes(u)).ready, '1.7.132');
  assert.equal(fs.readlinkSync(link), c.file);
  assert.equal(c.version(), '1.7.132');
});

test('in a folder it cannot write to: told, not downloaded', { skip: !linux || process.getuid() === 0 }, async () => {
  const c = await setup();
  await fsp.chmod(c.dir, 0o555);
  try {
    const asked = github({ '1.7.132': image('1.7.132') });
    for (let i = 0; i < 2; i++) {
      const u = await c.make();
      const st = await u.check();
      assert.deepEqual([st.mode, st.locked, st.newer, st.ready], ['manual', true, true, '']);
    }
    assert.deepEqual(c.events, [['update:available', '1.7.132'], ['update:available', '1.7.132']]);
    assert.ok(asked.every((x) => x.endsWith('/latest')));
  } finally {
    await fsp.chmod(c.dir, 0o755);
  }
});

test('a copy that can not replace itself is told, never changed; the source code does nothing', async () => {
  const no = { canInstallDeb: async () => false };
  for (const [channel, mode, asks] of [['deb', 'manual', 1], ['unpacked', 'manual', 1], ['portable', 'manual', 1], ['source', 'none', 0], ['', 'none', 0]]) {
    const c = await setup({ channel, file: '', way: no });
    const asked = github({ '1.7.132': image('1.7.132') });
    const st = await yes(c.u);
    assert.deepEqual([st.mode, st.locked, st.newer, asked.length], [mode, false, Boolean(asks), asks], channel);
  }
  // another kind of processor has no files of its own
  const c = await setup({ channel: 'setup', arch: 'arm64', dir: path.join(tmp, 'arm') });
  assert.equal(c.u.mode, 'manual');
});

// ---- the other kinds of copies (updateways.js)
test('the names of the files are the ones the build gives them', () => {
  const { build } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const named = (t, arch, ext) => t.replace('${version}', '1.7.140').replace('${arch}', arch).replace('${ext}', ext);
  assert.equal(named(build.nsis.artifactName, 'x64', 'exe'), NAMES.setup('1.7.140'));
  assert.equal(named(build.portable.artifactName, 'x64', 'exe'), NAMES.portable('1.7.140'));
  assert.equal(named(build.linux.artifactName, 'amd64', 'deb'), NAMES.deb('1.7.140'));
  assert.match(ways.DEB_SCRIPT, new RegExp(`Package\\)" = ${build.deb.packageName} `));
});

test('Windows, installed: the installer waits, checked, and runs only when Havi Hub closes for it', async () => {
  const started = [];
  const way = { startSetup: (f) => started.push(f) };
  const dir = path.join(tmp, 'updates 1');
  const c = await setup({ channel: 'setup', file: '', dir, way });
  assert.equal(c.u.mode, 'auto');
  const setupExe = Buffer.from('an installer');
  github({ '1.7.132': setupExe }, { name: NAMES.setup });
  const st = await yes(c.u);
  assert.deepEqual([st.ready, st.error], ['1.7.132', null]);
  assert.deepEqual(c.events, [['update:ready', '1.7.132']]);
  const [file] = fs.readdirSync(dir);
  assert.match(file, /^\.havihub-update-1\.7\.132-\d+-[0-9a-f]+\.exe$/);
  assert.deepEqual(started, []);
  // Havi Hub closed without restarting: it is still there at the next start
  const u = await c.make();
  assert.equal(u.status().ready, '1.7.132');
  assert.deepEqual(fs.readdirSync(dir), [file]);
  const start = await u.beforeRestart();
  assert.deepEqual(started, []);
  start();
  assert.deepEqual(started, [path.join(dir, file)]);
  // changed meanwhile: not run
  fs.appendFileSync(path.join(dir, file), 'x');
  await assert.rejects(u.beforeRestart(), /SHA-256 no coincide/);
  assert.equal(u.status().ready, '');
  assert.equal(started.length, 1);
  // and once that version is the one installed, its installer goes
  const d = await setup({ channel: 'setup', file: '', dir, way });
  github({ '1.7.132': setupExe }, { name: NAMES.setup });
  await yes(d.u);
  const now = await d.make({ version: '1.7.132' });
  assert.equal(now.status().ready, '');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the installer is started without questions, apart from Havi Hub, and opens it at the end', () => {
  const calls = [];
  ways.startSetup('C:\\u\\x.exe', { start: (...a) => (calls.push(a), { on() {}, unref: () => calls.push('unref') }) });
  assert.deepEqual(calls, [['C:\\u\\x.exe', ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }], 'unref']);
});

test('Windows, portable: the new .exe waits next to it, and takes its place when Havi Hub closes', async () => {
  const started = [];
  const dir = path.join(tmp, 'updates portable');
  const way = { swapHelper: async (d) => path.join(d, ways.SWAPPER), startSwap: (...a) => started.push(a) };
  const c = await setup({ channel: 'portable', dir, way });
  const real = fs.realpathSync.native(c.file); // (a short Windows name, whole)
  github({ '1.7.132': image('1.7.132') }, { name: NAMES.portable });
  assert.equal((await yes(c.u)).ready, '1.7.132');
  assert.equal(c.version(), '1.7.131', 'the one that is open is not touched');
  const part = c.names().find((x) => x.startsWith('.havihub-update-'));
  assert.match(part, /\.exe$/);
  // closed without restarting: it is still there, and used when it restarts
  const u = await c.make();
  assert.equal(u.status().ready, '1.7.132');
  const start = await u.beforeRestart();
  assert.deepEqual(started, []);
  start();
  assert.deepEqual(started, [[path.join(dir, ways.SWAPPER), path.join(path.dirname(real), part), real]]);
  // the new one opens: nothing is left waiting
  await fsp.rename(path.join(c.dir, part), c.file);
  const now = await c.make({ version: '1.7.132' });
  assert.equal(now.status().ready, '');
  assert.equal(c.version(), '1.7.132');
  assert.equal(c.names().length, 1);
});

test('the program that replaces the portable .exe is run from a folder that stays', async () => {
  const resources = path.join(tmp, 'resources');
  await fsp.mkdir(resources, { recursive: true });
  await fsp.writeFile(path.join(resources, ways.SWAPPER), 'helper');
  const dir = path.join(tmp, 'swap dir');
  const helper = await ways.swapHelper(dir, resources);
  assert.equal(fs.readFileSync(helper, 'utf8'), 'helper');
  assert.equal(await ways.swapHelper(dir, resources), helper, 'again, over the one there was');
  const calls = [];
  ways.startSwap(helper, 'new', 'old', { start: (...a) => (calls.push(a), { on() {}, unref() {} }) });
  assert.deepEqual(calls, [[helper, ['--replace', 'new', 'old'], { detached: true, stdio: 'ignore', cwd: dir }]]);
});

test('.deb: the system installs it, and only the package that is asked for', { skip: !linux }, async () => {
  const dir = path.join(tmp, 'updates deb');
  const calls = [];
  const way = { canInstallDeb: async () => true, installDeb: async (f, h) => calls.push([path.dirname(f), h, fs.readFileSync(f, 'utf8')]) };
  const c = await setup({ channel: 'deb', file: '', dir, way });
  github({ '1.7.132': Buffer.from('a package') }, { name: NAMES.deb });
  assert.equal((await yes(c.u)).ready, '1.7.132');
  assert.deepEqual(calls, [[dir, sha(Buffer.from('a package')), 'a package']]);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(await c.u.beforeRestart(), null);
  // the password is not given, or the system can't: it says so
  for (const [code, err, message] of [[126, '', /contraseña de administrador/], [127, 'Request dismissed', /contraseña de administrador/], [65, '', /changed/], [100, 'E: dpkg', /no pudo instalar el paquete/]]) await assert.rejects(ways.installDeb('/x', 'y', { exec: async () => ({ code, out: '', err }) }), message);
});

test("the administrator's part takes only the very file that was checked, of Havi Hub's package", { skip: !linux || !fs.existsSync('/usr/bin/dpkg-deb') }, async () => {
  const work = path.join(tmp, 'deb');
  const bin = path.join(work, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(work, 'apt.log');
  fs.writeFileSync(path.join(bin, 'apt-get'), `#!/bin/sh\necho "$@" >> '${log}'\n`, { mode: 0o755 });
  const make = (name) => {
    const root = path.join(work, name);
    fs.mkdirSync(path.join(root, 'DEBIAN'), { recursive: true });
    fs.writeFileSync(path.join(root, 'DEBIAN', 'control'), `Package: ${name}\nVersion: 1\nArchitecture: all\nMaintainer: x <x@example.invalid>\nDescription: x\n`);
    const file = path.join(work, `it's ${name}.deb`);
    require('node:child_process').execFileSync('dpkg-deb', ['-b', root, file], { stdio: 'ignore' });
    return [file, sha(fs.readFileSync(file))];
  };
  const run = (file, sum) => require('node:child_process').spawnSync('/bin/sh', ['-c', ways.DEB_SCRIPT, 'havihub', file, sum], { env: { PATH: `${bin}:${process.env.PATH}` } }).status;
  const [mine, sum] = make('havihub');
  const [other, otherSum] = make('something');
  assert.equal(run(mine, '0'.repeat(64)), 65);
  assert.equal(run(other, otherSum), 65);
  assert.equal(fs.existsSync(log), false);
  assert.equal(run(mine, sum), 0);
  assert.match(fs.readFileSync(log, 'utf8'), /^install -y \/var\/tmp\/havihub-update-\w+\/havihub\.deb\n$/);
});

test('an answer that is not from GitHub, or no answer', async () => {
  const c = await setup();
  http.setFetch(async () => new Response(null, { status: 302, headers: { location: 'https://example.com/releases/tag/v9.9.9' } }));
  assert.match(text(await c.u.check()), /GitHub no respondió bien/);
  http.setFetch(async () => {
    throw new TypeError('fetch failed');
  });
  assert.match(text(await c.u.check()), /No hay conexión con GitHub/);
  http.setFetch(async () => new Response(null, { status: 302, headers: { location: `${REPO}/releases/tag/nightly` } }));
  assert.deepEqual([(await c.u.check()).newer, c.u.error], [false, null]);
  assert.equal(c.version(), '1.7.131');
});
