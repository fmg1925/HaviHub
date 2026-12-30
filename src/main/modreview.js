// Notes about mods found on this computer, waiting to be reviewed: from what
// each mod did in a recorded game (activity.js: the sites it reached, the
// files it read and wrote outside the game, the programs it started) and
// from the worst signs in its code (jarinfo.js). They stay here, as "en
// revisión", until the person dismisses them or copies one for Havi Hub's
// list (shared/mod-notes.json): nothing is sent anywhere by itself.
//
// <userData>/mod-review.json
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { hashFile } = require('./util/hash');
const { cleanText } = require('../shared/limits');
const { indexNotes, notesFor, cleanNote } = require('../shared/modnotes');

// (2: the rules of version 1 took the game's own files and some of the
// system's lookups for what a mod did; what they found is dropped)
const VERSION = 2;
const MAX_MODS = 500;
const MAX_EXAMPLES = 3;

// Minecraft's own (accounts, skins, Realms): what every game reaches
const GAME_HOSTS = ['mojang.com', 'minecraft.net', 'minecraftservices.com', 'minecraft-services.net', 'microsoft.com', 'live.com', 'xboxlive.com', 'microsoftonline.com', 'msauth.net', 'msftauth.net'];
// where mods usually look for updates or download their own files
const UPDATE_HOSTS = ['modrinth.com', 'curseforge.com', 'forgecdn.net', 'github.com', 'githubusercontent.com', 'minecraftforge.net', 'neoforged.net', 'fabricmc.net', 'quiltmc.org'];
const WEB_PORTS = new Set([80, 443, 8080, 8443]);
// services that what the mod is for needs: what each one is
const SERVICES = [
  { hosts: ['hypixel.net'], es: 'es la API de Hypixel, que usan los mods de Hypixel para leer datos del juego', en: "it is Hypixel's API, which Hypixel mods use to read game data" },
  { hosts: ['crowdin.com', 'crowdin.net'], es: 'es Crowdin, un servicio de traducciones: suele ser para descargar las traducciones del mod', en: "it is Crowdin, a translation service: usually to download the mod's translations" },
];
// words of a file name that aren't the mod's name
const NOT_NAME = /^(fabric|forge|neoforge|quilt|mc|universal|all|client|server)$/i;
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// a mod's names as its own site's address may have them (its name, its
// file's name before the version, its id), long enough to mean something
function ownNames({ mod, file, modId }) {
  const names = String(mod || '').split(' / ').map(squash);
  const words = [];
  for (const w of String(file || '').replace(/\.jar$/i, '').split(/[-_+ ]/)) {
    if (/^v?\d/i.test(w)) break;
    if (!NOT_NAME.test(w)) words.push(w);
  }
  names.push(squash(words.join('')));
  if (modId) names.push(squash(modId));
  return [...new Set(names)].filter((n) => n.length >= 5);
}

// The note a connection gives (null: Minecraft's own, this computer, the
// local network). who: { mod, file, modId }; traffic: ", 2 KB" or ""
function netNote(host, port, n, traffic, who) {
  if (isLocal(host) || within(host, GAME_HOSTS)) return null;
  const times = { es: `${n} ${n === 1 ? 'vez' : 'veces'}${traffic}`, en: `${n} ${n === 1 ? 'time' : 'times'}${traffic}` };
  if (within(host, UPDATE_HOSTS)) {
    return { id: `net:${host}`, kind: 'other', severity: 'info', text: { es: `Se conecta a ${host} (${times.es}): suele ser para buscar actualizaciones o descargar sus archivos.`, en: `Connects to ${host} (${times.en}): usually to look for updates or download its files.` } };
  }
  if (!WEB_PORTS.has(port)) {
    return { id: `net:${host}:${port}`, kind: 'other', severity: 'info', text: { es: `Se conectó a ${host}, puerto ${port} (${times.es}).`, en: `Connected to ${host}, port ${port} (${times.en}).` } };
  }
  const service = SERVICES.find((s) => within(host, s.hosts));
  if (service) {
    return { id: `net:${host}`, kind: 'other', severity: 'info', text: { es: `Se conecta a ${host} (${times.es}): ${service.es}.`, en: `Connects to ${host} (${times.en}): ${service.en}.` } };
  }
  // (the address without its last part, .com or .net: "docs.fancymenu")
  const address = squash(host.split('.').slice(0, -1).join(''));
  if (ownNames(who).some((name) => address.includes(name))) {
    return { id: `net:${host}`, kind: 'other', severity: 'info', text: { es: `Se conecta a ${host}, su propio sitio (${times.es}): suele ser para buscar novedades o descargar sus datos.`, en: `Connects to ${host}, its own site (${times.en}): usually to look for news or download its data.` } };
  }
  return { id: `net:${host}`, kind: 'telemetry', severity: 'warn', text: { es: `Se conectó a ${host} durante la partida (${times.es}). Revisa qué envía.`, en: `Connected to ${host} during the game (${times.en}). Check what it sends.` } };
}

// A telemetry note kept from before these rules, told again with them
// (its count and traffic come from its text)
function retold(note, mod) {
  if (note.own || note.kind !== 'telemetry' || !/^net:[^:]+$/.test(note.id)) return null;
  const m = /\((\d+) veces(, [\d.]+ [KM]B)?\)/.exec((note.text && note.text.es) || '');
  if (!m) return null;
  const again = netNote(note.id.slice(4), 443, Number(m[1]), m[2] || '', { mod: mod.name, file: mod.file, modId: ((mod.match && mod.match.modId) || [])[0] });
  return again && again.kind !== 'telemetry' ? again : null;
}
// files no mod has a reason to read: other programs' passwords, keys and
// accounts (as jarinfo.js STEAL_STRONG/STEAL_WEAK, plus the person's keys)
const SENSITIVE = /Local Storage[\\/]leveldb|Login Data|[\\/]Cookies\b|wallet\.dat|launcher_accounts|launcher_profiles\.json|[\\/]Exodus[\\/]|[\\/]Electrum[\\/]|lunarclient|\.feather[\\/]|microsoft_accounts|[\\/]discord(canary|ptb)?[\\/]|Google[\\/]Chrome|BraveSoftware|Opera Software|[\\/]\.mozilla[\\/]|Mozilla[\\/]Firefox|[\\/]\.ssh[\\/]|[\\/]\.gnupg[\\/]|[\\/]keyrings[\\/]|[\\/]\.aws[\\/]|(havihub|Havi Hub)[\\/]config\.json$|accounts\.json$/i;
// programs that only tell what the computer has (the graphics card, the
// system's libraries): what mods like Sodium or C2ME ask, nothing to note
const LOOKUPS = new Set(['lspci', 'ldconfig', 'ldconfig.real', 'ldd', 'id', 'uname', 'lsb_release', 'nvidia-smi', 'glxinfo', 'vulkaninfo', 'lscpu', 'getconf', 'sw_vers', 'system_profiler', 'systeminfo', 'systeminfo.exe']);
// the code signs worth a note by themselves (jarinfo.js SIGNS, the 'high' ones)
const CODE_SIGNS = {
  netload: { es: 'Su código descarga código de internet y lo ejecuta (como hacía fractureiser).', en: 'Its code downloads code from the internet and runs it (as fractureiser did).' },
  memload: { es: 'Su código ejecuta código escondido dentro del propio archivo.', en: 'Its code runs code hidden inside its own file.' },
  webhook: { es: 'Su código tiene la dirección de un webhook de Discord, Telegram o Slack, la forma más usada para enviar datos robados.', en: 'Its code has a Discord, Telegram or Slack webhook address, the most common way to send stolen data.' },
  stealer: { es: 'Su código busca contraseñas, cookies, carteras o cuentas de otros launchers.', en: 'Its code looks for passwords, cookies, wallets or other launchers\' accounts.' },
};

const hostOf = (target) => {
  const m = /^(.*):(\d+)$/.exec(String(target || ''));
  const host = (m ? m[1].replace(/^\[|\]$/g, '') : String(target || '')).toLowerCase();
  // (written by the agent in the game folder: only what a host name can have)
  return { host: /^[a-z0-9.:_-]{1,253}$/.test(host) ? host : '?', port: m ? Number(m[2]) : 0 };
};
const within = (host, list) => list.some((d) => host === d || host.endsWith(`.${d}`));
// this computer, the local network
function isLocal(host) {
  if (!host || host === '?' || host === 'localhost' || host.endsWith('.local') || host.endsWith('.lan')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return true;
  const m = /^172\.(\d+)\./.exec(host);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host);
}

// a path as it may be shown and shared: the person's folder as ~
function tidyPath(p, home) {
  let s = String(p || '');
  if (home && (s === home || s.startsWith(`${home}/`) || s.startsWith(`${home}\\`))) s = `~${s.slice(home.length)}`;
  // (the person's name, as a folder anywhere else: /run/media/<name>, C:\\Users\\<name>)
  const user = String(home || '').split(/[\\/]/).filter(Boolean).pop() || '';
  if (user) s = s.split(/([\\/])/).map((part) => (part === user ? '<usuario>' : part)).join('');
  return cleanText(s, 200);
}

const kb = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

// The notes one recorded game gives each mod: file name → [note]
// (note: { id, kind, severity, text: { es, en } })
function notesFromActivity(record, { home = os.homedir() } = {}) {
  const byMod = new Map();
  const add = (file, note) => {
    if (!byMod.has(file)) byMod.set(file, new Map());
    const m = byMod.get(file);
    if (!m.has(note.id)) m.set(note.id, note);
  };
  const outside = new Map(); // file → { read: {paths, sensitive}, write: {paths} }
  for (const it of (record && record.items) || []) {
    if (!it || !it.file) continue;
    if (it.kind === 'net') {
      const { host, port } = hostOf(it.target);
      const note = netNote(host, port, it.n, it.bytes ? `, ${kb(it.bytes)}` : '', { mod: it.mod, file: it.file });
      if (note) add(it.file, note);
    } else if ((it.kind === 'read' || it.kind === 'write') && (it.place === 'home' || it.place === 'other')) {
      if (!outside.has(it.file)) outside.set(it.file, { read: [], write: [], sensitive: [] });
      const o = outside.get(it.file);
      if (it.kind === 'read' && SENSITIVE.test(it.target)) o.sensitive.push(it.target);
      else o[it.kind].push(it.target);
    } else if (it.kind === 'exec') {
      const cmd = tidyPath(String(it.target || '').trim().split(/\s+/)[0] || '?', home);
      if (LOOKUPS.has(cmd.split(/[\\/]/).pop().toLowerCase())) continue;
      add(it.file, { id: `exec:${path.basename(cmd)}`, kind: 'other', severity: 'warn', text: { es: `Inició un programa: ${cmd}`, en: `Started a program: ${cmd}` } });
    }
  }
  for (const [file, o] of outside) {
    const ex = (list) => [...new Set(list)].slice(0, MAX_EXAMPLES).map((p) => tidyPath(p, home)).join(', ');
    const n = (list) => new Set(list).size;
    if (o.sensitive.length) add(file, { id: 'read:sensitive', kind: 'malware', severity: 'danger', text: { es: `Leyó archivos con contraseñas, cuentas o claves de otros programas (${n(o.sensitive)}): ${ex(o.sensitive)}`, en: `Read files with other programs' passwords, accounts or keys (${n(o.sensitive)}): ${ex(o.sensitive)}` } });
    if (o.read.length) add(file, { id: 'read:outside', kind: 'other', severity: 'warn', text: { es: `Leyó archivos fuera de la carpeta del juego (${n(o.read)}), como ${ex(o.read)}`, en: `Read files outside the game folder (${n(o.read)}), such as ${ex(o.read)}` } });
    if (o.write.length) add(file, { id: 'write:outside', kind: 'other', severity: 'warn', text: { es: `Escribió archivos fuera de la carpeta del juego (${n(o.write)}), como ${ex(o.write)}`, en: `Wrote files outside the game folder (${n(o.write)}), such as ${ex(o.write)}` } });
  }
  return new Map([...byMod].map(([f, m]) => [f, [...m.values()]]));
}

// A connection note (net:<host> or net:<host>:<port>) to a server, or a
// subdomain of one, that Havi Hub's list explains (its note's hosts)
function explainedNet(id, hosts) {
  if (!id.startsWith('net:') || !hosts.length) return false;
  const host = id.slice(4).replace(/:\d+$/, '');
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

// The notes the code of one jar gives (jarinfo.js signs)
function notesFromSigns(signs) {
  return (signs || []).filter((s) => CODE_SIGNS[s]).map((s) => ({ id: `code:${s}`, kind: 'malware', severity: 'danger', text: CODE_SIGNS[s] }));
}

// How Havi Hub's list would find this mod (shared/modnotes.js match)
function matchOf(item) {
  const match = {};
  const push = (k, v) => {
    const s = v === undefined || v === null ? '' : String(v).trim();
    if (!s) return;
    if (!match[k]) match[k] = [];
    if (!match[k].includes(s)) match[k].push(s);
  };
  if (item.meta && (item.meta.provider === 'modrinth' || item.meta.provider === 'curseforge')) {
    push(item.meta.provider, item.meta.projectId);
    push(item.meta.provider, item.meta.slug);
  }
  push('modId', item.modId);
  return match;
}

class ModReview {
  // file: <userData>/mod-review.json; content: prism/content.js; cache: jarinfo cache
  // known(): Havi Hub's list of notes (modnotes.js), whose servers are already explained
  constructor({ file, content, cache, known = async () => null, home = os.homedir(), now = () => Date.now() }) {
    this.file = file;
    this.known = known;
    this.content = content;
    this.cache = cache;
    this.home = home;
    this.now = now;
    this.data = null;
    this.queue = Promise.resolve();
  }

  async load() {
    if (!this.data) {
      try {
        const d = JSON.parse(await fsp.readFile(this.file, 'utf8'));
        this.data = d && d.version === VERSION && d.mods && typeof d.mods === 'object' ? d : null;
      } catch {
        this.data = null;
      }
      if (!this.data) this.data = { version: VERSION, mods: {} };
      for (const mod of Object.values(this.data.mods)) {
        for (const [id, n] of Object.entries(mod.notes || {})) {
          const again = retold(n, mod);
          if (again) mod.notes[id] = { ...n, kind: again.kind, severity: again.severity, text: again.text };
        }
      }
    }
    return this.data;
  }

  async save() {
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.data));
    await fsp.rename(tmp, this.file);
  }

  // one change at a time (games of two profiles can end together)
  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  // a profile's recorded game (activity.js record): its mods' notes, merged
  // with what earlier games found; returns how many notes are new
  fromActivity(profileId, record) {
    return this.serial(async () => {
      const data = await this.load();
      const { items } = await this.content.list(profileId, 'mods').catch(() => ({ items: [] }));
      const byFile = new Map(items.filter((i) => !i.isDir).map((i) => [i.baseName, i]));
      const found = notesFromActivity(record, { home: this.home });
      const explained = await this.explainedHosts();
      // the worst signs in each mod's code, for every mod of the profile
      // (and the ones its code no longer gives, after a better check: gone)
      const scanned = new Map(); // file → the code notes it gives now
      if (this.cache) {
        for (const it of items) {
          if (it.isDir || !it.enabled || !/\.jar$/i.test(it.baseName)) continue;
          const sha1 = await hashFile(it.path, 'sha1').catch(() => null);
          const info = sha1 ? await this.cache.get(it.path, sha1).catch(() => null) : null;
          const notes = notesFromSigns(info && info.signs);
          if (info) scanned.set(it.baseName, new Set(notes.map((n) => n.id)));
          if (notes.length) found.set(it.baseName, [...(found.get(it.baseName) || []), ...notes]);
        }
      }
      let added = 0;
      const at = this.now();
      for (let [file, notes] of found) {
        const item = byFile.get(file);
        if (!item) continue;
        // a server Havi Hub's list already explains for this mod
        const hosts = explained(item);
        notes = notes.filter((n) => !explainedNet(n.id, hosts));
        if (!notes.length) continue;
        const key = item.modId ? `id:${item.modId.toLowerCase()}` : `file:${file.toLowerCase()}`;
        if (!data.mods[key] && Object.keys(data.mods).length >= MAX_MODS) continue;
        const mod = data.mods[key] || (data.mods[key] = { key, name: cleanText(item.name || file, 64), match: {}, notes: {} });
        mod.name = cleanText(item.name || mod.name, 64);
        const m = matchOf(item);
        for (const k of Object.keys(m)) mod.match[k] = [...new Set([...(mod.match[k] || []), ...m[k]])].slice(0, 10);
        mod.file = file;
        for (const n of notes) {
          const cur = mod.notes[n.id];
          if (cur) {
            cur.text = n.text;
            cur.kind = n.kind;
            cur.severity = n.severity;
            cur.seen = (cur.seen || 1) + 1;
            cur.last = at;
          } else {
            mod.notes[n.id] = { ...n, status: 'pending', seen: 1, first: at, last: at };
            added++;
          }
        }
      }
      let dropped = 0;
      for (const mod of Object.values(data.mods)) {
        const now = mod.file && scanned.get(mod.file);
        if (!now) continue;
        for (const [id, n] of Object.entries(mod.notes)) {
          if (id.startsWith('code:') && !now.has(id) && n.status === 'pending') {
            delete mod.notes[id];
            dropped++;
          }
        }
      }
      if (found.size || dropped) await this.save();
      return added;
    });
  }

  // item → the servers Havi Hub's list explains for it
  async explainedHosts() {
    const list = await Promise.resolve(this.known()).catch(() => null);
    const idx = list ? indexNotes(list) : null;
    return (item) => (idx ? notesFor(idx, item).flatMap((n) => n.hosts || []) : []);
  }

  // the mods with notes (dismissed ones only when asked for, and not the
  // connections Havi Hub's list explains, found before it did); with a
  // profile, only the mods it has now (by mod id, file or project)
  async list({ all = false, profileId = null } = {}) {
    const data = await this.load();
    let has = null;
    if (profileId) {
      const { items } = await this.content.list(profileId, 'mods').catch(() => ({ items: [] }));
      const keys = new Set();
      for (const it of items) {
        if (it.isDir) continue;
        if (it.modId) keys.add(`id:${it.modId.toLowerCase()}`);
        keys.add(`file:${it.baseName.toLowerCase()}`);
        const m = matchOf(it);
        for (const k of ['modrinth', 'curseforge']) for (const v of m[k] || []) keys.add(`${k}:${String(v).toLowerCase()}`);
      }
      has = (m) => keys.has(m.key) || (m.file && keys.has(`file:${m.file.toLowerCase()}`)) || ['modrinth', 'curseforge'].some((k) => (m.match[k] || []).some((v) => keys.has(`${k}:${String(v).toLowerCase()}`)));
    }
    const explained = await this.explainedHosts();
    const first = (m, k) => (m.match[k] || [])[0];
    const asItem = (m) => ({ modId: first(m, 'modId'), source: m.match.modrinth ? 'modrinth' : 'curseforge', id: first(m, 'modrinth') || first(m, 'curseforge'), slug: (m.match.modrinth || m.match.curseforge || [])[1] });
    const covered = (m, n) => explainedNet(n.id, explained(asItem(m)));
    return Object.values(data.mods)
      .filter((m) => !has || has(m))
      .map((m) => ({ ...m, notes: Object.values(m.notes).filter((n) => (all || n.status !== 'dismissed') && !covered(m, n)) }))
      .filter((m) => m.notes.length)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // a note (or every note of a mod, with no id) dismissed, or back to review;
  // dismissing a whole mod leaves the notes the person wrote
  setStatus(key, id, status) {
    return this.serial(async () => {
      const data = await this.load();
      const mod = data.mods[key];
      if (!mod || !['pending', 'dismissed', 'copied'].includes(status)) return false;
      for (const n of Object.values(mod.notes)) if (id ? n.id === id : !(n.own && status === 'dismissed')) n.status = status;
      await this.save();
      return true;
    });
  }

  // A note the person wrote (to propose for Havi Hub's list) about a mod or
  // a modpack (item: { name, source, id, slug, modId, pack }; note: { kind,
  // severity, text: { es, en }, evidence }), kept here with the ones found
  // in games: shown on its cards, to copy, propose or export later. With
  // the mod's other notes when it already has some (by project or mod id).
  // Gives { key, id }
  add(item, note) {
    return this.serial(async () => {
      const data = await this.load();
      const clean = cleanNote(note);
      if (!clean) return null;
      const source = item && (item.source === 'modrinth' || item.source === 'curseforge') ? item.source : null;
      const match = {};
      const keys = source ? [item.id, item.slug].map((x) => cleanText(x, 128)).filter(Boolean) : [];
      if (keys.length) match[source] = [...new Set(keys)];
      const modId = cleanText(item && item.modId, 128);
      if (modId) match.modId = [modId];
      if (!Object.keys(match).length) return null;
      const lower = (v) => String(v).toLowerCase();
      const same = (m) => Object.entries(match).some(([k, vs]) => (m.match[k] || []).some((v) => vs.some((x) => lower(x) === lower(v))));
      let mod = Object.values(data.mods).find(same);
      if (!mod) {
        if (Object.keys(data.mods).length >= MAX_MODS) return null;
        const key = source && keys.length ? `${source}:${lower(keys[0])}` : `id:${lower(modId)}`;
        mod = data.mods[key] = { key, name: cleanText(item.name, 64) || keys[0] || modId, match: {}, notes: {} };
      }
      for (const k of Object.keys(match)) mod.match[k] = [...new Set([...(mod.match[k] || []), ...match[k]])].slice(0, 10);
      if (item.pack) mod.pack = true;
      const at = this.now();
      let id = `own:${at.toString(36)}`;
      for (let i = 2; mod.notes[id]; i++) id = `own:${at.toString(36)}-${i}`;
      if (Object.keys(mod.notes).length >= 50) return null;
      mod.notes[id] = { id, ...clean, own: true, status: 'pending', first: at, last: at };
      await this.save();
      return { key: mod.key, id };
    });
  }

  // takes away a note the person wrote (the ones found in games are dismissed)
  remove(key, id) {
    return this.serial(async () => {
      const data = await this.load();
      const mod = data.mods[key];
      if (!mod || !mod.notes[id] || !mod.notes[id].own) return false;
      delete mod.notes[id];
      if (!Object.keys(mod.notes).length) delete data.mods[key];
      await this.save();
      return true;
    });
  }

  // empties what the games found; the notes the person wrote stay
  clear() {
    return this.serial(async () => {
      const data = await this.load();
      for (const [key, mod] of Object.entries(data.mods)) {
        for (const [id, n] of Object.entries(mod.notes)) if (!n.own) delete mod.notes[id];
        if (!Object.keys(mod.notes).length) delete data.mods[key];
      }
      await this.save();
    });
  }

  // every note not dismissed, as Havi Hub's list (shared/mod-notes.json):
  // to keep, pass on or send in one file
  async exportList() {
    const data = await this.load();
    const mods = [];
    for (const m of Object.values(data.mods)) {
      const e = await this.entry(m.key);
      if (e && e.notes.length) mods.push(e);
    }
    return { version: 1, about: 'Havi Hub: avisos sobre mods y modpacks anotados en este equipo (en revisión, sin enviar).', mods };
  }

  // a mod's entry for Havi Hub's list (shared/mod-notes.json): the notes
  // found in games still need their source (what is measured here doesn't
  // link anywhere: an empty one); the ones the person wrote keep theirs,
  // or none (a modpack's may go without)
  async entry(key, ids) {
    const data = await this.load();
    const mod = data.mods[key];
    if (!mod) return null;
    const notes = Object.values(mod.notes).filter((n) => n.status !== 'dismissed' && (!ids || ids.includes(n.id)));
    return {
      name: mod.name,
      match: mod.match,
      notes: notes.map((n) => ({ kind: n.kind, severity: n.severity, text: n.text, ...(n.with ? { with: n.with } : {}), ...(n.own ? (n.evidence ? { evidence: n.evidence } : {}) : { evidence: '' }) })),
    };
  }
}

module.exports = { ModReview, notesFromActivity, notesFromSigns, matchOf, tidyPath, isLocal };
