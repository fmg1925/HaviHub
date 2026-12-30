// What a profile runs on this computer (prism/launchsettings.js), read as the
// engine reads it (util/ini.js), however its instance.cfg is written
const test = require('node:test');
const assert = require('node:assert/strict');
const { IniFile, qtBool } = require('../src/main/util/ini');
const ls = require('../src/main/prism/launchsettings');

const cfgOf = (...lines) => new IniFile(['[General]', 'ConfigVersion=1.3', ...lines].join('\n') + '\n');
const keys = (cfg) => ls.riskyLaunchSettings(cfg).map((f) => f.key);

test("a switch is on as the engine takes it: anything but nothing, 0 and false", () => {
  for (const v of [true, 'true', '1', 'TRUE', 'yes', '@ByteArray(true)', '@String(1)', '@Variant(x)', ['a', 'b']]) assert.equal(qtBool(v), true, String(v));
  for (const v of [false, 'false', 'False', '0', '', null, undefined, '@ByteArray(false)', '@ByteArray()']) assert.equal(qtBool(v), false, String(v));
});

test("a profile's commands are found and taken out with every way to turn them on", () => {
  for (const on of ['true', '1', 'TRUE', '"true"', '@ByteArray(true)', 'tr\\x75e']) {
    const cfg = cfgOf(`OverrideCommands=${on}`, 'PreLaunchCommand=some program', 'MaxMemAlloc=4096');
    assert.deepEqual(keys(cfg), ['PreLaunchCommand'], on);
    assert.equal(ls.ownCommands(cfg), true);
    assert.equal(ls.dropLaunchSettings(cfg), 1);
    assert.deepEqual(keys(new IniFile(cfg.toString())), [], on);
    assert.equal(cfg.get('MaxMemAlloc'), '4096');
  }
  for (const off of ['false', '0', '']) assert.deepEqual(keys(cfgOf(`OverrideCommands=${off}`, 'PreLaunchCommand=x')), [], off);
});

test('the command before the profile loads counts too', () => {
  const cfg = cfgOf('OverrideCommands=true', 'PreLoadCommand=some program', 'MaxMemAlloc=4096');
  assert.deepEqual(keys(cfg), ['PreLoadCommand']);
  assert.equal(ls.ownCommands(cfg), true);
  ls.dropLaunchSettings(cfg);
  assert.doesNotMatch(cfg.toString(), /PreLoadCommand/);
  assert.equal(cfg.get('MaxMemAlloc'), '4096');
});

test('also under the names older launchers gave them', () => {
  const cfg = cfgOf('OverrideLaunchCmd=true', 'PreLoadCmd=z', 'PreLaunchCmd=a', 'WrapperCmd=b', 'PostExitCmd=c');
  assert.deepEqual(keys(cfg), ['PreLoadCmd', 'PreLaunchCmd', 'WrapperCmd', 'PostExitCmd']);
  assert.equal(ls.ownWrapper(cfg), 'b');
  ls.dropLaunchSettings(cfg);
  assert.doesNotMatch(cfg.toString(), /Cmd=/);
});

test('a setting written twice, in two sections of the same name or over several lines', () => {
  const twice = cfgOf('OverrideCommands=true', 'PreLaunchCommand=x', '[UI]', 'a=1', '[general]', 'OverrideCommands=true', 'PreLaunchCommand=y');
  assert.deepEqual(ls.riskyLaunchSettings(twice), [{ key: 'PreLaunchCommand', value: 'y' }]);
  ls.dropLaunchSettings(twice);
  assert.equal(twice.get('OverrideCommands'), 'false');
  assert.doesNotMatch(twice.toString(), /=true|PreLaunchCommand/);
  // in quotes, a line goes on in the next one; and a line can end in \r alone
  const long = cfgOf('notes="one', 'OverrideCommands=false', '"', 'OverrideCommands=true\rPreLaunchCommand=x', '[General] more', 'JvmArgs=-Xmx2g');
  assert.deepEqual(keys(long), ['PreLaunchCommand']);
  assert.equal(long.get('JvmArgs'), '-Xmx2g');
  assert.equal(long.get('notes'), 'one\nOverrideCommands=false\n');
  // a byte order mark is not part of the first name
  assert.deepEqual(keys(new IniFile('\ufeffConfigVersion=1.3\nOverrideCommands=true\nPreLaunchCommand=x\n')), ['PreLaunchCommand']);
});

test('tidy: one line for each setting, read the same again; an ordinary file as it is', () => {
  const ordinary = '[General]\nConfigVersion=1.3\nJvmArgs="-Dx=\\"a b\\""\nname=Ñandú\nEnv="{\\"A\\":\\"1\\",\\"B\\":\\"2\\"}"\nlist=a, b\nempty=\n\n[UI]\ncols=@ByteArray(\\0\\0\\x1)\n';
  const cfg = new IniFile(ordinary);
  assert.equal(cfg.tidy(), false);
  assert.equal(cfg.toString(), ordinary);

  const odd = new IniFile('ConfigVersion=1.3\nname="a\nb"\nOverrideCommands=false\noverridecommands=true\nrubbish\nJvmArgs=x ; more\nJvmArgs=y\n[%General]\nOverrideCommands=true\n[General] z\nMaxMemAlloc=1\n');
  assert.equal(odd.tidy(), true);
  assert.equal(odd.toString(), 'ConfigVersion=1.3\nname=a\\nb\nOverrideCommands=false\nJvmArgs=y\n[%General]\nOverrideCommands=true\n[General]\nMaxMemAlloc=1\n');
  assert.equal(ls.ownCommands(odd), false);
  assert.equal(odd.tidy(), false);
});

test("a file of an older launcher (no version) is read line by line, as the engine does, and saved the engine's way", () => {
  const old = new IniFile('name=5" disk\nOverrideCommands=true\nPreLaunchCommand="a" b\n');
  assert.equal(old.get('name'), '5" disk');
  assert.deepEqual(keys(old), ['PreLaunchCommand']);
  // as MultiMC writes it: only \, #, tabs and line breaks have a backslash
  const text = [
    'InstanceType=OneSix',
    'JvmArgs=-Xss1M -Dfoo="a b" -XX:Flag=1,2;3',
    'WrapperCommand="C:\\\\Program Files\\\\w.exe" --a=1',
    'name=Ñandú 日本 😀 "x", y; \\#1',
    'notes=one\\ntwo "2", three; four = 4\\tC:\\\\new\\n',
    '[UI]',
    'iconKey=default # a comment',
    '',
  ];
  for (const eol of ['\n', '\r\n']) {
    const cfg = new IniFile(text.join(eol));
    const want = {
      ConfigVersion: '1.3',
      InstanceType: 'OneSix',
      JvmArgs: '-Xss1M -Dfoo="a b" -XX:Flag=1,2;3',
      WrapperCommand: '"C:\\Program Files\\w.exe" --a=1',
      name: 'Ñandú 日本 😀 "x", y; #1',
      notes: 'one\ntwo "2", three; four = 4\tC:\\new\n',
      iconKey: 'default',
    };
    assert.deepEqual(cfg.toObject(), want);
    assert.equal(cfg.tidy(), true, 'it is not the text of the file');
    assert.deepEqual(new IniFile(cfg.toString()).toObject(), want);
  }
  assert.equal(new IniFile('').tidy(), false);
});

test('settings as the engine writes them mean the same after tidy, whatever is in them', () => {
  const lines = [
    '[General]',
    'ConfigVersion=1.3',
    'Env="{\\"A\\":\\"b,c\\",\\"B\\":\\"C:\\\\\\\\x\\"}"',
    'JvmArgs="-Xss1M -Dfoo=\\"a b\\" -XX:Flag=1,2"',
    'WrapperCommand=\\"C:\\\\Program Files\\\\w.exe\\" --flag',
    'PreLaunchCommand="\\"C:\\\\a b\\\\x.exe\\" --a=1; echo"',
    'name=Ñandú 日本 😀',
    'notes=one\\ntwo \\"2\\"\\n',
    'spaces=" a "',
    'at=@@home',
    'linkedInstances=[]',
    'none=@Invalid()',
    '',
    '[UI]',
    'mods_Page\\Columns="@ByteArray(\\0\\0\\0\\x1;\\0\\0\\x61,=)"',
    'old=@Variant(\\0\\0\\0\\b\\0\\0\\0\\x1\\0\\0\\0\\x6\\0\\x46\\0O)',
    'list=a, "b,c", d',
    '',
  ];
  for (const eol of ['\n', '\r\n']) {
    const cfg = new IniFile(lines.join(eol));
    assert.equal(cfg.get('notes'), 'one\ntwo "2"\n');
    assert.equal(cfg.tidy(), false);
    assert.equal(cfg.toString(), lines.join(eol));
  }
  // the bytes a value of another type has, written with \x by the engine
  const bytes = new IniFile('[General]\nConfigVersion=1.3\nv=@ByteArray(\\xff\\0\\x61\\xe2)\n');
  const v = bytes.get('v');
  bytes.tidy();
  assert.equal(bytes.get('v'), v);
  assert.equal(new IniFile(bytes.toString()).get('v'), '@ByteArray(\xff\0a\xe2)');
});

test("a profile's variables: the ones the sandbox goes by, odd names, and a list that can't be read", () => {
  const env = (obj, on = 'true') => {
    const cfg = cfgOf(`OverrideEnv=${on}`);
    cfg.set('Env', typeof obj === 'string' ? obj : JSON.stringify(obj));
    return cfg;
  };
  assert.deepEqual(keys(env({ INST_MC_DIR: '/home/x', inst_id: 'a', BROWSER: 'x', MESA_GL_VERSION_OVERRIDE: '4.5', PIPEWIRE_LATENCY: '1/2' }, '1')), ['Env INST_MC_DIR', 'Env inst_id', 'Env BROWSER']);
  assert.deepEqual(keys(env({ 'INST_ID=a': 'b' })), ['Env INST_ID=a']);
  for (const text of ['{"INST_ID":"a",}', '"{}"', '[1]', '@Variant(\0\0)']) {
    const cfg = env(text);
    assert.deepEqual(keys(cfg), ['Env'], text);
    ls.dropLaunchSettings(cfg);
    assert.equal(cfg.get('Env'), '{}');
  }
  assert.deepEqual(keys(env('\ufeff{"LD_PRELOAD":"x"}')), ['Env LD_PRELOAD']);
  const cfg = env({ INST_DIR: '/x', FOO: 'bar' });
  ls.dropLaunchSettings(cfg);
  assert.equal(cfg.get('Env'), '{"FOO":"bar"}');
  assert.deepEqual(keys(env({ INST_DIR: '/x' }, 'false')), []);
});

test('Java arguments with quotes inside are the same arguments', () => {
  const cfg = cfgOf('OverrideJavaArgs=1');
  cfg.set('JvmArgs', '-Xmx2g -java"agent":x.jar');
  assert.deepEqual(keys(cfg), ['JvmArgs']);
  assert.deepEqual(ls.javaAgents(cfg, cfgOf()), [{ key: 'JvmArgs', value: '-javaagent' }]);
});

test('a Java another computer chose by itself is chosen again on this one', () => {
  const cfg = cfgOf('OverrideJavaLocation=true', 'AutomaticJava=true', 'JavaPath=C:/Java/21/bin/javaw.exe', 'OverrideMemory=true');
  ls.settleImported(cfg);
  assert.equal(cfg.get('JavaPath'), undefined);
  assert.equal(cfg.get('OverrideJavaLocation'), 'false');
  assert.equal(cfg.get('OverrideMemory'), 'true');
  const own = cfgOf('OverrideJavaLocation=true', 'AutomaticJava=false', 'JavaPath=/usr/bin/java');
  ls.settleImported(own);
  assert.deepEqual(keys(own), ['JavaPath']);
});

test('an imported profile does not turn off the watching of its mods', () => {
  const cfg = cfgOf('HaviHubActivity=false', 'OverrideMemory=true');
  ls.settleImported(cfg);
  assert.equal(cfg.get('HaviHubActivity'), undefined);
  assert.equal(cfg.get('OverrideMemory'), 'true');
});

test("variables that would change the sandbox from outside it; the system's own libraries are fine", () => {
  const with_ = (name, value) => {
    const cfg = cfgOf('OverrideEnv=true');
    cfg.set('Env', JSON.stringify({ [name]: value }));
    return ls.outsideEnv(cfg, cfgOf(), 'linux').map((f) => f.key);
  };
  for (const [k, v] of [['LD_PRELOAD', '/x.so'], ['LD_PRELOAD', 'a.so ./b.so'], ['LD_PRELOAD', '/usr/../home/a/b.so'], ['LD_PRELOAD=/x.so', ''], ['LD_LIBRARY_PATH', '/usr/lib:'], ['LD_LIBRARY_PATH', 'lib'], ['LD_AUDIT', '/tmp/a.so'], ['GCONV_PATH', '/home/a'], ['BASH_ENV', 'x'], ['INST_ID', ''], ['INST_MC_DIR', '/home/a'], ['BROWSER', 'sh x']]) assert.equal(with_(k, v).length, 1, `${k}=${v}`);
  for (const [k, v] of [['LD_PRELOAD', 'libgamemodeauto.so.0'], ['LD_PRELOAD', '/usr/$LIB/libmimalloc.so /usr/lib/b.so'], ['LD_LIBRARY_PATH', '/usr/lib/x:/opt/y'], ['LD_LIBRARY_PATH', ''], ['BROWSER', 'firefox'], ['VK_ICD_FILENAMES', '/home/a/icd.json'], ['MANGOHUD', '1']]) assert.deepEqual(with_(k, v), [], `${k}=${v}`);
  // the general ones, when the profile has none of its own
  const general = cfgOf();
  general.set('Env', '{"INST_ID":"x"}');
  assert.deepEqual(ls.outsideEnv(cfgOf(), general, 'win32'), [{ key: 'INST_ID', value: 'x', own: false }]);
  assert.deepEqual(ls.outsideEnv(cfgOf('OverrideEnv=true'), general, 'win32'), []);
});

test("settings put back over a profile's: as they were, without anything it doesn't run now", () => {
  const mine = '[General]\nConfigVersion=1.3\nManagedPackVersionID=1\nOverrideCommands=true\nPreLaunchCommand=mine\n';
  assert.equal(ls.restoredSettings(mine, new IniFile(mine.replace('ID=1', 'ID=2'))), mine);
  const now = cfgOf('ManagedPackVersionID=2');
  const back = new IniFile(ls.restoredSettings(mine, now));
  assert.equal(back.get('ManagedPackVersionID'), '1');
  assert.deepEqual(keys(back), []);
  const java = new IniFile(ls.restoredSettings('[General]\nConfigVersion=1.3\nOverrideJavaLocation=true\nAutomaticJava=true\nJavaPath=x\n', now));
  assert.equal(java.get('JavaPath'), undefined);
});

test('Windows: variables that say where its programs are are told in an import, and stop a start', () => {
  const names = ['SystemRoot', 'windir', 'COR_PROFILER_PATH', 'DOTNET_STARTUP_HOOKS', 'ComSpec', 'ProgramFiles(x86)', 'PATHEXT'];
  const cfg = () => {
    const c = cfgOf('OverrideEnv=true');
    c.set('Env', JSON.stringify(Object.fromEntries([...names, 'MY_MOD_HOME'].map((n) => [n, '\\\\x\\s']))));
    return c;
  };
  assert.deepEqual(ls.riskyLaunchSettings(cfg()).map((f) => f.key), names.map((n) => `Env ${n}`));
  assert.deepEqual(ls.outsideEnv(cfg(), cfgOf(), 'win32').map((f) => f.key), names);
  assert.deepEqual(ls.outsideEnv(cfg(), cfgOf(), 'linux'), []);
  const c = cfg();
  assert.equal(ls.dropLaunchSettings(c), names.length);
  assert.deepEqual(ls.riskyLaunchSettings(c), []);
});
