const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeRedactor, cleanSettings, secretsIn, writeDiagnostics } = require('../src/main/diagnostics');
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
    const r = await writeDiagnostics(dest, { info: ['Havi Hub 1.0', 'Data: /home/juan/data'], settings: { curseforgeApiKey: 'k', language: 'es' }, appLogDir: appLogs, engineLogDir: engineLogs, accountsFile, profiles: [{ id: 'pack', gameDir: game, root, lastPlayed: 1, console: consoleFile }] });
    assert.ok(fs.existsSync(dest) && !fs.existsSync(`${dest}.part`));
    const names = (await zip.listEntries(dest)).sort();
    assert.deepStrictEqual(names, ['engine/PrismLauncher-0.log', 'havihub/havihub.log', 'info.txt', 'profiles/pack/crash-reports/crash-1.txt', 'profiles/pack/instance.cfg', 'profiles/pack/logs/havihub-console.log', 'profiles/pack/logs/latest.log', 'settings.json'].sort());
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
  assert.deepStrictEqual(list.map((f) => [f.which, f.name]), [['app', 'havihub.log'], ['engine', 'PrismLauncher-0.log']]);
  const a = await readLauncherLog('app', src);
  assert.strictEqual(a.text, 'start for {MINECRAFT_USERNAME} at /home/{COMPUTER_USERNAME}/x\n');
  const e = await readLauncherLog('engine', src);
  assert.match(e.text, /Failed to download: token \{TOKEN\}/);
  assert.strictEqual((await readLauncherLog('other', src)).text, '');
  assert.deepStrictEqual(await launcherLogs({ appLogDir: path.join(root, 'none') }), []);
  fs.rmSync(root, { recursive: true, force: true });
});
