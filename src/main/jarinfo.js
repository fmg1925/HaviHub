// What is inside a mod's jar, read once per file (by its SHA-1) and kept:
//   - the mods it has (its own and the ones it carries inside, "jar-in-jar"):
//     their ids, the ids they also provide, and the ones they need. The
//     search for a mod that breaks the game (app/lab.js) turns mods off
//     together with the ones that need them.
//   - the Java packages its code is in: the mods' activity (activity.js)
//     tells which mod did something by the classes in the call.
//   - signs of what malware does (security.js), read from each class's
//     constant pool: the classes and methods it uses and the texts it has.
//     They are hints, for files that are neither on Modrinth nor on
//     CurseForge: plenty of good mods start programs or download things.
const fsp = require('node:fs/promises');
const path = require('node:path');
const yauzl = require('yauzl');
const TOML = require('smol-toml');

// (2: Discord's folder only as a path, not "Discord/GitHub" in a text;
// 3: Chrome's "Login Data" only as a file name, not words in a sentence;
// 4: a class that can't be read doesn't stop the rest, and a jar that can't is said;
// 5: what is left out for its size, its depth or an odd name is said too;
// 6: Linux's places, starting with the computer and miners)
const VERSION = 6;
// how much of a jar is read: big jars (a whole library) are read in part
const MAX_CLASS = 4 * 1024 * 1024;
const MAX_TOTAL = 256 * 1024 * 1024;
const MAX_NESTED = 64 * 1024 * 1024;
const MAX_DEPTH = 2;
// ids that are the game, Java or a loader, never a mod in the folder
const BUILTIN = new Set(['minecraft', 'java', 'fabricloader', 'fabric-loader', 'quilt_loader', 'quilt_base', 'forge', 'neoforge', 'javafml', 'lowcodefml', 'mixin', 'mixinextras']);

// ------------------------------------------------------------ reading a zip
function openZip(src) {
  return new Promise((resolve, reject) => {
    const opts = { lazyEntries: true, autoClose: false, strictFileNames: false, decodeStrings: true, validateEntrySizes: true };
    const cb = (err, zip) => (err ? reject(err) : resolve(zip));
    if (Buffer.isBuffer(src)) yauzl.fromBuffer(src, opts, cb);
    else yauzl.open(src, opts, cb);
  });
}

function readEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  });
}

// every entry, with read() for the ones wanted
async function eachEntry(src, visit) {
  const zip = await openZip(src);
  try {
    await new Promise((resolve, reject) => {
      zip.on('entry', (entry) => {
        Promise.resolve(visit(entry, () => readEntry(zip, entry)))
          .then(() => zip.readEntry())
          .catch(reject);
      });
      zip.on('end', resolve);
      zip.on('error', reject);
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

// ------------------------------------------------------------ class files
// The constant pool of a class: the classes it names, the methods it calls
// (class.method) and its texts
function constantPool(buf) {
  if (buf.length < 10 || buf.readUInt32BE(0) !== 0xcafebabe) return null;
  const count = buf.readUInt16BE(8);
  const utf8 = new Array(count);
  const entries = new Array(count);
  let p = 10;
  for (let i = 1; i < count; i++) {
    const tag = buf[p++];
    switch (tag) {
      case 1: {
        const len = buf.readUInt16BE(p);
        utf8[i] = buf.toString('utf8', p + 2, p + 2 + len);
        p += 2 + len;
        break;
      }
      case 3:
      case 4:
        p += 4;
        break;
      case 5:
      case 6:
        p += 8;
        i++;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        entries[i] = [tag, buf.readUInt16BE(p)];
        p += 2;
        break;
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        entries[i] = [tag, buf.readUInt16BE(p), buf.readUInt16BE(p + 2)];
        p += 4;
        break;
      case 15:
        p += 3;
        break;
      default:
        return null; // not a class file this knows
    }
    if (p > buf.length) return null;
  }
  const classes = [];
  const strings = [];
  const methods = [];
  const className = (i) => (entries[i] && entries[i][0] === 7 ? utf8[entries[i][1]] : '');
  for (let i = 1; i < count; i++) {
    const e = entries[i];
    if (!e) continue;
    if (e[0] === 7 && utf8[e[1]]) classes.push(utf8[e[1]]);
    else if (e[0] === 8 && utf8[e[1]] !== undefined) strings.push(utf8[e[1]]);
    else if (e[0] === 10 || e[0] === 11) {
      const nat = entries[e[2]];
      if (nat && nat[0] === 12) methods.push(`${className(e[1])}.${utf8[nat[1]]}`);
    }
  }
  // the class's own name: this_class, right after the pool and the access flags
  let self = '';
  if (p + 4 <= buf.length) self = className(buf.readUInt16BE(p + 2));
  return { self, classes, strings, methods };
}

// ------------------------------------------------------------ what malware does
// Each sign and how much it weighs (what each one means, for the person, is
// in the page: renderer/lib/safety.js)
const SIGNS = {
  netload: { level: 'high' }, // downloads code from the web and runs it
  memload: { level: 'high' }, // runs code hidden inside itself
  webhook: { level: 'high' }, // sends data to a Discord/Telegram webhook
  stealer: { level: 'high' }, // looks for passwords, cookies, wallets, other launchers' accounts
  startup: { level: 'high' }, // starts with the computer
  miner: { level: 'high' }, // connects to a cryptocurrency pool
  unreadable: { level: 'high' }, // the jar can't be looked into (Java may still open it)
  session: { level: 'medium' }, // uses the account's session and the network
  exec: { level: 'medium' }, // can start programs
  native: { level: 'medium' }, // brings native code
  attach: { level: 'medium' }, // can change Java's code while it runs
  obfuscated: { level: 'low' }, // code made not to be understood
  blob: { level: 'low' }, // large encoded data
};
const LEVELS = { none: 0, low: 1, medium: 2, high: 3 };

const NET = /^(java\/net\/(URL|Socket|HttpURLConnection|URLConnection|DatagramSocket)$|java\/net\/http\/|okhttp3\/|org\/apache\/http\/)/;
const NET_METHODS = /^java\/net\/(URL\.(openConnection|openStream)|Socket\.(connect|<init>))|^java\/net\/http\/HttpClient\./;
const CLASSLOAD = /^(java\/net\/URLClassLoader\.(<init>|newInstance)|java\/lang\/ClassLoader\.defineClass|java\/lang\/invoke\/MethodHandles\$Lookup\.defineClass|sun\/misc\/Unsafe\.define|jdk\/internal\/misc\/Unsafe\.define|java\/security\/SecureClassLoader\.defineClass)/;
const WEBHOOK = /discord(app)?\.com\/api\/webhooks|api\.telegram\.org\/bot|hooks\.slack\.com\/services/i;
const STEAL_STRONG = /Local Storage[\\/]leveldb|Network[\\/]Cookies|wallet\.dat|launcher_accounts(_microsoft_store)?\.json|[\\/]Exodus[\\/]|[\\/]Electrum[\\/]|lunarclient[\\/]settings[\\/]game[\\/]accounts|\.feather[\\/]accounts|essential[\\/]microsoft_accounts|(^|[\\/])(logins\.json|key4\.db)$|[\\/]?\.ssh[\\/]id_|(Default|Profile \d+)[\\/]Cookies$|Telegram Desktop[\\/]tdata/i;
// (Chrome's password file, by its exact name: not "login data" in a sentence,
// as ScamScreener's warning to players has)
const LOGIN_DATA = /(^|[\\/])Login Data( For Account)?$/;
const STEAL_WEAK = /[\\/.]discord(canary|ptb)?[\\/](?!api\/webhooks)|Google[\\/]Chrome[\\/]User Data|BraveSoftware|Opera Software|Mozilla[\\/]Firefox[\\/]Profiles|launcher_profiles\.json|AppData[\\/]Roaming|\.mozilla[\\/]firefox|\.config[\\/](google-chrome|chromium|discord)|(^|[\\/])\.ssh([\\/]|$)|[\\/]\.gnupg|[\\/]keyrings/i;
const STARTUP = /CurrentVersion[\\/]+Run(Once)?([\\/]|$)|Programs[\\/]+Startup([\\/]|$)|\.config[\\/]autostart|Library[\\/]LaunchAgents/i;
const MINER = /stratum\+(tcp|ssl|tls):/i;
const SESSION = /\.(getAccessToken|getSessionId|method_1674|method_1675|func_148254_d|func_111286_b)$/;
const EXEC = /^(java\/lang\/ProcessBuilder\.(start|<init>)|java\/lang\/Runtime\.exec)/;
const ATTACH = /^(com\/sun\/tools\/attach\/|java\/lang\/instrument\/)/;
const NATIVE_LOAD = /^java\/lang\/(System|Runtime)\.(load|loadLibrary)$/;
const NATIVE_FILE = /\.(dll|so|dylib|jnilib)$/i;
const BASE64 = /^[A-Za-z0-9+/=\r\n]{4096,}$/;

function classSigns(cp, add) {
  const net = cp.classes.some((c) => NET.test(c)) || cp.methods.some((m) => NET_METHODS.test(m));
  // (a loader made here, or classes defined from bytes: not one only looked at)
  const load = cp.methods.some((m) => CLASSLOAD.test(m));
  const loadsByName = cp.methods.some((m) => /\.(loadClass|forName)$/.test(m));
  // (java.net.URL alone is also how local files are named: a connection
  // opened, an HTTP client, or a web address)
  const remote = cp.methods.some((m) => NET_METHODS.test(m)) || cp.classes.some((c) => /^(java\/net\/http\/|okhttp3\/|org\/apache\/http\/)/.test(c)) || cp.strings.some((s) => /^https?(:\/\/|$)/i.test(s));
  // a class loader fed from the web, in one class (fractureiser's first step)
  if (load && loadsByName && remote) add('netload');
  // a class made from text in the jar (Base64, or an array of bytes)
  if (load && cp.classes.includes('java/util/Base64') && cp.methods.some((m) => /defineClass|define(Anonymous|Hidden)Class/.test(m))) add('memload');
  for (const s of cp.strings) {
    if (WEBHOOK.test(s)) add('webhook');
    if (STEAL_STRONG.test(s) || LOGIN_DATA.test(s)) add('stealer', 2);
    else if (STEAL_WEAK.test(s)) add('stealer', 1);
    if (STARTUP.test(s)) add('startup');
    if (MINER.test(s)) add('miner');
    if (s.length >= 4096 && BASE64.test(s)) add('blob');
  }
  if (net && cp.methods.some((m) => SESSION.test(m))) add('session');
  if (cp.methods.some((m) => EXEC.test(m))) add('exec');
  if (cp.classes.some((c) => ATTACH.test(c))) add('attach');
  if (cp.methods.some((m) => NATIVE_LOAD.test(m))) add('native-load');
}

// ------------------------------------------------------------ mod metadata
function lenientJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // comments and trailing commas, which some mods have
    try {
      return JSON.parse(text.replace(/^[ \t]*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

const ids = (list) => (Array.isArray(list) ? list : []).map((x) => (typeof x === 'string' ? x : x && x.id)).filter((x) => typeof x === 'string' && x);

function modsFrom(name, buf) {
  const text = buf.toString('utf8');
  if (name === 'fabric.mod.json') {
    const j = lenientJson(text);
    if (!j || typeof j.id !== 'string') return [];
    return [{ id: j.id, version: String(j.version || ''), provides: ids(j.provides), depends: Object.keys(j.depends && typeof j.depends === 'object' ? j.depends : {}), loader: 'fabric' }];
  }
  if (name === 'quilt.mod.json') {
    const j = lenientJson(text);
    const q = j && j.quilt_loader;
    if (!q || typeof q.id !== 'string') return [];
    const deps = (Array.isArray(q.depends) ? q.depends : []).filter((d) => !(d && typeof d === 'object' && d.optional)).map((d) => (typeof d === 'string' ? d : d && d.id));
    return [{ id: q.id, version: String(q.version || ''), provides: ids(q.provides), depends: deps.filter(Boolean), loader: 'quilt' }];
  }
  if (name === 'META-INF/mods.toml' || name === 'META-INF/neoforge.mods.toml') {
    let t = null;
    try {
      t = TOML.parse(text);
    } catch {
      return [];
    }
    const mods = Array.isArray(t.mods) ? t.mods : [];
    const deps = t.dependencies && typeof t.dependencies === 'object' ? t.dependencies : {};
    const loader = name.includes('neoforge') ? 'neoforge' : 'forge';
    return mods
      .filter((m) => m && typeof m.modId === 'string')
      .map((m) => ({
        id: m.modId,
        version: String(m.version || ''),
        provides: [],
        depends: (Array.isArray(deps[m.modId]) ? deps[m.modId] : [])
          // Forge: mandatory = true; NeoForge: type = "required" (the default)
          .filter((d) => d && typeof d.modId === 'string' && (d.mandatory === true || (d.mandatory === undefined && (d.type === undefined || String(d.type).toLowerCase() === 'required'))))
          .map((d) => d.modId),
        loader,
      }));
  }
  if (name === 'mcmod.info') {
    const j = lenientJson(text);
    const list = Array.isArray(j) ? j : j && Array.isArray(j.modList) ? j.modList : [];
    return list.filter((m) => m && typeof m.modid === 'string').map((m) => ({ id: m.modid, version: String(m.version || ''), provides: [], depends: ids(m.requiredMods).map((x) => x.split('@')[0]), loader: 'forge' }));
  }
  return [];
}

const META = new Set(['fabric.mod.json', 'quilt.mod.json', 'META-INF/mods.toml', 'META-INF/neoforge.mods.toml', 'mcmod.info']);

// ------------------------------------------------------------ one jar
async function inspectSource(src, depth, budget, out) {
  const local = { classes: 0, short: 0 };
  await eachEntry(src, async (entry, read) => {
    const name = entry.fileName;
    if (name.endsWith('/')) {
      // (a folder's name, that Java runs as a class all the same)
      if (/\.(class|jar)\/$/i.test(name) && entry.uncompressedSize > 0) out.signs.set('unreadable', 1);
      return;
    }
    if (META.has(name) && entry.uncompressedSize < 1024 * 1024) {
      const text = await read();
      let mods = [];
      try {
        mods = modsFrom(name, text);
      } catch {
        /* a file of its own making: what the mod is called isn't known */
      }
      if (depth === 0) out.mods.push(...mods);
      else out.nested.push(...mods);
      return;
    }
    if (NATIVE_FILE.test(name)) {
      out.natives.add(path.basename(name));
      return;
    }
    if (/\.jar$/i.test(name)) {
      if (depth >= MAX_DEPTH || entry.uncompressedSize > MAX_NESTED || budget.left < entry.uncompressedSize) {
        out.signs.set('unreadable', 1); // (not looked at: said, never as if it were all well)
        return;
      }
      budget.left -= entry.uncompressedSize;
      try {
        await inspectSource(await read(), depth + 1, budget, out);
      } catch {
        out.signs.set('unreadable', 1);
      }
      return;
    }
    if (!name.endsWith('.class')) return;
    if (name.includes('module-info') || name.includes('package-info')) return;
    const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/')).replace(/^META-INF\/versions\/\d+\//, '') : '';
    out.packages.add(dir.replace(/\//g, '.'));
    local.classes++;
    const simple = name.slice(name.lastIndexOf('/') + 1, -'.class'.length).split('$')[0];
    if (simple.length <= 2 || /[^\x20-\x7e]/.test(simple)) local.short++;
    if (entry.uncompressedSize > MAX_CLASS || budget.left < entry.uncompressedSize) {
      out.signs.set('unreadable', 1);
      return;
    }
    budget.left -= entry.uncompressedSize;
    // (one class is not the end of it: Java only fails on the ones it loads.
    // One that can't be taken out of the jar is said: Java is less strict)
    let data = null;
    try {
      data = await read();
    } catch {
      out.signs.set('unreadable', 1);
      return;
    }
    let cp = null;
    try {
      cp = constantPool(data);
    } catch {
      return; // cut or damaged inside
    }
    if (cp) classSigns(cp, (sign, weight = 1) => out.signs.set(sign, (out.signs.get(sign) || 0) + weight));
  });
  out.classes += local.classes;
  out.short += local.short;
}

// What a jar has: { version, mods, nested, packages, signs, risk }
async function inspect(file) {
  const out = { mods: [], nested: [], packages: new Set(), signs: new Map(), natives: new Set(), classes: 0, short: 0 };
  const budget = { left: MAX_TOTAL };
  // a jar that can't be read to its end (a mod made to hide, or a file cut
  // short): what was seen counts, and it is said
  await inspectSource(file, 0, budget, out).catch((e) => {
    if (e && ['ENOENT', 'EMFILE', 'ENFILE', 'EIO', 'EBUSY', 'EACCES', 'EPERM'].includes(e.code)) throw e;
    out.signs.set('unreadable', 1);
  });
  const signs = new Set();
  for (const [k, n] of out.signs) {
    if (k === 'stealer' && n < 2) continue;
    if (k === 'native-load') continue;
    signs.add(k);
  }
  if (out.natives.size && out.signs.has('native-load')) signs.add('native');
  if (out.classes >= 40 && out.short / out.classes > 0.6) signs.add('obfuscated');
  const list = [...signs].sort((a, b) => LEVELS[SIGNS[b].level] - LEVELS[SIGNS[a].level]);
  const risk = list.length ? SIGNS[list[0]].level : 'none';
  return {
    version: VERSION,
    mods: out.mods,
    nested: out.nested,
    packages: [...out.packages].filter((p) => p !== '').sort(),
    signs: list,
    risk,
    partial: budget.left <= 0,
  };
}

// ------------------------------------------------------------ cache
// <cacheDir>/jarinfo.json: sha1 → what inspect() found
class JarInfoCache {
  constructor(cacheDir) {
    this.file = path.join(cacheDir, 'jarinfo.json');
    this.data = null;
    this.timer = null;
  }

  async load() {
    if (this.data) return this.data;
    try {
      const d = JSON.parse(await fsp.readFile(this.file, 'utf8'));
      this.data = d && d.version === VERSION && d.items && typeof d.items === 'object' ? d.items : {};
    } catch {
      this.data = {};
    }
    return this.data;
  }

  async get(file, sha1) {
    const data = await this.load();
    if (data[sha1]) {
      data[sha1].used = Date.now();
      return data[sha1];
    }
    // (not kept when the file itself couldn't be read now: tried again the next time)
    const info = await inspect(file).catch(() => null);
    if (!info) return { version: VERSION, mods: [], nested: [], packages: [], signs: ['unreadable'], risk: 'high', error: true };
    data[sha1] = { ...info, used: Date.now() };
    this.saveSoon();
    return data[sha1];
  }

  saveSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save().catch(() => {}), 2000);
    if (this.timer.unref) this.timer.unref();
  }

  async save() {
    if (!this.data) return;
    // the ones not used for 60 days go
    const old = Date.now() - 60 * 86400000;
    for (const [k, v] of Object.entries(this.data)) if (!v.used || v.used < old) delete this.data[k];
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify({ version: VERSION, items: this.data }));
    await fsp.rename(tmp, this.file);
  }
}

// The mods that need each mod, among the ones given ([{ file, info }]):
// file → the files that can't run without it (directly or not)
function dependents(list) {
  const provider = new Map(); // id → file
  for (const { file, info } of list) {
    for (const m of [...(info.mods || []), ...(info.nested || [])]) {
      for (const id of [m.id, ...(m.provides || [])]) if (id && !provider.has(id)) provider.set(id, file);
    }
  }
  const needs = new Map(); // file → files it needs
  for (const { file, info } of list) {
    const set = new Set();
    for (const m of info.mods || []) {
      for (const d of m.depends || []) {
        if (BUILTIN.has(d)) continue;
        const p = provider.get(d);
        if (p && p !== file) set.add(p);
      }
    }
    needs.set(file, set);
  }
  const out = new Map();
  for (const { file } of list) out.set(file, new Set());
  for (const [file, set] of needs) for (const p of set) out.get(p).add(file);
  // transitively
  const closure = new Map();
  const walk = (file) => {
    if (closure.has(file)) return closure.get(file);
    const seen = new Set();
    const stack = [...(out.get(file) || [])];
    while (stack.length) {
      const f = stack.pop();
      if (seen.has(f) || f === file) continue;
      seen.add(f);
      stack.push(...(out.get(f) || []));
    }
    closure.set(file, seen);
    return seen;
  };
  for (const { file } of list) walk(file);
  return { dependents: closure, needs };
}

module.exports = { inspect, JarInfoCache, constantPool, dependents, SIGNS, LEVELS, BUILTIN, VERSION };
