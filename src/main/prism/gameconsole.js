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
// It has a limit (LIMIT): past it, what is in the middle goes (shorten).
// Nothing secret goes in it: no account tokens, no values of variables or of
// Java options (-Dname=value). (Minecraft 1.12 and before write the account's
// token in their log: it is covered here.)
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { gameDirOf } = require('./instances');
const { IniFile, qtBool } = require('../util/ini');
const crypto = require('node:crypto');
const gamefs = require('../util/gamefs');
const { cleanJvmArgs, coverTokens } = require('../diagnostics');

// the name the interface knows the console by (as if it were one of the game's logs)
const FILE = 'havihub-console.log';

// the console's file of a profile, in Havi Hub's own folder
function consoleFile(dir, id) {
  const tag = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 8);
  return path.join(dir, `${String(id).replace(/[^\w.-]/g, '_').slice(0, 80)}-${tag}.log`);
}
// …and what resume needs, beside it
const noteFile = (file) => file.replace(/\.log$/, '.json');
const POLL_MS = 700;
const MAX_CHUNK = 2 * 1024 * 1024;
// How big a console gets (a mod that writes without rest made one of 300 MB).
// Past max it is left with its start (what was started and how) and its last
// lines: well under max, so that it isn't done again at every look.
const LIMIT = { max: 32 * 1024 * 1024, start: 256 * 1024, last: 16 * 1024 * 1024 };
const SHORTEN_AGAIN_MS = 60 * 1000; // after one that could not be done (a full disk)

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
    shortened: 'Aquí faltan líneas: la consola guarda como mucho {max} MB, así que se quitaron las de en medio.',
    javaOld: 'La Java elegida ({java}, Java {have}) es demasiado antigua para esta versión: se usa Java {now}, instalada por Havi Hub.',
    forgeDone: 'Forge preparó sus archivos (el primer inicio de esta versión) fuera del aislamiento, sin los mods.',
    forgeFailed: 'Forge no pudo preparar sus archivos fuera del aislamiento; puede que el juego no inicie:',
    whyVmOptionRemoved: 'Java {have} ({java}) no acepta {options} de los argumentos de Java. Havi Hub lo quitó de los argumentos de Java de este perfil (Opciones del perfil → Java y memoria): vuelve a iniciar el juego.',
    whyForgeFiles: 'Forge tenía que preparar sus archivos la primera vez, y dentro del aislamiento no puede (la carpeta de librerías es de solo lectura). Havi Hub ya los preparó: vuelve a iniciar el juego.',
    javaKept: 'Se usa la Java que elegiste ({java}, Java {have}), aunque el motor solo da por buena Java {list} para esta versión: este perfil ya no hace esa comprobación. Si el juego no abre, elige Java {list} en Opciones del perfil.',
    javaRefused:
      'La comprobación de Java del motor no acepta la Java elegida ({java}, Java {have}) para esta versión: se usa Java {now}, instalada por Havi Hub. Para usar la tuya, activa "Usar Java aunque no sea compatible" en Opciones del perfil.',
    whyIncompatible:
      'El motor no aceptó Java {have} ({java}): esta versión solo se inicia con Java {list}. Elige otra Java en Opciones del perfil, o activa "Usar Java aunque no sea compatible".',
    whyMissing: 'La Java elegida no está: {java}. Elige otra en Opciones del perfil.',
    whyVmOption:
      'Java {have} ({java}) no arranca con la opción {option} de {where}: es de otra versión de Java. Quítala de ahí, o pon en este perfil sus propios argumentos sin ella (Opciones del perfil → Java y memoria → Argumentos de la JVM → Personalizado).',
    whereOwn: 'los argumentos de Java de este perfil',
    whereGlobal: 'los argumentos de Java globales (Ajustes → Java y memoria), que este perfil usa',
    whyUnknown:
      'El motor se detuvo antes de abrir Java y no dijo por qué. El juego no llegó a correr: el latest.log de la pestaña de registros es de una partida anterior. Para ver el motivo, activa "Abrir la consola al iniciar el juego" en Ajustes → Minecraft → Consola del juego e inícialo otra vez.',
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
    shortened: 'Lines are missing here: the console keeps {max} MB at most, so the ones in the middle were removed.',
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
      'The launcher stopped before starting Java and did not say why. The game never ran, so the latest.log in the Logs tab is from an earlier game. To see the reason, turn on "Open the console when the game starts" in Settings → Minecraft → Game console and start it again.',
  },
  pt: {
    engine: 'motor',
    system: 'Sistema',
    free: 'livre',
    profile: 'Perfil',
    folder: 'Pasta do jogo',
    java: 'Java',
    javaAuto: 'o que esta versão do Minecraft pede (escolhido pelo Havi Hub)',
    memory: 'Memória',
    min: 'mín.',
    max: 'máx.',
    args: 'Argumentos do Java',
    none: 'nenhum',
    server: 'Entrar no servidor',
    world: 'Abrir o mundo',
    offline: 'Sem conexão, como',
    mods: 'Mods',
    resourcepacks: 'Pacotes de recursos',
    shaderpacks: 'Shaders',
    disabled: 'desativados',
    sandbox: 'Jogo isolado (sandbox)',
    yes: 'sim',
    no: 'não',
    starting: 'Iniciando o jogo…',
    closed: 'O jogo fechou (código {code}).',
    stopped: 'O jogo foi parado pelo Havi Hub.',
    crashed: 'O jogo fechou por causa de um erro. Detalhes em: {file}',
    failed: 'O jogo não chegou a iniciar.',
    shortened: 'Faltam linhas aqui: o console guarda no máximo {max} MB, então as do meio foram removidas.',
    javaOld: 'O Java escolhido ({java}, Java {have}) é antigo demais para esta versão: será usado o Java {now}, instalado pelo Havi Hub.',
    forgeDone: 'O Forge preparou os arquivos dele (a primeira vez desta versão) fora do isolamento, sem os mods.',
    forgeFailed: 'O Forge não conseguiu preparar os arquivos dele fora do isolamento; talvez o jogo não inicie:',
    whyVmOptionRemoved: 'O Java {have} ({java}) não aceita {options} nos argumentos do Java. O Havi Hub tirou isso dos argumentos do Java deste perfil (Opções do perfil → Java e memória): inicie o jogo de novo.',
    whyForgeFiles: 'O Forge precisava preparar os arquivos dele na primeira vez, e dentro do isolamento não consegue (a pasta de bibliotecas é só de leitura). O Havi Hub já preparou tudo: inicie o jogo de novo.',
    javaKept: 'Será usado o Java que você escolheu ({java}, Java {have}), mesmo que o motor só aceite Java {list} para esta versão: este perfil não faz mais essa verificação. Se o jogo não abrir, escolha Java {list} em Opções do perfil.',
    javaRefused:
      'A verificação de Java do motor não aceita o Java escolhido ({java}, Java {have}) para esta versão: será usado o Java {now}, instalado pelo Havi Hub. Para usar o seu, ative "Usar o Java mesmo que não seja compatível" em Opções do perfil.',
    whyIncompatible:
      'O motor não aceitou o Java {have} ({java}): esta versão só inicia com Java {list}. Escolha outro Java em Opções do perfil ou ative "Usar o Java mesmo que não seja compatível".',
    whyMissing: 'O Java escolhido não está lá: {java}. Escolha outro em Opções do perfil.',
    whyVmOption:
      'O Java {have} ({java}) não inicia com a opção {option} de {where}: ela é de outra versão do Java. Tire-a de lá ou dê a este perfil argumentos próprios sem ela (Opções do perfil → Java e memória → Argumentos da JVM → Personalizado).',
    whereOwn: 'os argumentos do Java deste perfil',
    whereGlobal: 'os argumentos globais do Java (Configurações → Java e memória), que este perfil usa',
    whyUnknown:
      'O motor parou antes de abrir o Java e não disse por quê. O jogo não chegou a rodar: o latest.log da aba de registros é de uma partida anterior. Para ver o motivo, ative "Abrir o console ao iniciar o jogo" em Configurações → Minecraft → Console do jogo e inicie de novo.',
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
  if (override && qtBool(inst.get(override, ''))) return inst.get(key, '');
  return global.get(key, '');
}

// the engine's own log lines worth showing: its warnings and errors
//   "    12.345 Critical: [launcher.task.net.download] … (unknown:0)"
const ENGINE_LINE = /^\s*[\d.]+\s+(Warning|Critical|Fatal):\s?(.*?)(?:\s+\([^()]*:\d+\))?\s*$/;
function engineLine(raw) {
  const m = ENGINE_LINE.exec(String(raw).slice(0, 2000));
  if (!m) return null;
  return line(m[2], m[1] === 'Warning' ? 'WARN' : 'ERROR', 'Motor');
}

// the first bytes of a file, to know it from another made at the same path
const HEAD = 64;
const MAX_REST = 64 * 1024; // of a line whose end hasn't come yet
async function headIn(fh) {
  const buf = Buffer.alloc(HEAD);
  const { bytesRead } = await fh.read(buf, 0, HEAD, 0);
  return buf.toString('latin1', 0, bytesRead);
}
async function headOf(file, root = null) {
  let fh;
  try {
    if (root) {
      const o = await gamefs.openRead(root, file);
      if (!o) return '';
      fh = o.fh;
    } else fh = await fsp.open(file, 'r');
    return await headIn(fh);
  } catch {
    return '';
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}
const sameStart = (a, b) => a.slice(0, Math.min(a.length, b.length)) === b.slice(0, Math.min(a.length, b.length));

// A console past its limit: its start and its last lines, both whole lines,
// with `note` between them. Made beside it and put in its place, so that who
// reads it never finds it half written.
async function shorten(file, limit, note) {
  const fh = await fsp.open(file, 'r');
  const tmp = `${file}.tmp`;
  try {
    const { size } = await fh.stat();
    if (size <= limit.max) return false;
    const piece = async (at, length) => {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await fh.read(buf, 0, length, at);
      return buf.subarray(0, bytesRead);
    };
    const start = await piece(0, limit.start);
    const last = await piece(size - limit.last, limit.last);
    await fsp.rm(tmp, { force: true });
    await fsp.writeFile(tmp, Buffer.concat([start.subarray(0, start.lastIndexOf(10) + 1), Buffer.from(`${note}\n`), last.subarray(last.indexOf(10) + 1)]), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  } finally {
    await fh.close().catch(() => {});
  }
  // (closed by now: Windows doesn't replace a file that is open)
  try {
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return true;
}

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
  // game's log lines as they come (gamestate.js); where: { get(id), set(id, w) },
  // what those lines said so far, kept for when Havi Hub is opened again
  // with the game still open (resume); limit: how big a file gets (LIMIT)
  constructor({ instances, dataDir, about, language, sandboxed, dir, onGameLines, where, limit } = {}) {
    this.limit = limit || LIMIT;
    this.onGameLines = onGameLines || null;
    this.where = where || null;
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
    return TEXT[this.language()] || TEXT.en;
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
    out.push(line(`${T.args}: ${cleanJvmArgs(args) || T.none}`));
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
    await fsp.rm(noteFile(file), { force: true });
    let head;
    try {
      head = await this.header(id, game, root, opts);
    } catch (e) {
      head = [line(String(e.message || e), 'WARN')];
    }
    await fsp.rm(file, { force: true }); // (a new file: only this person may read it)
    await fsp.writeFile(file, `${head.join('\n')}\n`, { mode: 0o600 });
    // where the game's log and the engine's are now: only what comes after counts
    this.watch({ id, file, latest: await this.mark(path.join(game, 'logs', 'latest.log'), game), engine: await this.mark(this.engineLog()) });
  }

  // A game that was open when Havi Hub was opened: its console goes on from
  // where it was left (the note beside it), or from the start of its log.
  // startedAt: when that game started (a note from before is another game's)
  async resume(id, startedAt = 0) {
    if (this.sessions.has(id)) return;
    const root = await this.instances.locate(id);
    const game = gameDirOf(root);
    const file = consoleFile(this.dir(), id);
    const latest = { file: path.join(game, 'logs', 'latest.log'), root: game, ino: null, offset: 0, rest: '', head: '' };
    const note = await fsp
      .readFile(noteFile(file), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (note && note.at >= startedAt && Number.isSafeInteger(note.offset) && note.offset >= 0 && typeof note.head === 'string') {
      Object.assign(latest, { ino: typeof note.ino === 'number' ? note.ino : null, offset: note.offset, head: note.head, rest: typeof note.rest === 'string' ? note.rest : '' });
      if (this.where && note.where) this.where.set(id, note.where);
    } else {
      await fsp.mkdir(path.dirname(file), { recursive: true });
      const head = await this.header(id, game, root).catch((e) => [line(String(e.message || e), 'WARN')]);
      await fsp.writeFile(file, `${head.join('\n')}\n`);
    }
    this.watch({ id, file, latest, engine: await this.mark(this.engineLog()) });
  }

  watch(s) {
    Object.assign(s, { startedAt: Date.now(), busy: false });
    s.timer = setInterval(() => this.poll(s).catch(() => {}), POLL_MS);
    this.sessions.set(s.id, s);
  }

  engineLog() {
    const dataDir = this.dataDir();
    return dataDir ? path.join(dataDir, 'logs', 'PrismLauncher-0.log') : null;
  }

  // where a log is now (the game's is the game's: read without following links, gamefs)
  async mark(file, root = null) {
    const src = { file, root, ino: null, offset: 0, rest: '', head: '' };
    const o = await this.open(src).catch(() => null);
    if (!o) return src;
    try {
      return { ...src, ino: o.st.ino, offset: o.st.size, head: await headIn(o.fh) };
    } finally {
      await o.fh.close().catch(() => {});
    }
  }

  // The file, open, with its size as it is: asked of the open file and not of
  // its name, which on Windows can give an old size while the game writes
  async open(src) {
    if (!src.file) return null;
    if (src.root) return gamefs.openRead(src.root, src.file);
    const fh = await fsp.open(src.file, 'r').catch(() => null);
    return fh && { fh, st: await fh.stat() };
  }

  // the new lines of a file (a file made anew, as each start of the game does, is read from its start)
  async fresh(src) {
    const o = await this.open(src);
    if (!o) return [];
    const { fh, st } = o;
    try {
      // a file made anew can get the old one's inode back: its first bytes tell
      const head = await headIn(fh);
      const renewed = (src.ino !== null && st.ino !== src.ino) || st.size < src.offset || (src.head && !sameStart(head, src.head));
      if (renewed) {
        src.offset = 0;
        src.rest = '';
        src.long = false;
      }
      src.ino = st.ino;
      if (renewed || src.head.length < HEAD) src.head = head;
      if (st.size <= src.offset) return [];
      const buf = Buffer.alloc(Math.min(st.size - src.offset, MAX_CHUNK));
      const { bytesRead } = await fh.read(buf, 0, buf.length, src.offset);
      src.offset += bytesRead;
      const parts = (src.rest + buf.toString('utf8', 0, bytesRead)).split(/\r?\n/);
      // (a line with no end isn't kept whole: a mod can write one of gigabytes)
      if (src.long && parts.length > 1) {
        parts.shift();
        src.long = false;
      }
      src.rest = parts.pop();
      if (src.long) src.rest = '';
      else if (src.rest.length > MAX_REST) {
        parts.push(src.rest.slice(0, MAX_REST));
        src.rest = '';
        src.long = true;
      }
      return parts;
    } finally {
      await fh.close().catch(() => {});
    }
  }

  async poll(s) {
    if (s.busy) return;
    s.busy = true;
    try {
      // (the engine's log out of reach is no reason to miss the game's)
      const engine = (await this.fresh(s.engine).catch(() => [])).map(engineLine).filter(Boolean);
      const game = await this.fresh(s.latest);
      if (game.length && this.onGameLines) {
        try {
          this.onGameLines(s.id, game);
        } catch {
          /* only a listener */
        }
      }
      const add = [...engine, ...game];
      if (add.length) {
        await fsp.appendFile(s.file, `${coverTokens(add.join('\n'))}\n`);
        await this.keepShort(s);
      }
      if (game.length) await this.leaveNote(s);
    } finally {
      s.busy = false;
    }
  }

  async keepShort(s) {
    if (s.shortenAt && Date.now() < s.shortenAt) return;
    try {
      if ((await fsp.stat(s.file)).size <= this.limit.max) return;
      await shorten(s.file, this.limit, line(fill(this.text().shortened, { max: Math.round(this.limit.max / 1048576) }), 'WARN'));
    } catch (e) {
      s.shortenAt = Date.now() + SHORTEN_AGAIN_MS;
      console.error('console', e.message);
    }
  }

  // up to where its log was read, and where the game is: for resume
  async leaveNote(s) {
    const { ino, offset, head, rest } = s.latest;
    await fsp.writeFile(noteFile(s.file), JSON.stringify({ at: Date.now(), ino, offset, head, rest, where: this.where ? this.where.get(s.id) : null }), { mode: 0o600 });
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
    await fsp.rm(noteFile(s.file), { force: true }).catch(() => {});
    for (const src of [s.latest]) if (src.rest) await fsp.appendFile(s.file, `${coverTokens(src.rest)}\n`).catch(() => {});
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
