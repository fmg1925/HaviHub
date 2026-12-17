// The game's console, as complete as the engine's own console window (which
// keeps it only in memory): written for each start from Havi Hub to
// <consoles>/<profile>.log (system.js ownDir: ~/.local/share/havihub/consoles
// on Linux, <userData>/consoles elsewhere), and followed live by the Console tab.
// Not in the game folder: the game can change anything there (links
// included), and this file is written from outside its sandbox. What it
// reads from there (latest.log) goes through util/gamefs.js.
//   - first, what is being started and how: the engine, the profile, its
//     Minecraft and loader, the Java and its memory and arguments, the mods,
//     resource packs and shaders, where it joins;
//   - then, as they come, the engine's warnings and errors while it prepares
//     and starts the game (downloads that fail, a Java that won't run…) and
//     every line the game writes to its log;
//   - and how it ended.
// Nothing secret goes in it: no account tokens, no variables' values.
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { gameDirOf } = require('./instances');
const { IniFile } = require('../util/ini');
const crypto = require('node:crypto');
const gamefs = require('../util/gamefs');
const { statSafe } = require('../util/fsx');

// the name the interface knows the console by (as if it were one of the game's logs)
const FILE = 'havihub-console.log';

// the console's file of a profile, in Havi Hub's own folder
function consoleFile(dir, id) {
  const tag = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 8);
  return path.join(dir, `${String(id).replace(/[^\w.-]/g, '_').slice(0, 80)}-${tag}.log`);
}
const POLL_MS = 700;
const MAX_CHUNK = 2 * 1024 * 1024;

const TEXT = {
  es: {
    engine: 'motor',
    system: 'Sistema',
    free: 'libre',
    profile: 'Perfil',
    folder: 'Carpeta del juego',
    java: 'Java',
    javaAuto: 'la que pide esta versión de Minecraft (elegida por Havi Hub)',
    memory: 'Memoria',
    min: 'mín.',
    max: 'máx.',
    args: 'Argumentos de Java',
    none: 'ninguno',
    server: 'Entrar al servidor',
    world: 'Abrir el mundo',
    offline: 'Sin conexión, como',
    mods: 'Mods',
    resourcepacks: 'Resource packs',
    shaderpacks: 'Shaders',
    disabled: 'desactivados',
    sandbox: 'Juego aislado (sandbox)',
    yes: 'sí',
    no: 'no',
    starting: 'Iniciando el juego…',
    closed: 'El juego se cerró (código {code}).',
    stopped: 'El juego se detuvo desde Havi Hub.',
    crashed: 'El juego se cerró por un error. Detalles en: {file}',
    failed: 'El juego no llegó a iniciar.',
    javaOld: 'La Java elegida ({java}, Java {have}) es demasiado antigua para esta versión: se usa Java {now}, instalada por Havi Hub.',
    forgeDone: 'Forge preparó sus archivos (el primer inicio de esta versión) fuera del aislamiento, sin los mods.',
    forgeFailed: 'Forge no pudo preparar sus archivos fuera del aislamiento; puede que el juego no inicie:',
    whyVmOptionRemoved: 'Java {have} ({java}) no acepta {options} de los argumentos de Java. Havi Hub lo quitó de los argumentos de Java de este perfil (Opciones del perfil → Java y memoria): vuelve a iniciar el juego.',
    whyForgeFiles: 'Forge tenía que preparar sus archivos la primera vez, y dentro del aislamiento no puede (la carpeta de librerías es de solo lectura). Havi Hub ya los preparó: vuelve a iniciar el juego.',
    javaKept: 'Se usa la Java que elegiste ({java}, Java {have}), aunque el motor solo da por buena Java {list} para esta versión: este perfil ya no hace esa comprobación. Si el juego no abre, elige Java {list} en Opciones del perfil.',
    javaRefused:
      'La comprobación de Java del motor no acepta la Java elegida ({java}, Java {have}) para esta versión: se usa Java {now}, instalada por Havi Hub. Para usar la tuya, activa "Ignorar comprobación de compatibilidad de Java" en Opciones del perfil.',
    whyIncompatible:
      'El motor no aceptó Java {have} ({java}): esta versión solo se inicia con Java {list}. Elige otra Java en Opciones del perfil, o activa "Ignorar comprobación de compatibilidad de Java".',
    whyMissing: 'La Java elegida no está: {java}. Elige otra en Opciones del perfil.',
    whyVmOption:
      'Java {have} ({java}) no arranca con la opción {option} de {where}: es de otra versión de Java. Quítala de ahí, o pon en este perfil sus propios argumentos sin ella (Opciones del perfil → Java y memoria → Argumentos de la JVM → Personalizado).',
    whereOwn: 'los argumentos de Java de este perfil',
    whereGlobal: 'los argumentos de Java globales (Ajustes → Java y memoria), que este perfil usa',
    whyUnknown:
      'El motor se detuvo antes de abrir Java y no dijo por qué. El juego no llegó a correr: el latest.log de la pestaña de registros es de una partida anterior. Para ver el motivo, activa "Abrir la consola al iniciar el juego" en Ajustes → Consola del juego e inícialo otra vez.',
  },
  en: {
    engine: 'engine',
    system: 'System',
    free: 'free',
    profile: 'Profile',
    folder: 'Game folder',
    java: 'Java',
    javaAuto: 'the one this Minecraft version needs (chosen by Havi Hub)',
    memory: 'Memory',
    min: 'min.',
    max: 'max.',
    args: 'Java arguments',
    none: 'none',
    server: 'Joining the server',
    world: 'Opening the world',
    offline: 'Offline, as',
    mods: 'Mods',
    resourcepacks: 'Resource packs',
    shaderpacks: 'Shaders',
    disabled: 'disabled',
    sandbox: 'Isolated game (sandbox)',
    yes: 'yes',
    no: 'no',
    starting: 'Starting the game…',
    closed: 'The game closed (code {code}).',
    stopped: 'The game was stopped from Havi Hub.',
    crashed: 'The game closed because of an error. Details in: {file}',
    failed: 'The game did not get to start.',
    javaOld: 'The chosen Java ({java}, Java {have}) is too old for this version: using Java {now}, set up by Havi Hub.',
    forgeDone: 'Forge prepared its files (the first start of this version) outside the sandbox, without the mods.',
    forgeFailed: 'Forge could not prepare its files outside the sandbox; the game may not start:',
    whyVmOptionRemoved: 'Java {have} ({java}) does not accept {options} in the Java arguments. Havi Hub took it out of this profile\'s Java arguments (Profile Options → Java and memory): start the game again.',
    whyForgeFiles: "Forge had to prepare its files on the first start, and inside the sandbox it can't (the libraries folder is read-only). Havi Hub prepared them: start the game again.",
    javaKept: "Using the Java you chose ({java}, Java {have}), though the engine only accepts Java {list} for this version: this profile no longer runs that check. If the game doesn't start, choose Java {list} in the profile options.",
    javaRefused:
      'The launcher\'s Java check does not accept the chosen Java ({java}, Java {have}) for this version: using Java {now}, set up by Havi Hub. To use yours, turn on "Skip Java compatibility check" in Profile Options.',
    whyIncompatible:
      'The launcher refused Java {have} ({java}): this version only starts with Java {list}. Choose another Java in Profile Options, or turn on "Skip Java compatibility check".',
    whyMissing: 'The chosen Java is not there: {java}. Choose another in Profile Options.',
    whyVmOption:
      "Java {have} ({java}) won't start with the option {option} in {where}: it belongs to another Java version. Remove it there, or give this profile its own arguments without it (Profile Options → Java and memory → JVM arguments → Custom).",
    whereOwn: "this profile's Java arguments",
    whereGlobal: 'the global Java arguments (Settings → Java and memory), which this profile uses',
    whyUnknown:
      'The launcher stopped before starting Java and did not say why. The game never ran, so the latest.log in the Logs tab is from an earlier game. To see the reason, turn on "Open the console when the game starts" in Settings → Game console and start it again.',
  },
};

const pad = (n) => String(n).padStart(2, '0');
const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
// a line as the game's own log writes them, so the viewer colours it the same
const line = (msg, level = 'INFO', who = 'Havi Hub') => `[${clock()}] [${who}/${level}]: ${msg}`;
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));

// why a start failed (javacheck.js javaProblem), in words
function whyText(T, why) {
  if (why && why.kind === 'incompatible') return fill(T.whyIncompatible, { have: why.have, java: why.java, list: (why.accepted || []).join(', ') });
  if (why && why.kind === 'missing') return fill(T.whyMissing, { java: why.java });
  if (why && why.kind === 'forgeFiles') return T.whyForgeFiles;
  if (why && why.kind === 'vmOption' && why.removed && why.removed.length) return fill(T.whyVmOptionRemoved, { have: why.have, java: why.java, options: why.removed.join(', ') });
  if (why && why.kind === 'vmOption') return fill(T.whyVmOption, { have: why.have, java: why.java, option: why.option, where: why.own ? T.whereOwn : T.whereGlobal });
  return T.whyUnknown;
}

// a setting of the profile, or the launcher-wide one when it does not override it
function effective(inst, global, key, override) {
  const on = (v) => v === true || v === 'true';
  if (override && on(inst.get(override, false))) return inst.get(key, '');
  return global.get(key, '');
}

// the engine's own log lines worth showing: its warnings and errors
//   "    12.345 Critical: [launcher.task.net.download] … (unknown:0)"
const ENGINE_LINE = /^\s*[\d.]+\s+(Warning|Critical|Fatal):\s?(.*?)(?:\s+\([^()]*:\d+\))?\s*$/;
function engineLine(raw) {
  const m = ENGINE_LINE.exec(raw);
  if (!m) return null;
  return line(m[2], m[1] === 'Warning' ? 'WARN' : 'ERROR', 'Motor');
}

// the first bytes of a file, to know it from another made at the same path
const HEAD = 64;
async function headOf(file, root = null) {
  let fh;
  try {
    if (root) {
      const o = await gamefs.openRead(root, file);
      if (!o) return '';
      fh = o.fh;
    } else fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(HEAD);
    const { bytesRead } = await fh.read(buf, 0, HEAD, 0);
    return buf.subarray(0, bytesRead).toString('latin1');
  } catch {
    return '';
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}
const sameStart = (a, b) => a.slice(0, Math.min(a.length, b.length)) === b.slice(0, Math.min(a.length, b.length));

function systemName() {
  if (process.platform === 'linux') {
    try {
      const rel = require('node:fs').readFileSync('/etc/os-release', 'utf8');
      const m = /^PRETTY_NAME="?([^"\n]*)"?/m.exec(rel);
      if (m) return `${m[1]} (Linux ${os.release()})`;
    } catch {
      /* no os-release */
    }
  }
  if (typeof os.version === 'function') return `${os.version()} (${os.release()})`;
  return `${os.type()} ${os.release()}`;
}

class GameConsole {
  // instances: prism/instances.js; dataDir(): the engine's data folder;
  // about(): { app, engine } versions; language(): 'es' | 'en'; sandboxed(id)
  // dir(): the folder of the consoles' files; onGameLines(id, lines): the
  // game's log lines as they come (gamestate.js)
  constructor({ instances, dataDir, about, language, sandboxed, dir, onGameLines } = {}) {
    this.onGameLines = onGameLines || null;
    this.instances = instances;
    this.dir = dir || (() => path.join(os.tmpdir(), 'havihub-consoles'));
    this.dataDir = dataDir || (() => null);
    this.about = about || (() => ({}));
    this.language = language || (() => 'es');
    this.sandboxed = sandboxed || (async () => false);
    this.sessions = new Map(); // id -> { file, timer, latest, engine, startedAt }
  }

  static fileName() {
    return FILE;
  }

  text() {
    return TEXT[this.language() === 'en' ? 'en' : 'es'];
  }

  async header(id, game, root, { server, world, offline, offlineName, javaReplaced, javaKept, forge } = {}) {
    const T = this.text();
    const inst = await this.instances.get(id);
    const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
    const dataDir = this.dataDir();
    const gcfg = await IniFile.load(dataDir ? path.join(dataDir, 'prismlauncher.cfg') : path.join(root, '__none__'));
    const { app = '', engine = '' } = this.about() || {};
    const out = [];
    out.push(line(`Havi Hub ${app}${engine ? ` · ${T.engine} ${engine}` : ''}`));
    // the machine, as the engine's console starts with it
    const cpus = os.cpus();
    out.push(line(`${T.system}: ${systemName()} · ${os.arch()}`));
    if (cpus.length) out.push(line(`CPU: ${cpus[0].model.trim()} (${cpus.length})`));
    out.push(line(`RAM: ${Math.round(os.totalmem() / 1048576)} MiB (${T.free}: ${Math.round(os.freemem() / 1048576)} MiB)`));
    out.push(line(`${T.profile}: ${inst.name || id} (${id})`));
    out.push(line(`Minecraft ${inst.mcVersion || '?'}${inst.loader ? ` · ${inst.loader.name || inst.loader.uid} ${inst.loader.version || ''}`.trimEnd() : ''}`));
    out.push(line(`${T.folder}: ${game}`));
    const javaPath = effective(icfg, gcfg, 'JavaPath', 'OverrideJavaLocation');
    const autoJava = String(icfg.get('AutomaticJava', gcfg.get('AutomaticJava', ''))) === 'true' || !javaPath;
    out.push(line(`${T.java}: ${autoJava ? T.javaAuto : javaPath}`));
    if (javaReplaced) {
      const r = javaReplaced;
      out.push(line(fill(r.major && r.major < r.now ? T.javaOld : T.javaRefused, { java: r.java, have: r.major || '?', now: r.now }), 'WARN'));
    }
    if (forge) {
      out.push(line(forge.ok ? T.forgeDone : T.forgeFailed, forge.ok ? 'INFO' : 'WARN'));
      if (!forge.ok) for (const l of String(forge.output || '').split('\n').filter(Boolean).slice(-8)) out.push(line(l, 'WARN'));
    }
    if (javaKept) out.push(line(fill(T.javaKept, { java: javaKept.java, have: javaKept.major, list: (javaKept.accepted || []).join(', ') }), 'WARN'));
    const min = effective(icfg, gcfg, 'MinMemAlloc', 'OverrideMemory');
    const max = effective(icfg, gcfg, 'MaxMemAlloc', 'OverrideMemory');
    if (min || max) out.push(line(`${T.memory}: ${min ? `${T.min} ${min} MB` : ''}${min && max ? ' · ' : ''}${max ? `${T.max} ${max} MB` : ''}`));
    const args = String(effective(icfg, gcfg, 'JvmArgs', 'OverrideJavaArgs') || '').trim();
    out.push(line(`${T.args}: ${args || T.none}`));
    out.push(line(`${T.sandbox}: ${(await this.sandboxed(id).catch(() => false)) ? T.yes : T.no}`));
    if (server) out.push(line(`${T.server}: ${server}`));
    else if (world) out.push(line(`${T.world}: ${world}`));
    if (offline) out.push(line(`${T.offline} ${offlineName || 'Player'}`));
    // what the game folder holds, as the engine's console lists it
    for (const [dir, label, ext] of [
      ['mods', T.mods, /\.(jar|zip|litemod)$/i],
      ['resourcepacks', T.resourcepacks, /\.zip$|^[^.]+$/i],
      ['shaderpacks', T.shaderpacks, /\.zip$|^[^.]+$/i],
    ]) {
      const ents = (await gamefs.readdir(game, path.join(game, dir))).filter((e) => !e.name.startsWith('.'));
      const on = ents.filter((e) => ext.test(e.name)).map((e) => e.name);
      const off = ents.filter((e) => /\.disabled$/i.test(e.name)).length;
      if (!on.length && !off) continue;
      out.push(line(`${label} (${on.length}${off ? `, ${off} ${T.disabled}` : ''}):`));
      for (const n of on.sort((a, b) => a.localeCompare(b))) out.push(line(`  ${n}`));
    }
    out.push(line(T.starting));
    return out;
  }

  // A start from Havi Hub: a new console for it
  async start(id, opts = {}) {
    this.end(id, null, { quiet: true });
    const root = await this.instances.locate(id);
    const game = gameDirOf(root);
    const file = consoleFile(this.dir(), id);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    let head;
    try {
      head = await this.header(id, game, root, opts);
    } catch (e) {
      head = [line(String(e.message || e), 'WARN')];
    }
    await fsp.writeFile(file, `${head.join('\n')}\n`);
    // where the game's log and the engine's are now: only what comes after counts
    const latestFile = path.join(game, 'logs', 'latest.log');
    const dataDir = this.dataDir();
    const engineFile = dataDir ? path.join(dataDir, 'logs', 'PrismLauncher-0.log') : null;
    // the game's log is the game's: read without following links (gamefs)
    const mark = async (f, root = null) => {
      const st = !f ? null : root ? await gamefs.stat(root, f) : await statSafe(f);
      return { file: f, root, ino: st ? st.ino : null, offset: st ? st.size : 0, rest: '', head: st ? await headOf(f, root) : '' };
    };
    const s = { id, file, startedAt: Date.now(), latest: await mark(latestFile, game), engine: await mark(engineFile), busy: false };
    s.timer = setInterval(() => this.poll(s).catch(() => {}), POLL_MS);
    this.sessions.set(id, s);
  }

  // the new lines of a file (a file made anew, as each start of the game does, is read from its start)
  async fresh(src) {
    if (!src.file) return [];
    const st = src.root ? await gamefs.stat(src.root, src.file) : await statSafe(src.file);
    if (!st) return [];
    // a file made anew can get the old one's inode back: its first bytes tell
    const head = await headOf(src.file, src.root);
    const renewed = (src.ino !== null && st.ino !== src.ino) || st.size < src.offset || (src.head && !sameStart(head, src.head));
    if (renewed) {
      src.offset = 0;
      src.rest = '';
    }
    src.ino = st.ino;
    if (!src.head || src.head.length < HEAD) src.head = head;
    if (st.size <= src.offset) return [];
    const len = Math.min(st.size - src.offset, MAX_CHUNK);
    let fh;
    if (src.root) {
      const o = await gamefs.openRead(src.root, src.file);
      if (!o) return [];
      fh = o.fh;
    } else fh = await fsp.open(src.file, 'r');
    const buf = Buffer.alloc(len);
    try {
      await fh.read(buf, 0, len, src.offset);
    } finally {
      await fh.close();
    }
    src.offset += len;
    const text = src.rest + buf.toString('utf8');
    const parts = text.split(/\r?\n/);
    src.rest = parts.pop();
    return parts;
  }

  async poll(s) {
    if (s.busy) return;
    s.busy = true;
    try {
      const engine = (await this.fresh(s.engine)).map(engineLine).filter(Boolean);
      const game = await this.fresh(s.latest);
      if (game.length && this.onGameLines) {
        try {
          this.onGameLines(s.id, game);
        } catch {
          /* only a listener */
        }
      }
      const add = [...engine, ...game];
      if (add.length) await fsp.appendFile(s.file, `${add.join('\n')}\n`);
    } finally {
      s.busy = false;
    }
  }

  // How it ended: { kind: 'closed' | 'stopped' | 'crash' | 'failed', code, file }
  async end(id, result, { quiet = false } = {}) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    clearInterval(s.timer);
    if (quiet) return;
    // the last lines written before it ended
    for (let i = 0; i < 20 && s.busy; i++) await new Promise((r) => setTimeout(r, 50));
    await this.poll(s).catch(() => {});
    for (const src of [s.latest]) if (src.rest) await fsp.appendFile(s.file, `${src.rest}\n`).catch(() => {});
    const T = this.text();
    const r = result || {};
    // a start that failed: why, before saying it failed
    if (r.kind === 'failed') await fsp.appendFile(s.file, `${line(r.error ? String(r.error) : whyText(T, r.why), 'ERROR')}\n`).catch(() => {});
    const msg =
      r.kind === 'crash' ? line(T.crashed.replace('{file}', r.file || ''), 'ERROR') : r.kind === 'failed' ? line(T.failed, 'ERROR') : r.kind === 'stopped' ? line(T.stopped) : line(T.closed.replace('{code}', r.code ?? 0));
    await fsp.appendFile(s.file, `${msg}\n`).catch(() => {});
  }

  // the console's file, for a profile (whether there is one or not)
  async fileFor(id) {
    return consoleFile(this.dir(), id);
  }
}

module.exports = { GameConsole, CONSOLE_FILE: FILE, consoleFile, headOf, engineLineForTests: engineLine, whyTextForTests: whyText };
