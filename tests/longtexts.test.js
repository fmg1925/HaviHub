// Texts that a mod, a pack or a server can write (the game's log, a jar's
// description, a metadata file) are read in time that grows with their size
// and no more: one long line can't leave Havi Hub waiting.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yazl = require('yazl');
const { diagnose } = require('../src/main/crashdoctor');
const { diagnoseLog } = require('../src/shared/logdiag');
const { quitIn, GameState } = require('../src/main/gamestate');
const { engineLineForTests: engineLine } = require('../src/main/prism/gameconsole');
const { tomlFileName } = require('../src/main/util/safepath');
const { readModInfo } = require('../src/main/prism/content');

const N = 256 * 1024;
const long = (s) => s.repeat(Math.ceil(N / s.length)).slice(0, N);
// (one that grows with the square takes many seconds with this much text, one
// that doesn't a few hundredths: the limit leaves room for a slow computer)
const LIMIT = 2500;
function quick(what, fn) {
  const t = process.hrtime.bigint();
  fn();
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < LIMIT, `${what}: ${Math.round(ms)} ms`);
}

test('the crash doctor and the notes above a log, with any text', () => {
  const refused = [
    `Mod 'a' (a) 1 requires ${long('a of ')}`,
    long("Mod 'a' (a) 1 requires b of "),
    long("Mod '"),
    `Mod '${long("a' (a")}`,
    `Mod 'a' (a) 1 is incompatible with ${long("'")}`,
    long("Mod 'a' (a) 1 requires any version of 'b' (b "),
  ];
  const doctor = {
    'Duplicate mods': long("Duplicate mods a'"),
    'Duplicate mods, lines': long("Duplicate mods\n'a"),
    'Config file': long('Config file '),
    'Failed to load config': long('Failed to load config '),
    'Failed to load config config/': long('Failed to load config config/a'),
    'the video card': `SIGSEGV ${long('ig')}`,
    Mixin: long('Mixin ['),
    'MixinApplyError: Mixin': long('MixinApplyError: Mixin [a.'),
    'Suspected Mods, spaces': `Suspected Mods:${long(' ')}`,
    'Suspected Mods, lines': `---- Minecraft Crash Report ----\nSuspected Mods:${long('\n')}`,
    'Mod ID': long("Mod ID: 'a', Requested by: 'b', Expected range: '"),
  };
  const notes = [' \n', '\n', ' ', 'a', 'a : [', 'modid ', '- Install a, version ', "Mod ID: 'a', Requested by: 'b', "].map((s) => `Missing Mods:\n${long(s)}`);
  for (const [i, text] of refused.entries()) quick(`refused ${i}`, () => (diagnose(text), diagnoseLog(text)));
  for (const [what, text] of Object.entries(doctor)) quick(what, () => diagnose(text));
  for (const text of notes) quick(JSON.stringify(text.slice(13, 40)), () => diagnoseLog(text));
});

test("the game's log and the engine's, with any line", () => {
  for (const s of ['[', '[a]', '[a] ', ' ', '\n', '[a] Stopping!', '(', '[a] [b] (']) {
    quick(`log ${JSON.stringify(s)}`, () => {
      quitIn(long(s));
      new GameState().lines('p', long(s).split('\n'));
    });
  }
  for (const s of [' ', '(', '(a:1', '(a:1) ', '1']) quick(`engine ${JSON.stringify(s)}`, () => engineLine(`1 Warning:${long(s)}x`));
});

test("a mod's or a pack's description, with any text", async () => {
  for (const s of ['\n', ' ', ' \n', 'filename = "', 'filename = "\\', "filename = '", 'a.', '[a]\n', '#']) quick(`metadata ${JSON.stringify(s)}`, () => tomlFileName(long(s)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'longtexts-'));
  try {
    for (const [i, s] of ['\n', ' \n', ' ', 'modId="', 'clientSideOnly ', 'displayTest = '].entries()) {
      const file = path.join(dir, `m${i}.jar`);
      const z = new yazl.ZipFile();
      z.addBuffer(Buffer.from(`not toml\n${long(s)}`), 'META-INF/mods.toml');
      z.end();
      await new Promise((r) => z.outputStream.pipe(fs.createWriteStream(file)).on('close', r));
      const t = Date.now();
      await readModInfo(file);
      assert.ok(Date.now() - t < LIMIT, `mods.toml ${JSON.stringify(s)}: ${Date.now() - t} ms`);
    }
    // and one that isn't right TOML is still understood
    const file = path.join(dir, 'ok.jar');
    const z = new yazl.ZipFile();
    z.addBuffer(Buffer.from('license\n[[mods]]\n  modId = "x"\n  version="1.0"\n  displayName= "El mod"\n  displayTest="IGNORE_SERVER_VERSION"\n'), 'META-INF/mods.toml');
    z.end();
    await new Promise((r) => z.outputStream.pipe(fs.createWriteStream(file)).on('close', r));
    const info = await readModInfo(file);
    assert.deepEqual([info.modId, info.version, info.name, info.env], ['x', '1.0', 'El mod', 'client']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
