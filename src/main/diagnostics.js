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
const path = require('node:path');
const zlib = require('node:zlib');
const gamefs = require('./util/gamefs');

const FILE_MAX = 5 * 1024 * 1024; // the end of a bigger log is what matters
const TOTAL_MAX = 60 * 1024 * 1024;
const RECENT_DAYS = 30;
const MAX_PROFILES = 12;

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// IPv4 addresses, but not loopback, 0.0.0.0, or ones that are part of a
// longer run of numbers and dots (versions such as 1.20.1.2 stay)
const IPV4 = /(^|[^\w.])((?:\d{1,3}\.){3}\d{1,3})(?![\w.]*\d)(?!\.\w)/g;
function censorIpv4(text) {
  return text.replace(IPV4, (m, pre, ip) => {
    const parts = ip.split('.').map(Number);
    if (parts.some((n) => n > 255)) return m;
    if (parts[0] === 127 || ip === '0.0.0.0') return m;
    return `${pre}{IPV4_ADDRESS}`;
  });
}

const PATTERNS = [
  // the computer's user name inside paths
  [/([A-Za-z]):\\Users\\[^\\\r\n"']+\\/g, '$1:\\Users\\{COMPUTER_USERNAME}\\'],
  [/([A-Za-z]):\\\\Users\\\\[^\\\r\n"']+\\\\/g, '$1:\\\\Users\\\\{COMPUTER_USERNAME}\\\\'],
  [/([A-Za-z]):\/Users\/[^/\r\n"']+\//g, '$1:/Users/{COMPUTER_USERNAME}/'],
  [/(^|[^\w])\/home\/[^/\r\n"']+\//g, '$1/home/{COMPUTER_USERNAME}/'],
  [/(^|[^\w])\/Users\/[^/\r\n"']+\//g, '$1/Users/{COMPUTER_USERNAME}/'],
  [/\b(USERNAME|USER|LOGNAME)=[^\s"';]+/g, '$1={COMPUTER_USERNAME}'],
  // tokens the game and the engine may print
  [/--accessToken[ =]\S+/g, '--accessToken {MINECRAFT_ACCESS_TOKEN}'],
  [/\(Session ID is token:[^:\r\n]+:[^)\r\n]+\)/g, '(Session ID is token:{MINECRAFT_ACCESS_TOKEN}:{MINECRAFT_UUID})'],
  [/("(?:accessToken|access_token|authToken|refreshToken|refresh_token|token|id_token|clientToken|client_token|apiKey|api_key|x-api-key)"\s*:\s*)"[^"]*"/gi, '$1"{TOKEN}"'],
  [/\b(Bearer|XBL3\.0 x=)\s*[A-Za-z0-9._~+/=;-]{12,}/g, '$1 {TOKEN}'],
  [/\b(access_token|refresh_token|code|key)=[A-Za-z0-9._~+/%-]{16,}/gi, '$1={TOKEN}'],
  // private keys (PEM, OpenSSH) and JSON Web Tokens (an old log can hold
  // a token that accounts.json no longer has)
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '{PRIVATE_KEY}'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '{TOKEN}'],
  // Java options and variables named like a secret: -Dsome.token=…, API_KEY=…
  [/(-D[\w.-]*(?:token|secret|password|passwd|apikey|api[._-]key|auth|credential)[\w.-]*=)\S+/gi, '$1{HIDDEN}'],
  [/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|APIKEY|API_KEY|CREDENTIAL)[A-Z0-9_]*=)[^\s"';]+/g, '$1{HIDDEN}'],
  // e-mail addresses
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '{EMAIL}'],
];

// secrets: [{ value, label }] covered word for word first (tokens, keys,
// account names and UUIDs; a UUID also without its dashes)
function makeRedactor({ secrets = [] } = {}) {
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
  return function redact(text) {
    let out = String(text);
    for (const [re, label] of literal) out = out.replace(re, label);
    for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
    return censorIpv4(out);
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
const PRIVATE_CFG = /^(PreLaunchCommand|WrapperCommand|PostExitCommand)$/;
function cleanInstanceCfg(text) {
  return String(text)
    .split(/\r?\n/)
    .map((ln) => {
      const m = /^([^=;#[\s][^=]*)=(.*)$/.exec(ln);
      if (!m) return ln;
      const [, key, value] = m;
      if (!value.trim()) return ln;
      if (PRIVATE_CFG.test(key.trim())) return `${key}={HIDDEN}`;
      if (key.trim() === 'Env') {
        // only the names of the variables
        const names = [...value.matchAll(/\\?"([^"\\]+)\\?"\s*:/g)].map((x) => x[1]);
        return `${key}={HIDDEN: ${names.join(', ') || '?'}}`;
      }
      if (key.trim() === 'JvmArgs') return `${key}=${value.replace(/(-D[^=\s]+=)\S+/g, '$1{HIDDEN}').replace(/(-(?:javaagent|agentpath|agentlib)[:=])\S+/gi, '$1{HIDDEN}')}`;
      return ln;
    })
    .join('\n');
}

// what redact() covers: the keys given, the accounts' tokens, names and UUIDs
async function redactorFor(src) {
  let accounts = null;
  if (src.accountsFile) {
    try {
      // (it may be encrypted: read through the vault, prism/accountvault.js)
      accounts = JSON.parse(await require('./prism/accountvault').readText(src.accountsFile));
    } catch {
      accounts = null;
    }
  }
  const secrets = [...(src.secrets || []), ...secretsIn(accounts)];
  for (const a of (accounts && accounts.accounts) || []) {
    const p = a.profile || {};
    if (p.id) secrets.push({ value: p.id, label: '{MINECRAFT_UUID}' });
    if (p.name) secrets.push({ value: p.name, label: '{MINECRAFT_USERNAME}' });
  }
  return makeRedactor({ secrets });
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
  const add = (name, text) => {
    if (text === null || text === undefined) return;
    const buffer = Buffer.from(redact(text), 'utf8');
    if (total + buffer.length > TOTAL_MAX) return;
    total += buffer.length;
    items.push({ name, buffer });
  };
  add('info.txt', `${(src.info || []).join('\n')}\n`);
  add('settings.json', `${JSON.stringify(cleanSettings(src.settings), null, 2)}\n`);
  if (src.appLogDir) for (const n of await newest(src.appLogDir, /^havihub(-\d+)?\.log$/, 3, 3650)) add(`havihub/${n}`, await readText(path.join(src.appLogDir, n)));
  if (src.engineLogDir) for (const n of await newest(src.engineLogDir, /\.log$/i, 3, 3650)) add(`engine/${n}`, await readText(path.join(src.engineLogDir, n)));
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
    if (hasConsole) add(`${dir}/logs/havihub-console.log`, await readText(p.console));
    for (const n of recent) add(`${dir}/logs/${n}`, await readText(path.join(logs, n), game));
    for (const n of crashes) add(`${dir}/crash-reports/${n}`, await readText(path.join(game, 'crash-reports', n), game));
    for (const n of hsErr) add(`${dir}/${n}`, await readText(path.join(game, n), game));
    if (p.root) {
      const cfg = await readText(path.join(p.root, 'instance.cfg'));
      add(`${dir}/instance.cfg`, cfg === null ? null : cleanInstanceCfg(cfg));
      add(`${dir}/mmc-pack.json`, await readText(path.join(p.root, 'mmc-pack.json')));
    }
  }
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await writeZip(tmp, items);
  await fsp.rename(tmp, dest);
  return { file: dest, files: items.length, bytes: fs.statSync(dest).size };
}

module.exports = { writeDiagnostics, launcherLogs, readLauncherLog, makeRedactor, cleanSettings, cleanInstanceCfg, secretsIn };
