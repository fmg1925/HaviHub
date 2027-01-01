// "Exportar diagnóstico": one ZIP with what is needed to find out why
// something failed, to attach to a report:
//   info.txt        Havi Hub, this computer, the engine, the sandbox, the profiles
//   settings.json   Havi Hub's settings (keys and IDs left out)
//   havihub/        Havi Hub's own log, this start and the two before (applog.js)
//   engine/         the engine's logs (PrismLauncher-0.log…)
//   profiles/<id>/  for the profiles played lately: the game's console
//                   (havihub-console.log), latest.log, the newest crash
//                   reports and Java's hs_err files, instance.cfg (without
//                   its variables' values, commands and Java options with
//                   values) and mmc-pack.json
// Every text goes through redact() first: account tokens and keys (JWTs and
// private keys too), the Minecraft accounts' names and UUIDs, the computer's
// user name in paths, e-mail and IP addresses are covered with {PLACEHOLDERS}.
// The game folder is the game's: its files are read through util/gamefs.js
// (no link is followed: a link a mod left there can't bring another file in).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const gamefs = require('./util/gamefs');
const { parseLenientJson } = require('./util/fsx');

const FILE_MAX = 5 * 1024 * 1024; // the end of a bigger log is what matters
const TOTAL_MAX = 60 * 1024 * 1024;
const RECENT_DAYS = 30;
const MAX_PROFILES = 12;

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What is covered whatever the accounts are. A log can be megabytes of anything,
// and this runs in the main process: every expression has one possible start per
// run of its characters (a look-behind keeps it from starting in the middle), or
// a length that ends, so its time grows with the text and no faster.
const U = '{COMPUTER_USERNAME}';
const DONE = /^["']?\{[A-Z0-9_]+\}["']?$/; // already covered

// --- the computer's user name in paths
const SEP = String.raw`(?:\\\\|\\|\/|%5C|%2F)`;
const WIN_PATH = new RegExp(String.raw`(${SEP}(?:Users|Usuarios|Documents and Settings)${SEP})(?:(?:[^\\/\r\n"'<>|:*?%(),;\[\]{}]|'(?=\w)){1,64}(?=${SEP}|["'\r\n]|$)|(?:[^\\/\s"'<>|:*?%(),;\[\]{}]|'(?=\w)){1,64})`, 'gi');
const UNIX_PATH = /(?<![\w.-])((?:\/var|\/run\/host|\/run\/host\/var)?\/home\/|(?:\/run)?\/media\/)(?:[^\\/\s"'<>|:*?(),;[\]{}]|'(?=\w)){1,64}/g;
const USER_IS = String.raw`(?<![\w.])((?:USERNAME|USER|LOGNAME)=|user\.name["']?\s{0,4}[=:]\s{0,4}["']?)`;
const USER_VAR = new RegExp(String.raw`${USER_IS}[^\s"';,{}]{1,128}`, 'g');

// --- tokens the game, the engine and the services use
const TOKENS = [
  [/(--accessToken)(['"]?[\s,=]{1,4}['"]?)[^\s,'"\]]+/g, '$1$2{MINECRAFT_ACCESS_TOKEN}'],
  [/\(Session ID is token:[^():\r\n]+:[^()\r\n]+\)/g, '(Session ID is token:{MINECRAFT_ACCESS_TOKEN}:{MINECRAFT_UUID})'],
  [/("(?:accessToken|access_token|authToken|refreshToken|refresh_token|token|id_token|clientToken|client_token|apiKey|api_key|x-api-key)"\s{0,8}:\s{0,8})"[^"]*"/gi, '$1"{TOKEN}"'],
  [/\b(Bearer|XBL3\.0 x=)\s{0,8}[A-Za-z0-9._~+/=;-]{12,}/g, '$1 {TOKEN}'],
  [/(?<![\w-])(access_token|refresh_token|code|key)=[A-Za-z0-9._~+/%-]{16,}/gi, '$1={TOKEN}'],
  [/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)/g, '{PRIVATE_KEY}'],
  [/(?<![\w-])eyJ[\w-]{8,}(?:\.[\w-]{8,}){2,4}/g, '{TOKEN}'],
  [/(?<![\w.-])M\.[CR]\d{1,4}_[A-Z0-9]{2,8}\.[\w.!*$~-]{10,}/g, '{TOKEN}'], // Microsoft's refresh tokens
  [/(?<![\w+/=-])Ew[A-Za-z0-9+/]{200,}={0,2}/g, '{TOKEN}'], // and its access tokens
  [/(discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/)\d{5,25}\/[\w-]+/gi, '$1{HIDDEN}'],
  [/(hooks\.slack\.com\/services\/)[\w/]+/gi, '$1{HIDDEN}'],
  [/(api\.telegram\.org\/bot)\d{5,20}:[\w-]+/gi, '$1{HIDDEN}'],
  [/(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|mr[ap]_[A-Za-z0-9]{10,}|glpat-[\w-]{16,}|xox[abeoprs]-[\w-]{10,}|sk-[\w-]{20,}|AKIA[0-9A-Z]{16})/g, '{TOKEN}'],
  [/\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{20,60}/g, '{TOKEN}'], // CurseForge's keys
  [/(:\/\/)[^\s/@:"'<>]{1,128}:[^\s/@"'<>]{1,256}@/g, '$1{HIDDEN}@'], // https://name:password@host
];
const coverTokens = (text) => TOKENS.reduce((out, [re, rep]) => out.replace(re, rep), String(text));

// --- name = value, name: value, "name": "value", -Dname=value, where the name says it is a secret
const SECRET_NAME = /(?:password|passwd|passphrase|contrasena|pwd|secret|secretkey|token|apikey|privatekey|accesskey|authkey|credentials?|authorization|cookie)$/;
// (a Java option's or a variable's name, with it anywhere: -Dmy.token.value=, GITHUB_TOKEN_2=)
const SECRET_PART = /password|passwd|secret|token|apikey|credential|auth/;
function isSecret(name, option) {
  const n = name.replace(/[^A-Za-z]/g, '').toLowerCase();
  return SECRET_NAME.test(n) || (option && SECRET_PART.test(n));
}
const VALUE = String.raw`(?:\\"[^\r\n]*?\\"|"[^"\r\n]*"|'[^'\r\n]*'|(?!(?:(?:Basic|Bearer|Token|Digest) {1,4})?\{[A-Z0-9_]+\})(?:(?:Basic|Bearer|Token|Digest) {1,4})?[^\s"',;&)}\]\\]{4,})`;
const NAMED = new RegExp(String.raw`(?<![\w.-])(-D)?([\w.-]{1,200})((?:\\?["'])?\s{0,8}(?:=|:(?![:/]))\s{0,8})(${VALUE})`, 'gi');
const inside = (v) => (/^\\"/.test(v) ? '\\"{HIDDEN}\\"' : /^["']/.test(v) ? `${v[0]}{HIDDEN}${v[0]}` : '{HIDDEN}');
function coverNamed(text) {
  return text.replace(NAMED, (m, d, name, eq, value) => (!isSecret(name, d || (/^[A-Z0-9_]+$/.test(name) && eq.includes('='))) || DONE.test(value) ? m : `${d || ''}${name}${eq}${inside(value)}`));
}

const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}/g;

// not loopback, 0.0.0.0, or ones that are part of a longer run of numbers and
// dots (versions such as 1.20.1.2 stay)
const IPV4 = /(^|[^\w.])((?:\d{1,3}\.){3}\d{1,3})(?![\w.]*\d)(?!\.\w)/g;
const IPV6 = /(?<![0-9A-Za-z:.])([0-9A-Fa-f]{0,4}(?::[0-9A-Fa-f]{0,4}){2,8}(?:(?:\.\d{1,3}){3})?)(?:%[\w.-]{1,16})?(?![0-9A-Za-z:])/g;
// an older Java's way to write one with its port: /2001:db8:0:0:0:0:0:1:25565
const IPV6_PORT = /(?<![0-9A-Za-z:.])((?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4})(?=:\d{1,5}(?![0-9A-Za-z:]))/g;
const coverIps = (text) =>
  text
    .replace(IPV6_PORT, (m) => (/^(?:0+:){7}0*1$/.test(m) ? m : '{IPV6_ADDRESS}'))
    .replace(IPV6, (m, ip) => (ip === '::' || ip === '::1' || !net.isIPv6(ip) ? m : '{IPV6_ADDRESS}'))
    .replace(IPV4, (m, pre, ip) => (ip.split('.').some((n) => Number(n) > 255) || ip.startsWith('127.') || ip === '0.0.0.0' ? m : `${pre}{IPV4_ADDRESS}`));

// the accounts exist but could not be read: what tells the player, by its place
const NO_ACCOUNTS = [
  [/(Setting user: )\S+/g, '$1{MINECRAFT_USERNAME}'],
  [/(--username)(['"]?[\s,=]{1,4}['"]?)[^\s,'"\]]+/g, '$1$2{MINECRAFT_USERNAME}'],
  [/(--uuid|--xuid)(['"]?[\s,=]{1,4}['"]?)[^\s,'"\]]+/g, '$1$2{MINECRAFT_UUID}'],
  [/(?<![0-9A-Za-z-])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9A-Za-z-])/gi, '{MINECRAFT_UUID}'],
  [/(?<![0-9A-Za-z-])[0-9a-f]{32}(?![0-9A-Za-z-])/gi, '{MINECRAFT_UUID}'],
];

// a user name that is also an ordinary folder's name: only covered by the patterns above
const ORDINARY = new Set(['root', 'home', 'user', 'users', 'admin', 'administrator', 'minecraft', 'games', 'game', 'steam', 'deck', 'data', 'mods', 'logs', 'public', 'default', 'guest', 'java', 'launcher', 'havihub', 'havi']);

// secrets: [{ value, label }] covered word for word first (tokens, keys,
// account names and UUIDs; a UUID also without its dashes). home, user: this
// person's folder and user name. unreadable: the accounts couldn't be read
function makeRedactor({ secrets = [], home = '', user = '', unreadable = false } = {}) {
  const list = [];
  for (const s of secrets) {
    const v = String((s && s.value) || '');
    if (v.length < 3) continue;
    list.push([v, s.label]);
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) list.push([v.replace(/-/g, ''), s.label]);
    if (/^[0-9a-f]{32}$/i.test(v)) list.push([`${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20)}`, s.label]);
  }
  // longest first, so a token that contains a name is covered whole
  list.sort((a, b) => b[0].length - a[0].length);
  const literal = list.map(([v, label]) => {
    // a short name (an account's) only as a whole word
    const word = v.length < 24 && /^\w+$/.test(v);
    return [new RegExp(word ? `(?<![\\w])${escapeRe(v)}(?![\\w])` : escapeRe(v), word ? 'gi' : 'g'), label];
  });
  // the person's folder, however it is written (\ or \\ or /), and the user name as a whole part of any path
  const parts = String(home).split(/[\\/]+/);
  const last = parts.pop();
  if (last && parts.filter(Boolean).length) literal.push([new RegExp(`(${parts.map(escapeRe).join(SEP)}${SEP})${escapeRe(last)}(?![\\w.-])`, 'gi'), `$1${U}`]);
  for (const name of new Set([last, user])) {
    if (!name) continue;
    // (whole: a name can have spaces, which are %20 in an address)
    literal.push([new RegExp(`${USER_IS}${escapeRe(name)}(?![\\p{L}\\p{N}_])`, 'giu'), `$1${U}`]);
    if (name.length < 3 || ORDINARY.has(name.toLowerCase())) continue;
    for (const written of new Set([name, name.replace(/ /g, '%20'), encodeURI(name.toWellFormed())])) literal.push([new RegExp(`(?<=[\\\\/]|%5C|%2F)${escapeRe(written)}(?=[\\\\/\\s"'<>|:,;)\\]]|%5C|%2F|$)`, 'gi'), U]);
  }
  return function redact(text) {
    let out = String(text);
    for (const [re, label] of literal) out = out.replace(re, label);
    out = out.replace(WIN_PATH, `$1${U}`).replace(UNIX_PATH, `$1${U}`).replace(USER_VAR, `$1${U}`);
    out = coverTokens(out);
    if (unreadable) for (const [re, rep] of NO_ACCOUNTS) out = out.replace(re, rep);
    return coverIps(coverNamed(out).replace(EMAIL, '{EMAIL}'));
  };
}

// every string under a key that looks like a credential, in a parsed JSON
// (accounts.json): what makeRedactor covers word for word
function secretsIn(obj, out = [], key = '') {
  if (typeof obj === 'string') {
    if (/token|secret|refresh|access|password|key|cookie|session/i.test(key) && obj.length >= 12) out.push({ value: obj, label: '{TOKEN}' });
    return out;
  }
  if (Array.isArray(obj)) {
    for (const v of obj) secretsIn(v, out, key);
    return out;
  }
  if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) secretsIn(v, out, k);
  return out;
}

// Havi Hub's settings without what is private: keys, IDs and tokens go,
// paths are covered like the rest
function cleanSettings(cfg) {
  const walk = (v, k = '') => {
    if (/key|token|secret|password|clientid|client_id|msa/i.test(k) && typeof v === 'string') return v ? '{HIDDEN}' : '';
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, walk(vv, kk)]));
    return v;
  };
  return walk(cfg || {});
}

// a text file, the end of it if it is big (and unpacked if .gz). root: the
// game folder it is in, if it is in one (then only a plain file, through gamefs)
async function readText(file, root = null) {
  const st = root ? await gamefs.stat(root, file) : await fsp.lstat(file).catch(() => null);
  if (!st || !st.isFile()) return null;
  const read = (opts) => (root ? gamefs.readFile(root, file, opts) : readOwn(file, st, opts));
  let buf;
  if (/\.gz$/i.test(file)) {
    if (st.size > FILE_MAX) return null;
    const packed = await read({ max: FILE_MAX });
    if (!packed) return null;
    buf = zlib.gunzipSync(packed, { maxOutputLength: 8 * FILE_MAX });
  } else {
    buf = await read({ max: FILE_MAX, tail: true });
    if (!buf) return null;
    if (st.size > FILE_MAX) return `(…only the last ${Math.round(FILE_MAX / 1048576)} MB of ${Math.round(st.size / 1048576)} MB)\n${buf.toString('utf8')}`;
  }
  return buf.toString('utf8');
}

// Havi Hub's own files (its logs, the engine's)
async function readOwn(file, st, { max, tail }) {
  const len = Math.min(st.size, max);
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, tail ? st.size - len : 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

// the newest files of a folder whose name matches, changed in the last days
// (root: the game folder the folder is in, if it is in one)
async function newest(dir, re, count, days = RECENT_DAYS, root = null) {
  let names = [];
  if (root) names = (await gamefs.readdir(root, dir)).filter((e) => e.isFile()).map((e) => e.name);
  else {
    try {
      names = await fsp.readdir(dir);
    } catch {
      return [];
    }
  }
  const since = Date.now() - days * 86400000;
  const found = [];
  for (const name of names) {
    if (!re.test(name)) continue;
    const full = path.join(dir, name);
    const st = root ? await gamefs.stat(root, full) : await fsp.lstat(full).catch(() => null);
    if (st && st.isFile() && st.mtimeMs >= since) found.push({ name, t: st.mtimeMs });
  }
  return found
    .sort((a, b) => b.t - a.t)
    .slice(0, count)
    .map((f) => f.name);
}

// A profile's instance.cfg as it can be shown: the values of what may be
// private (its variables, its commands, Java options with a value) hidden;
// the names stay, they tell what is set
const PRIVATE_CFG = /(?:Command|Cmd)$/i; // (Cmd: the names older versions of the engine used)

// Java's arguments without the values of its options (-Dname=value), nor an
// agent's file and options: argument by argument, each with its quotes (and
// again inside one that a stray quote made of several)
const ARG = /(?:\\"[^\r\n]*?(?:\\"|$)|"[^"\r\n]*(?:"|$)|'[^'\r\n]*(?:'|$)|[^\s"'\\]+|\\(?!"))+/g;
const ARG_VALUE = /(?<![\w.-])(-D[^=\s"'\\]{1,200}=)[^\s"'\\]+/g;
function cleanJvmArgs(text, { agents = false } = {}) {
  return String(text).replace(ARG, (arg) => {
    const bare = arg.replace(/\\"|["']/g, '');
    const m = /^(-D[^=]*=)./.exec(bare) || (agents && /^(-(?:javaagent|agentpath|agentlib)[:=])./i.exec(bare));
    return m ? `${m[1]}{HIDDEN}` : arg.replace(ARG_VALUE, '$1{HIDDEN}');
  });
}

function cleanInstanceCfg(text) {
  return String(text)
    .split(/\r?\n/)
    .map((ln) => {
      const m = /^([^=;#[\s][^=]*)=(.*)$/.exec(ln);
      if (!m) return ln;
      const [, key, value] = m;
      const k = key.trim();
      if (!value.trim()) return ln;
      if (PRIVATE_CFG.test(k) && !/^Override/i.test(k)) return `${key}={HIDDEN}`;
      if (k === 'notes') return `${key}={HIDDEN}`; // (what the person wrote for themselves)
      if (k === 'Env') {
        // only the names of the variables
        const names = [...value.matchAll(/\\?"([^"\\]+)\\?"\s*:/g)].map((x) => x[1]);
        return `${key}={HIDDEN: ${names.join(', ') || '?'}}`;
      }
      if (k === 'JvmArgs') {
        // (the quotes around it all are the file's: the arguments' own are \" in there)
        const q = /^\s*"(.*)"\s*$/.exec(value);
        return `${key}=${q ? `"${cleanJvmArgs(q[1], { agents: true })}"` : cleanJvmArgs(value, { agents: true })}`;
      }
      return ln;
    })
    .join('\n');
}

// what redact() covers: the keys given, the accounts' tokens, names and UUIDs
// (redact.unreadable: there are accounts and they couldn't be read)
async function redactorFor(src) {
  let accounts = null;
  let unreadable = false;
  if (src.accountsFile) {
    try {
      // (it may be encrypted: read through the vault, prism/accountvault.js)
      accounts = parseLenientJson(await require('./prism/accountvault').readText(src.accountsFile));
      unreadable = !accounts || !Array.isArray(accounts.accounts);
    } catch (e) {
      unreadable = e.code !== 'ENOENT';
    }
  }
  const secrets = [...(src.secrets || []), ...secretsIn(accounts)];
  for (const a of (!unreadable && accounts && accounts.accounts) || []) {
    const p = (a && a.profile) || {};
    if (p.id) secrets.push({ value: p.id, label: '{MINECRAFT_UUID}' });
    if (p.name) secrets.push({ value: p.name, label: '{MINECRAFT_USERNAME}' });
  }
  const redact = makeRedactor({ secrets, home: os.homedir(), user: userName(), unreadable });
  redact.unreadable = unreadable;
  return redact;
}

function userName() {
  try {
    return os.userInfo().username;
  } catch {
    return ''; // (a system with no entry for it)
  }
}

// Havi Hub's own log and the engine's, for the log viewer: what to look at
// when the game did not even start. which: 'app' (havihub.log, this start)
// or 'engine' (PrismLauncher-0.log, its newest). Covered like in the ZIP.
const LAUNCHER_LOGS = {
  app: { dir: 'appLogDir', re: /^havihub\.log$/ },
  engine: { dir: 'engineLogDir', re: /^PrismLauncher-\d+\.log$/i },
};
async function launcherLogFile(which, src) {
  const def = LAUNCHER_LOGS[which];
  const dir = def && src[def.dir];
  if (!dir) return null;
  const [name] = await newest(dir, def.re, 1, 3650);
  if (!name) return null;
  const file = path.join(dir, name);
  const st = await fsp.lstat(file).catch(() => null);
  return st && st.isFile() ? { which, name, file, size: st.size, mtime: st.mtimeMs } : null;
}
// -> [{ which, name, size, mtime }]
async function launcherLogs(src) {
  const out = [];
  for (const which of Object.keys(LAUNCHER_LOGS)) {
    const f = await launcherLogFile(which, src);
    if (f) out.push({ which: f.which, name: f.name, size: f.size, mtime: f.mtime });
  }
  return out;
}
// -> { text, truncated, size, name }
async function readLauncherLog(which, src) {
  const f = await launcherLogFile(which, src);
  if (!f) return { text: '', truncated: false, size: 0, name: '' };
  const text = await readText(f.file);
  const redact = await redactorFor(src);
  return { text: text === null ? '' : redact(text), truncated: f.size > FILE_MAX, size: f.size, name: f.name };
}

// The ZIP. src: {
//   info: text lines for info.txt, settings: Havi Hub's settings,
//   appLogDir, engineLogDir, accountsFile,
//   profiles: [{ id, name, gameDir, root, lastPlayed, console }] (console: its game console's file)
// } -> { file, files, bytes }
async function writeDiagnostics(dest, src) {
  const { writeZip } = require('./util/zip');
  const redact = await redactorFor(src);
  const items = [];
  let total = 0;
  const add = async (name, text) => {
    if (text === null || text === undefined) return;
    const buffer = Buffer.from(redact(text), 'utf8');
    await new Promise(setImmediate); // (the window answers between one file and the next)
    if (total + buffer.length > TOTAL_MAX) return;
    total += buffer.length;
    items.push({ name, buffer });
  };
  const info = [...(src.info || [])];
  if (redact.unreadable) info.push('', 'No se pudieron leer las cuentas: revisa los nombres antes de publicarlo.');
  await add('info.txt', `${info.join('\n')}\n`);
  await add('settings.json', `${JSON.stringify(cleanSettings(src.settings), null, 2)}\n`);
  if (src.appLogDir) for (const n of await newest(src.appLogDir, /^havihub(-\d+)?\.log$/, 3, 3650)) await add(`havihub/${n}`, await readText(path.join(src.appLogDir, n)));
  if (src.engineLogDir) for (const n of await newest(src.engineLogDir, /\.log$/i, 3, 3650)) await add(`engine/${n}`, await readText(path.join(src.engineLogDir, n)));
  const profiles = [...(src.profiles || [])].filter((p) => p && p.gameDir).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  let shown = 0;
  for (const p of profiles) {
    if (shown >= MAX_PROFILES) break;
    const game = p.gameDir;
    const logs = path.join(game, 'logs');
    const recent = await newest(logs, /^latest\.log$/, 1, RECENT_DAYS, game);
    const own = p.console ? await fsp.lstat(p.console).catch(() => null) : null;
    const hasConsole = Boolean(own && own.isFile() && own.mtimeMs >= Date.now() - RECENT_DAYS * 86400000);
    const crashes = await newest(path.join(game, 'crash-reports'), /\.txt$/i, 3, RECENT_DAYS, game);
    const hsErr = await newest(game, /^hs_err_pid\d+\.log$/i, 2, RECENT_DAYS, game);
    if (!recent.length && !hasConsole && !crashes.length && !hsErr.length) continue;
    shown++;
    const dir = `profiles/${String(p.id).replace(/[^\w .()[\]-]/g, '_')}`;
    if (hasConsole) await add(`${dir}/logs/havihub-console.log`, await readText(p.console));
    for (const n of recent) await add(`${dir}/logs/${n}`, await readText(path.join(logs, n), game));
    for (const n of crashes) await add(`${dir}/crash-reports/${n}`, await readText(path.join(game, 'crash-reports', n), game));
    for (const n of hsErr) await add(`${dir}/${n}`, await readText(path.join(game, n), game));
    if (p.root) {
      const cfg = await readText(path.join(p.root, 'instance.cfg'));
      await add(`${dir}/instance.cfg`, cfg === null ? null : cleanInstanceCfg(cfg));
      await add(`${dir}/mmc-pack.json`, await readText(path.join(p.root, 'mmc-pack.json')));
    }
  }
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await writeZip(tmp, items);
  await fsp.rename(tmp, dest);
  return { file: dest, files: items.length, bytes: fs.statSync(dest).size };
}

module.exports = { writeDiagnostics, launcherLogs, readLauncherLog, makeRedactor, redactorFor, coverTokens, cleanSettings, cleanInstanceCfg, cleanJvmArgs, secretsIn };
