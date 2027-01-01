const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeRedactor, redactorFor, cleanSettings, cleanInstanceCfg, secretsIn, writeDiagnostics } = require('../src/main/diagnostics');
const zip = require('../src/main/util/zip');

const UUID = '0123abcd-4567-89ab-cdef-0123456789ab';
const redact = makeRedactor({
  secrets: [
    { value: 'eyJhbGciOiJIUzI1NiJ9.verylongtoken.signature', label: '{TOKEN}' },
    { value: 'Havikun', label: '{MINECRAFT_USERNAME}' },
    { value: UUID, label: '{MINECRAFT_UUID}' },
  ],
});

test('paths keep everything but the computer user name', () => {
  assert.strictEqual(redact('C:\\Users\\Juan Perez\\AppData\\Roaming\\havihub'), 'C:\\Users\\{COMPUTER_USERNAME}\\AppData\\Roaming\\havihub');
  assert.strictEqual(redact('"C:\\\\Users\\\\juan\\\\x"'), '"C:\\\\Users\\\\{COMPUTER_USERNAME}\\\\x"');
  assert.strictEqual(redact('at /home/juan/.local/share/havihub'), 'at /home/{COMPUTER_USERNAME}/.local/share/havihub');
  assert.strictEqual(redact('/Users/ana/Library'), '/Users/{COMPUTER_USERNAME}/Library');
  assert.strictEqual(redact('USERNAME=juan USER=juan'), 'USERNAME={COMPUTER_USERNAME} USER={COMPUTER_USERNAME}');
});

test('tokens, accounts, e-mails and IPs are covered; versions stay', () => {
  assert.strictEqual(redact('token eyJhbGciOiJIUzI1NiJ9.verylongtoken.signature end'), 'token {TOKEN} end');
  assert.strictEqual(redact('Setting user: Havikun'), 'Setting user: {MINECRAFT_USERNAME}');
  assert.strictEqual(redact('havikun joined'), '{MINECRAFT_USERNAME} joined');
  assert.strictEqual(redact('HavikunFan is someone else'), 'HavikunFan is someone else');
  assert.strictEqual(redact(`uuid ${UUID} / ${UUID.replace(/-/g, '')}`), 'uuid {MINECRAFT_UUID} / {MINECRAFT_UUID}');
  assert.strictEqual(redact('--username x --accessToken abc.def.ghi --uuid'), '--username x --accessToken {MINECRAFT_ACCESS_TOKEN} --uuid');
  assert.strictEqual(redact('(Session ID is token:aaa:bbb)'), '(Session ID is token:{MINECRAFT_ACCESS_TOKEN}:{MINECRAFT_UUID})');
  assert.strictEqual(redact('{"refresh_token":"M.R3_BAY.abc","x":1}'), '{"refresh_token":"{TOKEN}","x":1}');
  assert.strictEqual(redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz'), 'Authorization: Bearer {TOKEN}');
  assert.strictEqual(redact('mail juan.perez@gmail.com ok'), 'mail {EMAIL} ok');
  assert.strictEqual(redact('Connecting to 192.168.1.20, 25565'), 'Connecting to {IPV4_ADDRESS}, 25565');
  assert.strictEqual(redact('server 51.79.4.2:25565'), 'server {IPV4_ADDRESS}:25565');
  // an IPv6 address with its port, as the Java of older versions writes it
  assert.strictEqual(redact('Ana[/2001:db8:1f:0:0:0:0:1:51234] logged in'), 'Ana[/{IPV6_ADDRESS}:51234] logged in');
  assert.strictEqual(redact('Ana[/0:0:0:0:0:0:0:1:51234] logged in'), 'Ana[/0:0:0:0:0:0:0:1:51234] logged in');
  assert.strictEqual(redact('bind 127.0.0.1 and 0.0.0.0'), 'bind 127.0.0.1 and 0.0.0.0');
  assert.strictEqual(redact('Loading Fabric 0.16.9 for 1.21.1 (lib 3.3.3.1.2)'), 'Loading Fabric 0.16.9 for 1.21.1 (lib 3.3.3.1.2)');
  assert.strictEqual(redact('[12:00:01] [main/INFO]: x'), '[12:00:01] [main/INFO]: x');
});

test('settings without keys; credentials found in accounts.json', () => {
  const s = cleanSettings({ curseforgeApiKey: 'abc', msaClientId: 'x', language: 'es', sandbox: { folders: ['/a'] }, privacy: { streamerMode: false } });
  assert.deepStrictEqual(s, { curseforgeApiKey: '{HIDDEN}', msaClientId: '{HIDDEN}', language: 'es', sandbox: { folders: ['/a'] }, privacy: { streamerMode: false } });
  const found = secretsIn({ accounts: [{ msa: { refresh_token: 'r'.repeat(40), token: 't'.repeat(30) }, ygg: { token: 'y'.repeat(50) }, profile: { name: 'Havikun' } }] });
  assert.deepStrictEqual(found.map((f) => f.value[0]).sort(), ['r', 't', 'y']);
});

test('the ZIP: info, settings, logs of the app, the engine and recent profiles, all covered', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-diag-'));
  try {
    const appLogs = path.join(base, 'applogs');
    const engineLogs = path.join(base, 'data', 'logs');
    const root = path.join(base, 'data', 'instances', 'pack');
    const game = path.join(root, 'minecraft');
    for (const d of [appLogs, engineLogs, path.join(game, 'logs'), path.join(game, 'crash-reports')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(appLogs, 'havihub.log'), '[x] [ERROR] failed at /home/juan/x\n');
    fs.writeFileSync(path.join(engineLogs, 'PrismLauncher-0.log'), '  0.1 Critical: login for Havikun failed\n');
    fs.writeFileSync(path.join(game, 'logs', 'latest.log'), '[1] [main/INFO]: Setting user: Havikun\n');
    const consoleFile = path.join(base, 'consoles', 'pack.log');
    fs.mkdirSync(path.dirname(consoleFile));
    fs.writeFileSync(consoleFile, '[1] [Havi Hub/INFO]: Perfil: pack\n');
    fs.writeFileSync(path.join(game, 'logs', 'old.log'), 'no');
    fs.writeFileSync(path.join(game, 'crash-reports', 'crash-1.txt'), 'crash');
    fs.writeFileSync(path.join(root, 'instance.cfg'), '[General]\nname=pack\nOverrideEnv=true\nEnv="{\\"MY_TOKEN\\":\\"s3cr3t-value\\"}"\nJvmArgs=-Xmx4G -Dmy.pass=hunter2\nWrapperCommand=run-me\n');
    const accountsFile = path.join(base, 'data', 'accounts.json');
    fs.writeFileSync(accountsFile, JSON.stringify({ accounts: [{ ygg: { token: 'z'.repeat(40) }, profile: { id: UUID.replace(/-/g, ''), name: 'Havikun' } }] }));
    const dest = path.join(base, 'out', 'diag.zip');
    const r = await writeDiagnostics(dest, {
      info: ['Havi Hub 1.0', 'Data: /home/juan/data'],
      settings: { curseforgeApiKey: 'k', language: 'es' },
      appLogDir: appLogs,
      engineLogDir: engineLogs,
      accountsFile,
      profiles: [{ id: 'pack', gameDir: game, root, lastPlayed: 1, console: consoleFile }],
    });
    assert.ok(fs.existsSync(dest) && !fs.existsSync(`${dest}.part`));
    const names = (await zip.listEntries(dest)).sort();
    assert.deepStrictEqual(
      names,
      [
        'engine/PrismLauncher-0.log',
        'havihub/havihub.log',
        'info.txt',
        'profiles/pack/crash-reports/crash-1.txt',
        'profiles/pack/instance.cfg',
        'profiles/pack/logs/havihub-console.log',
        'profiles/pack/logs/latest.log',
        'settings.json',
      ].sort(),
    );
    assert.strictEqual(r.files, names.length);
    const read = async (n) => (await zip.readEntry(dest, n)).toString('utf8');
    assert.match(await read('info.txt'), /Data: \/home\/\{COMPUTER_USERNAME\}\/data/);
    assert.match(await read('settings.json'), /"curseforgeApiKey": "\{HIDDEN\}"/);
    assert.match(await read('havihub/havihub.log'), /\/home\/\{COMPUTER_USERNAME\}\/x/);
    assert.match(await read('engine/PrismLauncher-0.log'), /login for \{MINECRAFT_USERNAME\} failed/);
    assert.match(await read('profiles/pack/logs/latest.log'), /Setting user: \{MINECRAFT_USERNAME\}/);
    assert.match(await read('profiles/pack/logs/havihub-console.log'), /Perfil: pack/);
    const cfg = await read('profiles/pack/instance.cfg');
    assert.doesNotMatch(cfg, /s3cr3t-value|hunter2|run-me/);
    assert.match(cfg, /Env=\{HIDDEN: MY_TOKEN\}/);
    assert.match(cfg, /JvmArgs=-Xmx4G -Dmy\.pass=\{HIDDEN\}/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('links a mod leaves in the game folder bring nothing else in', { skip: process.platform === 'win32' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-diag-'));
  try {
    const root = path.join(base, 'data', 'instances', 'pack');
    const game = path.join(root, 'minecraft');
    const ssh = path.join(base, 'home', '.ssh');
    fs.mkdirSync(path.join(game, 'logs'), { recursive: true });
    fs.mkdirSync(ssh, { recursive: true });
    fs.writeFileSync(path.join(ssh, 'id_ed25519'), 'THE KEY');
    fs.writeFileSync(path.join(ssh, 'backup.txt'), 'THE KEY');
    fs.symlinkSync(path.join(ssh, 'id_ed25519'), path.join(game, 'logs', 'latest.log'));
    fs.symlinkSync(ssh, path.join(game, 'crash-reports'));
    fs.symlinkSync(path.join(ssh, 'id_ed25519'), path.join(game, 'hs_err_pid1.log'));
    const dest = path.join(base, 'out', 'diag.zip');
    await writeDiagnostics(dest, { info: ['x'], settings: {}, profiles: [{ id: 'pack', gameDir: game, root, lastPlayed: 1 }] });
    const names = await zip.listEntries(dest);
    assert.ok(!names.some((n) => n.startsWith('profiles/')), names.join(', '));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('launcher logs: the newest of Havi Hub and the engine, covered', async () => {
  const { launcherLogs, readLauncherLog } = require('../src/main/diagnostics');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-launcherlogs-'));
  const appLogDir = path.join(root, 'app');
  const engineLogDir = path.join(root, 'engine');
  fs.mkdirSync(appLogDir);
  fs.mkdirSync(engineLogDir);
  const accountsFile = path.join(root, 'accounts.json');
  fs.writeFileSync(accountsFile, JSON.stringify({ accounts: [{ profile: { id: UUID, name: 'Havikun' }, msa: { token: 'abcdefghijklmnopqrstuvwxyz' } }] }));
  fs.writeFileSync(path.join(appLogDir, 'havihub.log'), 'start for Havikun at /home/juan/x\n');
  fs.writeFileSync(path.join(appLogDir, 'havihub-1.log'), 'older\n');
  fs.writeFileSync(path.join(engineLogDir, 'PrismLauncher-0.log'), 'Failed to download: token abcdefghijklmnopqrstuvwxyz\n');
  const src = { appLogDir, engineLogDir, accountsFile };
  const list = await launcherLogs(src);
  assert.deepStrictEqual(
    list.map((f) => [f.which, f.name]),
    [
      ['app', 'havihub.log'],
      ['engine', 'PrismLauncher-0.log'],
    ],
  );
  const a = await readLauncherLog('app', src);
  assert.strictEqual(a.text, 'start for {MINECRAFT_USERNAME} at /home/{COMPUTER_USERNAME}/x\n');
  const e = await readLauncherLog('engine', src);
  assert.match(e.text, /Failed to download: token \{TOKEN\}/);
  assert.strictEqual((await readLauncherLog('other', src)).text, '');
  assert.deepStrictEqual(await launcherLogs({ appLogDir: path.join(root, 'none') }), []);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---- the samples: with no knowledge of who the person is, by the expressions alone
const U = '{COMPUTER_USERNAME}';
const COVERED = [
  ['/var/home/juan/.local/share/havihub', `/var/home/${U}/.local/share/havihub`],
  ['game dir: /home/juan', `game dir: /home/${U}`],
  ['HOME=/home/juan', `HOME=/home/${U}`],
  ['/home/juan is full', `/home/${U} is full`],
  ['file:///home/juan/x', `file:///home/${U}/x`],
  ["/home/o'brien/x", `/home/${U}/x`],
  ["'/home/juan'", `'/home/${U}'`],
  ['user.home=C:\\Users\\Juan Perez', `user.home=C:\\Users\\${U}`],
  ['C:\\Users\\Juan Perez\\AppData', `C:\\Users\\${U}\\AppData`],
  ['c:/users/juan/x', `c:/users/${U}/x`],
  ['"C:\\\\Users\\\\Juan Perez\\\\x"', `"C:\\\\Users\\\\${U}\\\\x"`],
  ['C:\\Users\\juan (Access is denied)', `C:\\Users\\${U} (Access is denied)`],
  ['/mnt/c/Users/juan/x', `/mnt/c/Users/${U}/x`],
  ['/run/media/juan/Datos/mc', `/run/media/${U}/Datos/mc`],
  ['c%3A%5CUsers%5Cjuan%5Cx', `c%3A%5CUsers%5C${U}%5Cx`],
  ['/Users/ana/Library', `/Users/${U}/Library`],
  ['user.name = juan', `user.name = ${U}`],
  ['USERNAME=juan USER=juan', `USERNAME=${U} USER=${U}`],
  ['Steve[/[2800:300:6b51:9d00:1c2:aaaa:bbbb:cccc]:51234] logged in', 'Steve[/[{IPV6_ADDRESS}]:51234] logged in'],
  ['Connecting to 2001:db8::1, 25565', 'Connecting to {IPV6_ADDRESS}, 25565'],
  ['fe80::1c2:aaff:fe00:1%wlan0', '{IPV6_ADDRESS}'],
  ['::ffff:51.79.4.2', '{IPV6_ADDRESS}'],
  ['/192.168.1.20:25565', '/{IPV4_ADDRESS}:25565'],
  ['{"password":"hunter2hunter2","secret":"abcabcabcabc"}', '{"password":"{HIDDEN}","secret":"{HIDDEN}"}'],
  ['password=hunter2', 'password={HIDDEN}'],
  ['Password: hunter2', 'Password: {HIDDEN}'],
  ['accessToken=M.C512_BAY.0.U.-Cq1234567890abcdef', 'accessToken={TOKEN}'],
  ['accessToken: opaque1234', 'accessToken: {HIDDEN}'],
  ["--accessToken', 'M.C512_BAY.0.U", "--accessToken', '{MINECRAFT_ACCESS_TOKEN}"],
  ['[--username, x, --accessToken, abcdef, --version]', '[--username, x, --accessToken, {MINECRAFT_ACCESS_TOKEN}, --version]'],
  ['https://discord.com/api/webhooks/123456789012345678/AbCdEf_-0123', 'https://discord.com/api/webhooks/{HIDDEN}'],
  ['Authorization: mrp_AbCdEfGhIjKlMnOp', 'Authorization: {TOKEN}'],
  ['Authorization: Basic dXNlcjpwYXNz', 'Authorization: {HIDDEN}'],
  ['Authorization: Bearer abcdefghijklmnopqrstuvwxyz', 'Authorization: Bearer {TOKEN}'],
  ['ghp_abcdefghijklmnopqrstuvwxyz0123456789', '{TOKEN}'],
  ['https://x.org/a?token=abcdef&b=1', 'https://x.org/a?token={HIDDEN}&b=1'],
  ['$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234', '{TOKEN}'],
  ['https://bob:s3cret@repo.example/x', 'https://{HIDDEN}@repo.example/x'],
  ['-Dmymod.apitoken=SECRETO123 -Xmx2G', '-Dmymod.apitoken={HIDDEN} -Xmx2G'],
  ['-Ddb.password="my secret phrase" -Xmx2G', '-Ddb.password="{HIDDEN}" -Xmx2G'],
  ['MY_API_KEY=abcd1234', 'MY_API_KEY={HIDDEN}'],
  ['mail juan.perez@gmail.com ok', 'mail {EMAIL} ok'],
  ['eyJhbGciOiJ.eyJhbGciOiJ.c2lnbmF0dXJl', '{TOKEN}'],
  ['-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----', '{PRIVATE_KEY}'],
  ['(Session ID is token:aaa:bbb)', '(Session ID is token:{MINECRAFT_ACCESS_TOKEN}:{MINECRAFT_UUID})'],
];
const PLAIN = [
  '[12:34:56] [main/INFO]: x',
  '[06:45:12] 1:02:03',
  'Loading Fabric 0.16.9 for 1.21.1 (lib 3.3.3.1.2)',
  'bind 127.0.0.1, 0.0.0.0, ::1 and [::]:25565',
  'java.util.List::add std::vector',
  'at net.minecraft.class_310.method_1514(class_310.java:813)',
  'key.forward=key.keyboard.w',
  'minecraft:stone[facing=north]',
  'Unexpected token: }',
  'authors: Foo, author=Bar',
  'tokens: 12',
  'https://modrinth.com/mod/sodium',
  'https://x.example:8080/a@b',
  '-Xmx4G -XX:+UseG1GC -Dfabric.log.level=debug',
  'Mod Tokenizable: loaded',
  'secretRooms.json: 12 rooms',
  '/homestead/x',
  'aa:bb:cc:dd:ee:ff',
  'C:\\Program Files\\Java',
  'foo@1a2b3c4d',
  'password=',
  'Session: 12',
];

test('what is private is covered in every form it is written, and covering twice changes nothing', () => {
  const cover = makeRedactor();
  for (const [text, want] of [...COVERED, ['-Dmy.token.value=abcdef', '-Dmy.token.value={HIDDEN}'], ['GITHUB_TOKEN_2=abcdef', 'GITHUB_TOKEN_2={HIDDEN}']]) {
    assert.strictEqual(cover(text), want);
    assert.strictEqual(cover(want), want, 'twice');
  }
  for (const text of PLAIN) assert.strictEqual(cover(text), text);
});

test("this person's folder and user name are covered anywhere in a path, not inside other words", () => {
  const juan = makeRedactor({ home: '/home/juan', user: 'juan' });
  assert.strictEqual(juan('D:\\Juegos\\juan\\mc and /srv/juan/x'), `D:\\Juegos\\${U}\\mc and /srv/${U}/x`);
  assert.strictEqual(juan('/data/juanita/x juan'), '/data/juanita/x juan');
  assert.strictEqual(makeRedactor({ home: 'C:\\Users\\Juan Perez', user: 'Juan Perez' })('c:\\users\\juan perez\\AppData'), `c:\\users\\${U}\\AppData`);
  assert.strictEqual(makeRedactor({ home: '/home/minecraft', user: 'minecraft' })('/home/minecraft/i/p/minecraft/logs'), `/home/${U}/i/p/minecraft/logs`);
  assert.strictEqual(makeRedactor({ home: 'D:\\Perfiles\\Ana', user: 'Ana' })('D:\\\\Perfiles\\\\Ana\\\\x D:/Perfiles/Ana'), `D:\\\\Perfiles\\\\${U}\\\\x D:/Perfiles/${U}`);
});

test('a user name with a space is covered whole', () => {
  const maria = makeRedactor({ home: 'C:\\Users\\María Pérez', user: 'María Pérez' });
  for (const [text, want] of [
    ['USERNAME=María Pérez', `USERNAME=${U}`],
    ['USERNAME=María Pérez\r\nOS=Windows_NT', `USERNAME=${U}\r\nOS=Windows_NT`],
    ['user.name=María Pérez, user.dir=C:\\x', `user.name=${U}, user.dir=C:\\x`],
    ['"user.name": "María Pérez"', `"user.name": "${U}"`],
    ['file:/C:/Users/María%20Pérez/x.jar', `file:/C:/Users/${U}/x.jar`],
    ['file:///C:/Users/Mar%C3%ADa%20P%C3%A9rez/x.jar', `file:///C:/Users/${U}/x.jar`],
    ['jar:file:/D:/Juegos/María%20Pérez/a.jar!/x', `jar:file:/D:/Juegos/${U}/a.jar!/x`],
    ['USERNAME=María Pérezosa', `USERNAME=${U} Pérezosa`],
  ]) {
    assert.strictEqual(maria(text), want);
    assert.strictEqual(maria(want), want, 'twice');
  }
});

test('with accounts that can not be read, what tells the player is covered by its place, and it is said', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-diag-'));
  try {
    const accountsFile = path.join(base, 'accounts.json');
    const line = 'Setting user: Steve 01234567-89ab-cdef-0123-456789abcdef [--username, Steve, --uuid, 0123456789abcdef0123456789abcdef]';
    const none = await redactorFor({ accountsFile });
    assert.ok(!none.unreadable);
    assert.strictEqual(none(line), line, 'no accounts yet: nothing is hidden for nothing');
    const mods = '{"accounts": [], } // left by hand';
    fs.writeFileSync(accountsFile, mods);
    assert.ok(!(await redactorFor({ accountsFile })).unreadable);
    for (const bad of ['{ "accounts": [', '', '[]']) {
      fs.writeFileSync(accountsFile, bad);
      const redact = await redactorFor({ accountsFile });
      assert.ok(redact.unreadable, bad);
      assert.strictEqual(redact(line), 'Setting user: {MINECRAFT_USERNAME} {MINECRAFT_UUID} [--username, {MINECRAFT_USERNAME}, --uuid, {MINECRAFT_UUID}]');
    }
    const dest = path.join(base, 'diag.zip');
    await writeDiagnostics(dest, { info: ['x'], settings: {}, accountsFile, profiles: [] });
    assert.match((await zip.readEntry(dest, 'info.txt')).toString('utf8'), /No se pudieron leer las cuentas/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("instance.cfg: every command under today's and the older names, the notes, and the whole value of a Java option", () => {
  for (const [line, want] of [
    ['PreLaunchCmd=curl x', 'PreLaunchCmd={HIDDEN}'],
    ['WrapperCmd=secret', 'WrapperCmd={HIDDEN}'],
    ['PostExitCommand=curl', 'PostExitCommand={HIDDEN}'],
    ['OverrideCommands=true', 'OverrideCommands=true'],
    ['JvmArgs=-Dpass="my secret phrase" -Xmx2G', 'JvmArgs=-Dpass={HIDDEN} -Xmx2G'],
    ['JvmArgs="-Dpass=\\"my secret phrase\\" -Xmx2G -javaagent:/x/a.jar=tok"', 'JvmArgs="-Dpass={HIDDEN} -Xmx2G -javaagent:{HIDDEN}"'],
    ['JvmArgs="\\"-Dpass=my secret phrase\\" -Xmx2G"', 'JvmArgs="-Dpass={HIDDEN} -Xmx2G"'],
    ["JvmArgs=-Da='b c' -Db=x'y z' -Xmx1G", 'JvmArgs=-Da={HIDDEN} -Db={HIDDEN} -Xmx1G'],
    ["JvmArgs=-Xbootclasspath/a:/home/o'x -Dpass=hunter2 -Xmx1G", "JvmArgs=-Xbootclasspath/a:/home/o'x -Dpass={HIDDEN} -Xmx1G"],
    ['notes=mi clave es 1234', 'notes={HIDDEN}'],
    ['name=pack', 'name=pack'],
  ])
    assert.strictEqual(cleanInstanceCfg(line), want);
});

test('a log of any shape is covered in a moment', () => {
  const redact = makeRedactor({ secrets: [{ value: 'Havikun', label: '{MINECRAFT_USERNAME}' }], home: '/home/juan', user: 'juan' });
  const shapes = {
    a: 'a',
    '-D': '-D',
    A_: 'A_',
    '-eyJ': '-eyJ',
    'eyJ.': 'eyJaaaaaaaa.',
    'a@': 'a@',
    'a.': 'a.',
    'a@a.': 'a@a.',
    '-sk-': '-sk-',
    ':': ':',
    '1:': '1:',
    '1.': '1.',
    '1.1.1.1 ': '1.1.1.1 ',
    '(Session': '(Session ID is token:a:',
    'token=': 'token=',
    '"token":': '"token":',
    'token="': 'token="',
    "token='": "token='",
    'token=\\"': 'token=\\"',
    '-Dtoken=\\" ': '-Dtoken=\\" ',
    '/home/': '/home/',
    '/home/a': '/home/a',
    'C:\\Users\\': 'C:\\Users\\',
    '\\Users\\a ': '\\Users\\a ',
    '-----BEGIN ': '-----BEGIN ',
    'BEGIN KEY': '-----BEGIN PRIVATE KEY-----',
    '-----END ': '-----BEGIN PRIVATE KEY----------END ',
    spaces: ' ',
    'token spaces': 'token' + ' '.repeat(50),
    '://a:': '://a:',
    'Bearer ': 'Bearer ',
    Ew: 'Ew',
    $2a$10$: '$2a$10$',
    'user.name ': 'user.name ',
    "o'": "/home/o'",
    'M.C5_AA.': 'M.C5_AA.',
    '%5C': '%5CUsers%5C',
    quotes: '"',
    base64: 'QUJD',
  };
  for (const [name, s] of Object.entries(shapes)) {
    const text = s.repeat(Math.ceil(1e6 / s.length));
    const t = performance.now();
    redact(text);
    cleanInstanceCfg(`JvmArgs=${text}`);
    const ms = performance.now() - t;
    assert.ok(ms < 4000, `${name}: ${Math.round(ms)} ms`);
  }
});
