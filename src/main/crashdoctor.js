// The crash doctor: why a game closed, in plain words, from the file that
// tells why (a crash report, the end of latest.log, or Java's hs_err_pid),
// with what can be done about it in one click.
//
// diagnose(text, { mods, memoryMb, totalMemoryMb, loader }) → null when nothing
// is recognized, or { kind, title, detail, mods: [names], actions: [...] }.
// mods: [{ name, modId, provides, fileName, enabled, mtime, packages }]
// (packages: the Java packages of its code, jarinfo.js: the way to tell whose a
// line of the error is). The text is taken apart first (crashparse.js): each
// thing is looked for where it means something. Better no answer than a wrong
// one: a mod that only passes by is not blamed.
// Titles and details are Spanish source strings with {placeholders} (and
// `vars`), translated by the page like any other text. Actions:
//   { kind: 'disable', fileName, name }   turn a mod off
//   { kind: 'install', query }            look for a mod to add
//   { kind: 'versions', fileName, name }  pick another version of a mod
//   { kind: 'memory', mb }                set the profile's memory
//   { kind: 'trashConfig', rel }          move a broken settings file to the trash
//   { kind: 'java' }                      the profile's Java (Rendimiento)
// The page adds "Ver el informe" and "Buscar el mod culpable" to every one.
const fsp = require('node:fs/promises');
const path = require('node:path');
// (tr(…).text: the plain template, listed for translation by scripts/i18n/gen.mjs)
const { tr } = require('../shared/usertext');
const { refusedMods } = require('../shared/logdiag');
const { outOfMemoryIn } = require('./gamestate');
const { parseCrash } = require('./crashparse');

// well-known mod ids → the names people know them by
const KNOWN = {
  'fabric-api': 'Fabric API',
  fabric: 'Fabric API',
  'fabric-language-kotlin': 'Fabric Language Kotlin',
  'cloth-config': 'Cloth Config API',
  'cloth-config2': 'Cloth Config API',
  architectury: 'Architectury API',
  geckolib: 'GeckoLib',
  'geckolib3': 'GeckoLib',
  modmenu: 'Mod Menu',
  sodium: 'Sodium',
  iris: 'Iris Shaders',
  forge: 'Forge',
  neoforge: 'NeoForge',
  minecraft: 'Minecraft',
  java: 'Java',
  quilted_fabric_api: 'Quilted Fabric API',
  'yet_another_config_lib_v3': 'YetAnotherConfigLib',
  yacl: 'YetAnotherConfigLib',
  balm: 'Balm',
  curios: 'Curios API',
  kotlinforforge: 'Kotlin for Forge',
  owo: 'oωo',
  puzzleslib: 'Puzzles Lib',
  'collective': 'Collective',
};
// ids too common to point at a mod from a stack trace
const NOT_A_SUSPECT = new Set(['minecraft', 'java', 'fabric', 'fabricloader', 'forge', 'neoforge', 'fml', 'mixin', 'mixins', 'common', 'core', 'api', 'client', 'server', 'util', 'lib', 'main', 'world', 'render', 'mod', 'mods']);

const MAX_READ = 512 * 1024;

// what to read of a crash file: all of a small one, the end of a big log
async function readCrash(gameDir, rel) {
  const file = path.resolve(gameDir, rel);
  if (path.relative(gameDir, file).startsWith('..') || path.isAbsolute(path.relative(gameDir, file))) return '';
  const st = await fsp.stat(file).catch(() => null);
  if (!st || !st.isFile()) return '';
  const fh = await fsp.open(file, 'r');
  try {
    const len = Math.min(st.size, MAX_READ);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, st.size - len);
    return buf.toString('utf8');
  } finally {
    await fh.close();
  }
}

// The log is the game's, and any mod can write in it: of what it says, only
// ids and versions are shown, never a sentence of its own ("…, get it at…")
const prettyId = (id) => KNOWN[String(id).toLowerCase()] || String(id).replace(/[^\w.-]/g, '').slice(0, 64);
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// a name the log gives: only when it is the id written with spaces and capitals
const logName = (id, name) => (name && squash(name) && squash(name) === squash(id) ? String(name).slice(0, 80) : prettyId(id));
const VERSION_WORDS = new Set(['any', 'version', 'versions', 'or', 'and', 'later', 'newer', 'earlier', 'older', 'above', 'below', 'between', 'compatible', 'with', 'than', 'inclusive', 'exclusive', '(inclusive)', '(exclusive)']);
const versionText = (s) =>
  String(s || '')
    .split(/\s+/)
    .filter((w) => VERSION_WORDS.has(w.toLowerCase().replace(/,$/, '')) || /^[[(<>=~^*]*[\d.*][\w.+\-*,[\]()<>=]{0,40}$/.test(w))
    .join(' ')
    .slice(0, 80) || '?';

function finder(mods = []) {
  const byId = new Map();
  for (const m of mods) {
    if (m.modId) byId.set(String(m.modId).toLowerCase(), m);
    for (const p of m.provides || []) if (!byId.has(String(p).toLowerCase())) byId.set(String(p).toLowerCase(), m);
  }
  const of = (id) => byId.get(String(id || '').toLowerCase()) || null;
  const nameOf = (id, name) => (of(id) ? of(id).name : logName(id, name));
  return { of, nameOf };
}

const disable = (m) => (m && m.fileName && m.enabled !== false ? [{ kind: 'disable', fileName: m.fileName, name: m.name }] : []);
const versions = (m) => (m && m.fileName ? [{ kind: 'versions', fileName: m.fileName, name: m.name }] : []);
const gb = (mb) => Math.round((mb / 1024) * 10) / 10;

function diagnose(text, { mods = [], memoryMb = 0, totalMemoryMb = 0, javaMajor = 0, loader = '' } = {}) {
  if (!text || typeof text !== 'string') return null;
  const { of, nameOf } = finder(mods);

  // ---- the loader refused the mods (Fabric / Quilt) ----
  // "Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires any version of fabric-api, which is missing!"
  // "Mod 'X' (x) 1.0 requires version 0.90.0 or later of mod 'Fabric API' (fabric-api), which is missing!"
  // (read by refusedMods, in time that grows with the text and no more: a mod
  // can write anything in its log)
  const refused = refusedMods(text);
  const missingFab = refused.filter((m) => m.kind === 'missing');
  if (missingFab.length) {
    const deps = [...new Map(missingFab.map((m) => [m.depId.toLowerCase(), { id: m.depId, name: nameOf(m.depId, m.depName) }])).values()].filter((d) => !['minecraft', 'java', 'fabricloader'].includes(d.id.toLowerCase()));
    if (deps.length) {
      const needer = nameOf(missingFab[0].id, missingFab[0].name);
      const dep = deps[0];
      return {
        kind: 'missing',
        title: deps.length === 1 ? tr('A {mod} le falta {dep}').text : tr('A tus mods les faltan {n} mods').text,
        detail: deps.length === 1 ? tr('{mod} necesita {dep}, y no está en el perfil.').text : tr('Faltan: {list}.').text,
        vars: { mod: needer, dep: dep.name, n: deps.length, list: deps.map((d) => d.name).join(', ') },
        mods: [needer],
        actions: deps.slice(0, 3).map((d) => ({ kind: 'install', query: d.name, name: d.name })),
      };
    }
  }
  // "Mod 'X' (x) 1.0 requires version 1.20.1 of 'Minecraft' (minecraft), but only the wrong version is present: 1.21!"
  // (a mod for a newer Java first: with it wrong, nothing else can be told)
  const java = refused.find((m) => m.kind !== 'clash' && m.depId.toLowerCase() === 'java');
  if (java) {
    const need = (/\d+/.exec(java.want) || [''])[0];
    const have = (/\d+/.exec(java.have) || [String(javaMajor || '')])[0];
    if (need) return { kind: 'java', title: tr('Este perfil necesita Java {need}').text, detail: tr('Algo del perfil pide Java {need} y se abrió con Java {have}.').text, vars: { need, have: have || '?' }, mods: [nameOf(java.id, java.name)], actions: [{ kind: 'java' }] };
  }
  const wrongFab = refused.find((m) => m.kind === 'wrong');
  if (wrongFab) {
    const m = of(wrongFab.id);
    const name = nameOf(wrongFab.id, wrongFab.name);
    if (wrongFab.depId.toLowerCase() === 'minecraft') {
      return {
        kind: 'wrongGame',
        title: tr('{mod} es para otra versión de Minecraft').text,
        detail: tr('{mod} pide Minecraft {want} y este perfil usa {have}.').text,
        vars: { mod: name, want: versionText(wrongFab.want), have: versionText(wrongFab.have) },
        mods: [name],
        actions: [...versions(m), ...disable(m)],
      };
    }
    const dep = of(wrongFab.depId);
    const depName = nameOf(wrongFab.depId, wrongFab.depName || undefined);
    return {
      kind: 'wrongDep',
      title: tr('{mod} necesita otra versión de {dep}').text,
      detail: tr('Pide {want} y tienes {have}.').text,
      vars: { mod: name, dep: depName, want: versionText(wrongFab.want), have: versionText(wrongFab.have) },
      mods: [name, depName],
      actions: [...versions(dep), ...disable(m)],
    };
  }
  // "Mod 'A' (a) 1.0 is incompatible with any version of mod 'B' (b), but a matching version is present: 2.0!"
  const clash = refused.find((m) => m.kind === 'clash');
  if (clash) {
    const a = of(clash.id);
    const b = of(clash.depId);
    const an = nameOf(clash.id, clash.name);
    const bn = nameOf(clash.depId, clash.depName || undefined);
    return { kind: 'clash', title: tr('{a} y {b} no funcionan juntos').text, detail: tr('Desactiva uno de los dos.').text, vars: { a: an, b: bn }, mods: [an, bn], actions: [...disable(a), ...disable(b)] };
  }

  // ---- the loader refused the mods (Forge / NeoForge) ----
  // "Mod ID: 'architectury', Requested by: 'rei', Expected range: '[9.1.12,)', Actual version: '[MISSING]'"
  const forgeDeps = [...text.matchAll(/Mod ID: '([\w.-]+)', Requested by: '([\w.-]+)', Expected range: '([^']*)', Actual version: '([^']*)'/g)].filter((m) => !['minecraft', 'forge', 'neoforge'].includes(m[1].toLowerCase()) || m[4] !== '[MISSING]');
  if (forgeDeps.length) {
    const missing = forgeDeps.filter((m) => /MISSING/i.test(m[4]));
    const first = missing[0] || forgeDeps[0];
    const needer = nameOf(first[2]);
    if (missing.length) {
      const deps = [...new Set(missing.map((m) => prettyId(m[1])))];
      return {
        kind: 'missing',
        title: deps.length === 1 ? tr('A {mod} le falta {dep}').text : tr('A tus mods les faltan {n} mods').text,
        detail: deps.length === 1 ? tr('{mod} necesita {dep}, y no está en el perfil.').text : tr('Faltan: {list}.').text,
        vars: { mod: needer, dep: deps[0], n: deps.length, list: deps.join(', ') },
        mods: [needer],
        actions: deps.slice(0, 3).map((d) => ({ kind: 'install', query: d, name: d })),
      };
    }
    const depMod = of(first[1]);
    if (first[1].toLowerCase() === 'minecraft') {
      const m = of(first[2]);
      return { kind: 'wrongGame', title: tr('{mod} es para otra versión de Minecraft').text, detail: tr('{mod} pide Minecraft {want} y este perfil usa {have}.').text, vars: { mod: needer, want: versionText(first[3]), have: versionText(first[4]) }, mods: [needer], actions: [...versions(m), ...disable(m)] };
    }
    return { kind: 'wrongDep', title: tr('{mod} necesita otra versión de {dep}').text, detail: tr('Pide {want} y tienes {have}.').text, vars: { mod: needer, dep: nameOf(first[1]), want: versionText(first[3]), have: versionText(first[4]) }, mods: [needer, nameOf(first[1])], actions: [...versions(depMod), ...disable(of(first[2]))] };
  }

  // ---- the same mod twice ----
  const dupForge = text.match(/Mod ID: '([\w.-]+)' from mod files: ([^\n]+)/);
  const dupFabric = duplicateIn(text);
  if (dupForge || dupFabric) {
    const id = dupForge ? dupForge[1] : dupFabric.id;
    const copies = mods.filter((m) => String(m.modId || '').toLowerCase() === id.toLowerCase() && m.enabled !== false).sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
    const name = nameOf(id, dupFabric ? dupFabric.name : undefined);
    return {
      kind: 'duplicate',
      title: tr('{mod} está dos veces').text,
      detail: tr('Hay dos archivos del mismo mod. Deja solo uno.').text,
      vars: { mod: name },
      mods: [name],
      actions: copies.length > 1 ? copies.slice(0, -1).map((m) => ({ kind: 'disable', fileName: m.fileName, name: m.fileName })) : [],
    };
  }

  // from here on, only what is about the crash itself
  const crash = { ...parseCrash(text), loader };
  const lowerMb = memoryMb > 2048 ? Math.max(2048, Math.floor((memoryMb * 0.7) / 512) * 512) : 0;
  const starved = () => ({
    kind: 'lowMemory',
    title: tr('A tu PC no le quedaba memoria libre').text,
    detail: lowerMb ? tr('El perfil reserva {have} GB y al resto del sistema no le alcanzó. Cierra otros programas, o bájalo a {gb} GB.').text : tr('Cierra otros programas (el navegador suele ser el que más usa) y vuelve a jugar.').text,
    vars: { have: gb(memoryMb || 0), gb: gb(lowerMb) },
    mods: [],
    actions: lowerMb ? [{ kind: 'memory', mb: lowerMb }] : [],
  });

  // ---- Java itself fell ----
  if (crash.kind === 'jvm') return jvmCrash(crash, { mods, starved });
  // F3 + C, held: the game's own way to try a crash
  if (/Manually triggered debug crash/.test(`${crash.description} ${crash.chain.map((e) => e.msg).join(' ')}`)) {
    return { kind: 'manual', title: tr('Lo cerraste tú con F3 + C').text, detail: tr('Mantener F3 + C cierra el juego a propósito, para probar. No hay nada que arreglar.').text, vars: {}, mods: [], actions: [] };
  }

  // ---- Java ----
  // "class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0"
  const cls = crash.scope.match(/class file version (\d+)\.\d+\),? this version of the Java Runtime only recognizes class file versions up to (\d+)/);
  if (cls) {
    const need = Number(cls[1]) - 44;
    const have = Number(cls[2]) - 44;
    return { kind: 'java', title: tr('Este perfil necesita Java {need}').text, detail: tr('Algo del perfil pide Java {need} y se abrió con Java {have}.').text, vars: { need, have }, mods: [], actions: [{ kind: 'java' }] };
  }
  if (/Could not reserve enough space for (?:\d+KB )?object heap|Invalid maximum heap size|Initial heap size set to a larger value than the maximum/.test(crash.scope)) {
    const mb = totalMemoryMb ? Math.max(1024, Math.min(memoryMb ? memoryMb / 2 : 4096, Math.floor((totalMemoryMb * 0.5) / 512) * 512)) : 2048;
    return { kind: 'tooMuchMemory', title: tr('Le diste más memoria de la que tu equipo puede dar').text, detail: tr('El perfil pide {have} GB. Con {gb} GB debería abrir.').text, vars: { have: gb(memoryMb || 0), gb: gb(mb) }, mods: [], actions: [{ kind: 'memory', mb }] };
  }
  // (which memory ran out decides what helps: with more for the game, the
  // system has less for its threads)
  const oom = crash.chain.find((e) => e.cls === 'java.lang.OutOfMemoryError');
  const oomMsg = oom ? oom.msg : (/java\.lang\.OutOfMemoryError(?:: ([^\r\n]{0,200}))?/.exec(crash.scope) || [])[1];
  if (/unable to create (?:new )?native thread|Out of swap space/i.test(oomMsg || '')) return starved();
  if (/Metaspace|Compressed class space/i.test(oomMsg || '')) {
    return { kind: 'metaspace', title: tr('A Java se le acabó el espacio para el código de los mods').text, detail: tr('Los argumentos de Java le ponen un límite (MaxMetaspaceSize). Quítalo en Opciones del perfil → Java y memoria.').text, vars: {}, mods: [], actions: [] };
  }
  if (oom || oomMsg !== undefined || /java\.lang\.OutOfMemoryError/.test(crash.scope) || outOfMemoryIn(text)) {
    const room = totalMemoryMb ? Math.floor((totalMemoryMb * 0.6) / 512) * 512 : 8192;
    const mb = Math.min(room, Math.max(4096, Math.ceil(((memoryMb || 2048) * 1.5) / 512) * 512));
    if (mb > (memoryMb || 0)) return { kind: 'memory', title: tr('Al juego le faltó memoria').text, detail: tr('El perfil tiene {have} GB y necesitó más.').text, vars: { have: gb(memoryMb || 2048), gb: gb(mb) }, mods: [], actions: [{ kind: 'memory', mb }] };
    return { kind: 'memory', title: tr('Al juego le faltó memoria').text, detail: tr('Tu equipo no tiene más memoria libre para darle. Cierra otros programas o quita mods pesados.').text, vars: { have: gb(memoryMb || 0) }, mods: [], actions: [] };
  }

  // ---- the computer ----
  if (/No space left on device|There is not enough space on the disk|Espacio en disco insuficiente|No queda espacio en el dispositivo/i.test(crash.scope)) {
    return { kind: 'disk', title: tr('No queda espacio en el disco').text, detail: tr('El juego no pudo guardar sus archivos. Libera espacio y vuelve a jugar.').text, vars: {}, mods: [], actions: [] };
  }
  if (crash.chain.some((e) => /DirectoryLock\$LockException$|SessionLockException$/.test(e.cls)) || /session\.lock: already locked/.test(crash.scope)) {
    return { kind: 'worldOpen', title: tr('Ese mundo ya está abierto').text, detail: tr('Otro juego lo tiene en uso, o uno que se quedó pegado. Ciérralo y vuelve a entrar.').text, vars: {}, mods: [], actions: [] };
  }

  // ---- the video card ----
  // (the version of OpenGL first: with the basic driver the other one is said)
  if (/GLFW error 65543|requested OpenGL (?:version|profile) .{0,60}(?:unavailable|not available)|OpenGL \d\.\d(?: Core)? is not supported/i.test(crash.scope)) {
    return { kind: 'oldGpu', title: tr('Tu tarjeta de video no llega a lo que pide esta versión').text, detail: tr('Actualiza su driver desde la página de NVIDIA, AMD o Intel. Si sigue igual, prueba con una versión de Minecraft más antigua.').text, vars: {}, mods: [], actions: [] };
  }
  if (/Pixel format not accelerated|GLFW error 65542|The driver does not appear to support OpenGL/.test(crash.scope)) {
    return { kind: 'noDriver', title: tr('Falta el driver de tu tarjeta de video').text, detail: tr('Tu PC usa un driver básico que no sirve para Minecraft. Instala el de NVIDIA, AMD o Intel desde su página.').text, vars: {}, mods: [], actions: [] };
  }
  if (crash.chain.some((e) => /\.OpenGLException$/.test(e.cls) && /\b1285\b|Out of memory/i.test(e.msg)) || /GL_OUT_OF_MEMORY|Out of video memory/i.test(crash.chain.map((e) => e.msg).join('\n'))) {
    return { kind: 'videoMemory', title: tr('A tu tarjeta de video le faltó memoria').text, detail: tr('Baja la distancia de renderizado, y quita los shaders o los resource packs pesados.').text, vars: {}, mods: [], actions: [] };
  }

  const who = whose(mods, crash);

  // ---- a mod's change to the game (Mixin) did not fit ----
  const mixin = mixinOf(crash, mods);
  if (mixin) {
    const m = of(mixin.id);
    const name = nameOf(mixin.id);
    const into = mixin.target ? who.owner(mixin.target) : null;
    if (into && into !== m) return { kind: 'mixin', title: tr('{mod} no calza con tu versión de {dep}').text, detail: tr('{mod} cambia código de {dep}, y no lo encontró como lo esperaba. Prueba otra versión de uno de los dos.').text, vars: { mod: name, dep: into.name }, mods: [name, into.name], actions: [...versions(m), ...versions(into), ...disable(m)] };
    return { kind: 'mixin', title: tr('{mod} chocó con otro mod o con esta versión').text, detail: tr('Prueba otra versión de {mod}, o desactívalo.').text, vars: { mod: name }, mods: [name], actions: [...versions(m), ...disable(m)] };
  }

  // ---- code that isn't there: another version of something, or a missing mod ----
  const gone = missingCode(crash, who);
  if (gone) return gone;

  // ---- a settings file that can't be read ----
  const cfg = brokenConfig(crash.scope);
  if (cfg) {
    const rel = cfg.replace(/\\/g, '/');
    return { kind: 'config', title: tr('Un archivo de ajustes está dañado').text, detail: tr('{file} no se pudo leer. Si lo quitas, el mod crea uno nuevo.').text, vars: { file: rel }, mods: [], actions: [{ kind: 'trashConfig', rel }] };
  }

  // ---- something of the world ----
  const blamed = who.blamed();
  if (IN_WORLD.test(crash.description || crash.scope)) {
    // (its id says whose it is: "create:belt")
    const thing = crash.thing && crash.thing.id && !/^minecraft:/.test(crash.thing.id) ? crash.thing : null;
    const m = (thing && of(thing.id.split(':')[0])) || (blamed.length === 1 ? blamed[0] : null);
    const at = (crash.thing && crash.thing.at) || '';
    const vars = { mod: m ? m.name : '', at };
    const detail = m
      ? at
        ? tr('Lo causa una criatura o un bloque de {mod}, en las coordenadas {at}.').text
        : tr('Lo causa una criatura o un bloque del mundo, y tiene que ver con {mod}.').text
      : at
        ? tr('Lo causa una criatura o un bloque del mundo, en las coordenadas {at}. Si empezó al agregar un mod, desactívalo.').text
        : tr('Lo causa una criatura o un bloque del mundo. Si empezó al agregar un mod, desactívalo.').text;
    return { kind: 'world', title: tr('Algo del mundo hace que se cierre').text, detail, vars, mods: m ? [m.name] : [], actions: m ? [...versions(m), ...disable(m)] : [] };
  }

  // ---- a mod that shows up in the error ----
  return suspects(blamed);
}

const IN_WORLD = /Ticking (?:entity|block entity|player)|Exception ticking world|Feature placement|Exception generating new chunk|Rendering (?:block entity|entity in world)/i;

// one mod, or a few that show up as much: said as what it is, a guess
function suspects(list) {
  if (!list.length) return null;
  const [s, ...more] = list;
  if (!more.length) return { kind: 'suspect', title: tr('Probablemente fue {mod}').text, detail: tr('{mod} aparece en el error. Prueba otra versión o desactívalo.').text, vars: { mod: s.name }, mods: [s.name], actions: [...versions(s), ...disable(s)] };
  const some = list.slice(0, 3);
  return { kind: 'suspects', title: tr('Puede ser uno de estos mods: {list}').text, detail: tr('Aparecen en el error por igual. Desactiva uno y prueba; si sigue, vuelve a activarlo y prueba con otro.').text, vars: { list: some.map((m) => m.name).join(', ') }, mods: some.map((m) => m.name), actions: some.flatMap(disable) };
}

// ------------------------------------------------------------ Java's own crash
const GPU = /^(?:atio6axx|atioglxx|atig6pxx|amdxx64|amdvlk64|nvoglv(?:32|64)|nvwgf2umx|ig[0-9a-z]{0,12}icd(?:32|64)|igxelp\w*|libnvidia-[\w-]+|libGLX_\w+|radeonsi_dri|iris_dri|i965_dri|crocus_dri|nouveau_dri|libgallium[\w.-]*|libvulkan_\w+)(?:\.dll|\.so[\d.]*)?$/i;
// programs that put themselves inside the game: their file → the name people know
const INSIDE = [
  [/^RTSSHooks/i, 'RivaTuner / MSI Afterburner'],
  [/^(?:Nahimic|NahimicOSD|A-Volute|SS2OSD|SS3Dev)/i, 'Nahimic / Sonic Studio'],
  [/^DiscordHook/i, 'Discord'],
  [/^(?:gameoverlayrenderer|GameOverlayRenderer)/i, 'Steam'],
  [/^(?:OWClient|OWExplorer|owutils)/i, 'Overwolf'],
  [/^(?:fraps|bdcam|bdcap|graphics-hook|medal-hook|obs-vulkan)/i, tr('un programa que graba la pantalla').text],
  [/^(?:EOSOVH|GalaxyOverlay)/i, 'Epic Games / GOG'],
  [/^(?:SynthesiaHook|LogiLDA|lgdisplay)/i, tr('un programa de tu teclado o mouse').text],
];

function jvmCrash(crash, { mods, starved }) {
  if (crash.noMemory) return starved();
  const { lib, java } = crash.frame;
  if (GPU.test(lib)) return { kind: 'driver', title: tr('Se cerró por el driver de tu tarjeta de video').text, detail: tr('Actualiza el driver desde la página de NVIDIA, AMD o Intel. Si usas shaders, prueba sin ellos.').text, vars: {}, mods: [], actions: [] };
  // (of the stack, only what was right there when it fell)
  const guest = [lib, ...crash.libs.slice(0, 6)].map((l) => INSIDE.find(([re]) => re.test(l))).find(Boolean);
  if (guest) return { kind: 'overlay', title: tr('Otro programa se metió en el juego y lo cerró').text, detail: tr('Fue {app}. Ciérralo o quítale la superposición en pantalla, y vuelve a jugar.').text, vars: { app: guest[1] }, mods: [], actions: [] };
  // code of a mod that uses the computer directly
  const blamed = whose(mods, { ...crash, chain: [{ cls: '', msg: '', frames: crash.stack }] }).blamed();
  if (blamed.length) return suspects(blamed);
  if (/^(?:openal|soft_oal|libopenal)/i.test(lib)) return { kind: 'sound', title: tr('Se cerró por el sonido').text, detail: tr('Actualiza el driver de audio, o cambia de salida (audífonos, parlantes) antes de abrir el juego.').text, vars: {}, mods: [], actions: [] };
  if (java || /^(?:jvm\.dll|libjvm\.so)$/i.test(lib)) return { kind: 'javaCrash', title: tr('Java se cerró por un error suyo').text, detail: tr('Prueba con otra Java. Si te pasa en varios perfiles, puede ser la memoria RAM del equipo o un overclock.').text, vars: {}, mods: [], actions: [{ kind: 'java' }] };
  return null;
}

// ------------------------------------------------------------ whose code it is
// The libraries other mods go through: they show up in anyone's error
const GO_BETWEEN = /^(?:fabric(?:-api.*|loader|-loader|-language-kotlin)?|quilt.*|qsl|architectury|forge|neoforge|kotlinforforge|cloth-config2?|mixinextras|mixinsquared|puzzleslib|balm(?:-fabric)?|collective|bookshelf|moonlight|creativecore|connector|connectormod|forgified_fabric_api|modernfix|ferritecore|lithium)$/;
const packageOf = (cls) => cls.slice(0, Math.max(0, cls.lastIndexOf('.')));
// "TRANSFORMER/create@0.5.1/com.x.Y.method(File.java:1) ~[…]", "knot//com.x.Y.method(…)"
const classOf = (frame) => {
  const m = /^(?:[\w.@+~-]*\/){0,3}((?:[\w$]+\.)+[\w$]+)\.<?[\w$]+>?(?:\(|$)/.exec(frame);
  return m ? m[1] : '';
};
const moduleOf = (frame) => (/^(?:TRANSFORMER|GAME|PLUGIN|LAYER PLUGIN)\/([\w.-]+)@/.exec(frame) || ['', ''])[1];
// what Mixin calls a mod's piece inside the game's code: handler$zba000$sodium$onRender
const pieceOf = (frame) => (/\.(?:handler|redirect|modify|wrap\w*|localvar|constant|inject|md[0-9a-f]+|args|invoke)\w*\$[a-z0-9]{6}\$([\w-]+)\$/.exec(frame) || ['', ''])[1];

function whose(mods, crash) {
  const { of } = finder(mods);
  const on = mods.filter((m) => m.enabled !== false);
  const byPackage = new Map(); // package → its mod, or null when several have it (a library inside them)
  for (const m of on) for (const p of m.packages || []) if (p && !/^(?:net\.minecraft|com\.mojang|java|javax|org\.lwjgl)(?:\.|$)/.test(p)) byPackage.set(p, byPackage.has(p) && byPackage.get(p) !== m ? null : m);
  const ids = on.map((m) => [String(m.modId || '').toLowerCase(), m]).filter(([id]) => id.length >= 4 && !NOT_A_SUSPECT.has(id));
  const active = (m) => (m && m.enabled !== false ? m : null);

  function owner(cls) {
    const c = String(cls || '').replace(/\//g, '.');
    const p = packageOf(c);
    if (byPackage.has(p)) return byPackage.get(p);
    if (/^(?:net\.minecraft|com\.mojang|java|jdk|sun|org\.(?:lwjgl|spongepowered|apache|slf4j)|net\.(?:fabricmc|minecraftforge|neoforged)|cpw)\./.test(c)) return null;
    // (its jar not looked into: by its id, a part of the package's name)
    const parts = p.toLowerCase().split('.');
    const hit = ids.filter(([id]) => parts.includes(id) || parts.includes(id.replace(/[-_]/g, '')));
    return hit.length === 1 ? hit[0][1] : null;
  }
  const ofFrame = (f) => active(of(pieceOf(f))) || active(of(moduleOf(f))) || owner(classOf(f));

  // The mods the error points at, the likeliest first; several only when they
  // count about the same. The deepest cause counts more, and the lines nearest
  // to where it happened; the go-betweens, only when there is nobody else.
  function blamed() {
    const named = [...`${crash.scope}\n${crash.system || ''}`.matchAll(/Suspected Mods?:\s*([^\r\n]{1,300})/g)].flatMap(([, l]) => [...l.matchAll(/\(([\w.-]+)\)/g)].map((m) => active(of(m[1])))).filter(Boolean);
    const points = new Map();
    const add = (m, n) => points.set(m, (points.get(m) || 0) + n);
    crash.chain.forEach((e, i) => {
      const deep = i === crash.chain.length - 1 ? 2 : 1;
      let place = 0;
      e.frames.slice(0, 60).forEach((f, k) => {
        const m = ofFrame(f);
        if (!m) return;
        // (its first line there says it: thirty more of the same say no more)
        if (points.has(m) && place > 4) return;
        place++;
        add(m, (deep * (pieceOf(f) ? 1.3 : 1)) / (1 + k * 0.35));
      });
    });
    for (const m of new Set(named)) add(m, 1.5);
    let list = [...points].sort((a, b) => b[1] - a[1]);
    const own = list.filter(([m]) => !GO_BETWEEN.test(String(m.modId || '').toLowerCase()));
    if (own.length) list = own;
    // (one that is only far down, among the game's own lines, says nothing)
    if (!list.length || list[0][1] < 0.12) return [];
    return list.filter(([, n]) => n >= list[0][1] * 0.7).slice(0, 3).map(([m]) => m);
  }
  return { owner, ofFrame, blamed };
}

// ------------------------------------------------------------ Mixin
const MIXIN_ERROR = /(?:InjectionError|InvalidInjectionException|MixinApplyError|MixinTransformerError|InvalidMixinException|MixinPreProcessorException|InvalidAccessorException|InvalidInterfaceMixinException)$/;
function mixinOf(crash, mods) {
  const said = crash.chain.filter((e) => MIXIN_ERROR.test(e.cls) || /^Mixin (?:transformation of|apply (?:for|failed))/.test(e.msg));
  if (!said.length) return null;
  const words = said.map((e) => e.msg).join('\n');
  let id = (/\bfrom mod ([\w.-]+)/.exec(words) || /Mixin apply for mod ([\w.-]+) failed/.exec(words) || [])[1];
  if (!id || id === '(unknown)') {
    // "[create.mixins.json:…]", "mixins.create.json:…": the config's name has the mod's
    const file = (/\[?\b([\w.-]+)\.json(?::|\])/.exec(words) || /\b([\w.-]*mixins?[\w.-]*)\.json/.exec(words) || [])[1] || '';
    const parts = file.toLowerCase().split('.').filter((p) => !/^mixins?$|^(?:common|client|fabric|forge|neoforge|compat|refmap)$/.test(p));
    const hit = mods.find((m) => m.modId && [String(m.modId), ...(m.provides || [])].some((x) => parts.includes(String(x).toLowerCase()) || parts.includes(String(x).toLowerCase().replace(/_/g, '-'))));
    id = hit ? hit.modId : parts[0];
  }
  if (!id) return null;
  const target = (/Mixin transformation of ([\w.$/]+) failed/.exec(crash.chain.map((e) => e.msg).join('\n')) || /-> ([\w.$/]+)(?::|$)/m.exec(words) || [])[1] || '';
  return { id, target: target.replace(/\//g, '.') };
}

// ------------------------------------------------------------ missing code
// packages of the libraries mods ask for → their names
const LIBRARIES = [
  ['net.fabricmc.fabric', 'Fabric API'],
  ['dev.architectury', 'Architectury API'],
  ['me.shedaniel.architectury', 'Architectury API'],
  ['software.bernie.geckolib', 'GeckoLib'],
  ['me.shedaniel.clothconfig2', 'Cloth Config API'],
  ['me.shedaniel.autoconfig', 'Cloth Config API'],
  ['com.terraformersmc.modmenu', 'Mod Menu'],
  ['top.theillusivec4.curios', 'Curios API'],
  ['dev.emi.trinkets', 'Trinkets'],
  ['dev.isxander.yacl', 'YetAnotherConfigLib'],
  ['vazkii.patchouli', 'Patchouli'],
  ['fuzs.puzzleslib', 'Puzzles Lib'],
  ['net.blay09.mods.balm', 'Balm'],
  ['io.wispforest.owo', 'oωo'],
  ['dev.latvian.mods.kubejs', 'KubeJS'],
  ['com.simibubi.create', 'Create'],
  ['mezz.jei', 'Just Enough Items (JEI)'],
];
const KOTLIN = { fabric: 'Fabric Language Kotlin', quilt: 'Fabric Language Kotlin', forge: 'Kotlin for Forge', neoforge: 'Kotlin for Forge' };
const NOT_THERE = /^java\.lang\.(NoClassDefFoundError|ClassNotFoundException|NoSuchMethodError|NoSuchFieldError|AbstractMethodError|IncompatibleClassChangeError|IllegalAccessError|BootstrapMethodError)$/;

function missingCode(crash, who) {
  const at = crash.chain.findLastIndex((e) => NOT_THERE.test(e.cls));
  if (at < 0) return null;
  const e = crash.chain[at];
  // (the static start of a class that failed before: its reason was said then)
  if (/^Could not initialize class/.test(e.msg)) return null;
  // what isn't there: "com/x/Y", "'void net.minecraft.class_1.method_2(int)'", "com.x.Y.z()V"
  const names = [...e.msg.matchAll(/\b(?:[a-z_][\w$]*[./]){1,12}[A-Za-z_$][\w$]*/g)].map((m) => m[0].replace(/\//g, '.'));
  const cls = names.map((n) => (/^((?:[\w$]+\.)*[A-Z][\w$]*|(?:[\w$]+\.)+class_\d+)/.exec(n) || [])[1]).find(Boolean) || names[0] || '';
  if (!cls) return null;
  // who wanted it: the first line of the error that is some mod's
  const frames = crash.chain.slice(0, at + 1).reverse().flatMap((x) => x.frames);
  const needer = frames.slice(0, 40).map((f) => who.ofFrame(f)).find(Boolean) || null;
  const from = who.owner(cls);
  if (needer && from && needer !== from) {
    return { kind: 'wrongDep', title: tr('{mod} no calza con tu versión de {dep}').text, detail: tr('{mod} busca algo que {dep} no tiene en la versión instalada. Actualiza los dos, o prueba otra versión de {mod}.').text, vars: { mod: needer.name, dep: from.name }, mods: [needer.name, from.name], actions: [...versions(needer), ...versions(from), ...disable(needer)] };
  }
  if (!needer) return null;
  const { loader } = crash;
  const vars = { mod: needer.name };
  if (/^(?:net\.minecraft|com\.mojang)\./.test(cls)) {
    return { kind: 'wrongGame', title: tr('{mod} no calza con esta versión de Minecraft').text, detail: tr('Busca algo del juego que en esta versión no está. Prueba otra versión de {mod}.').text, vars, mods: [needer.name], actions: [...versions(needer), ...disable(needer)] };
  }
  const other = /^net\.(?:minecraftforge|neoforged)\./.test(cls) ? 'Forge / NeoForge' : /^net\.fabricmc\.(?:api|loader)\./.test(cls) ? 'Fabric' : '';
  if (other && loader && !other.toLowerCase().includes(loader) && !(other === 'Fabric' && loader === 'quilt')) {
    return { kind: 'wrongLoader', title: tr('{mod} es para otro cargador').text, detail: tr('Es para {other} y este perfil no lo usa. Busca su versión para el tuyo.').text, vars: { ...vars, other }, mods: [needer.name], actions: [...versions(needer), ...disable(needer)] };
  }
  const lib = (LIBRARIES.find(([p]) => cls.startsWith(`${p}.`)) || [])[1] || (/^(?:kotlin|kotlinx)\./.test(cls) ? KOTLIN[loader] : '');
  if (lib && !(e.cls.endsWith('NoClassDefFoundError') || e.cls.endsWith('ClassNotFoundException'))) return null;
  if (lib) return { kind: 'missing', title: tr('A {mod} le falta {dep}').text, detail: tr('{mod} necesita {dep}, y no está en el perfil.').text, vars: { ...vars, dep: lib }, mods: [needer.name], actions: [{ kind: 'install', query: lib, name: lib }] };
  // (its own code: a damaged file)
  if (from === needer) return { kind: 'damaged', title: tr('El archivo de {mod} está incompleto').text, detail: tr('Le falta parte de su propio código. Vuelve a instalarlo.').text, vars, mods: [needer.name], actions: [...versions(needer), ...disable(needer)] };
  return null;
}

// "Duplicate mods found … 'Sodium' (sodium)", on that line or the next one
function duplicateIn(text) {
  for (const [, first, second = ''] of text.matchAll(/[Dd]uplicate mods?([^\n]{0,500})(?:\n([^\n]{0,500}))?/g)) {
    for (const l of [second, first]) {
      const at = l.indexOf("'");
      const m = at >= 0 && /^'(.+?)' \(([\w.-]+)\)/.exec(l.slice(at));
      if (m) return { name: m[1], id: m[2] };
    }
  }
  return null;
}

// the settings file a line says that couldn't be read ('config/create-client.toml'), or ''
function brokenConfig(text) {
  for (const [said] of text.matchAll(/(?:Failed (?:loading|to load|to parse|to read) config(?:uration)?(?: file)?|ParsingException|Config file )[^\n]{0,500}/gi)) {
    if (/^config file /i.test(said) && !/invalid|corrupt/i.test(said)) continue;
    const m = /(?:config|defaultconfigs)[\\/][^\s:'"(),]{1,200}\.(?:toml|json5?|cfg|properties|txt|yml|yaml)/i.exec(said);
    if (m) return m[0];
  }
  return '';
}

module.exports = { diagnose, readCrash, KNOWN };
