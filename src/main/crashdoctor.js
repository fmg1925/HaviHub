// The crash doctor: why a game closed, in plain words, from the file that
// tells why (a crash report, the end of latest.log, or Java's hs_err_pid),
// with what can be done about it in one click.
//
// diagnose(text, { mods, memoryMb, mcVersion }) → null when nothing is
// recognized, or { kind, title, detail, mods: [names], actions: [...] }.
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

const prettyId = (id) => KNOWN[String(id).toLowerCase()] || String(id);

function finder(mods = []) {
  const byId = new Map();
  for (const m of mods) {
    if (m.modId) byId.set(String(m.modId).toLowerCase(), m);
    for (const p of m.provides || []) if (!byId.has(String(p).toLowerCase())) byId.set(String(p).toLowerCase(), m);
  }
  const of = (id) => byId.get(String(id || '').toLowerCase()) || null;
  const nameOf = (id, fallback) => (of(id) ? of(id).name : fallback || prettyId(id));
  return { of, nameOf };
}

const disable = (m) => (m && m.fileName && m.enabled !== false ? [{ kind: 'disable', fileName: m.fileName, name: m.name }] : []);
const versions = (m) => (m && m.fileName ? [{ kind: 'versions', fileName: m.fileName, name: m.name }] : []);
const gb = (mb) => Math.round((mb / 1024) * 10) / 10;

function diagnose(text, { mods = [], memoryMb = 0, totalMemoryMb = 0, javaMajor = 0 } = {}) {
  if (!text || typeof text !== 'string') return null;
  const { of, nameOf } = finder(mods);

  // ---- the loader refused the mods (Fabric / Quilt) ----
  // "Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires any version of fabric-api, which is missing!"
  // "Mod 'X' (x) 1.0 requires version 0.90.0 or later of mod 'Fabric API' (fabric-api), which is missing!"
  const missingFab = [...text.matchAll(/Mod '([^\n]+?)' \(([\w.-]+)\) \S+ requires (?:.+? of )?(?:mod )?(?:'([^\n]+?)' \()?([\w.-]+)\)?, which is missing/g)];
  if (missingFab.length) {
    const deps = [...new Map(missingFab.map((m) => [m[4].toLowerCase(), { id: m[4], name: m[3] || prettyId(m[4]) }])).values()].filter((d) => !['minecraft', 'java', 'fabricloader'].includes(d.id.toLowerCase()));
    if (deps.length) {
      const needer = nameOf(missingFab[0][2], missingFab[0][1]);
      const dep = deps[0];
      return {
        kind: 'missing',
        title: deps.length === 1 ? tr('A {mod} le falta {dep}').text : tr('A tus mods les faltan {n} mods').text,
        detail: deps.length === 1 ? tr('{mod} necesita {dep} para funcionar, y no está en el perfil.').text : tr('Faltan: {list}.').text,
        vars: { mod: needer, dep: dep.name, n: deps.length, list: deps.map((d) => d.name).join(', ') },
        mods: [needer],
        actions: deps.slice(0, 3).map((d) => ({ kind: 'install', query: d.name, name: d.name })),
      };
    }
  }
  // "Mod 'X' (x) 1.0 requires version 1.20.1 of 'Minecraft' (minecraft), but only the wrong version is present: 1.21!"
  const wrongFab = text.match(/Mod '([^\n]+?)' \(([\w.-]+)\) \S+ requires (.+?) of (?:mod )?'?([^(\n]+?)'? \(([\w.-]+)\), but only the wrong version is present: ([^!\s]+)/);
  if (wrongFab) {
    const m = of(wrongFab[2]);
    const name = nameOf(wrongFab[2], wrongFab[1]);
    if (wrongFab[5].toLowerCase() === 'minecraft') {
      return {
        kind: 'wrongGame',
        title: tr('{mod} es para otra versión de Minecraft').text,
        detail: tr('{mod} pide Minecraft {want} y este perfil usa {have}.').text,
        vars: { mod: name, want: wrongFab[3].replace(/^version\s+/i, ''), have: wrongFab[6] },
        mods: [name],
        actions: [...versions(m), ...disable(m)],
      };
    }
    const dep = of(wrongFab[5]);
    const depName = nameOf(wrongFab[5], wrongFab[4]);
    return {
      kind: 'wrongDep',
      title: tr('{mod} necesita otra versión de {dep}').text,
      detail: tr('Pide {want} y tienes {have}.').text,
      vars: { mod: name, dep: depName, want: wrongFab[3].replace(/^version\s+/i, ''), have: wrongFab[6] },
      mods: [name, depName],
      actions: [...versions(dep), ...disable(m)],
    };
  }
  // "Mod 'A' (a) 1.0 is incompatible with any version of mod 'B' (b), but a matching version is present: 2.0!"
  const clash = text.match(/Mod '([^\n]+?)' \(([\w.-]+)\) \S+ is incompatible with .*?'([^\n]+?)' \(([\w.-]+)\)/);
  if (clash) {
    const a = of(clash[2]);
    const b = of(clash[4]);
    const an = nameOf(clash[2], clash[1]);
    const bn = nameOf(clash[4], clash[3]);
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
        detail: deps.length === 1 ? tr('{mod} necesita {dep} para funcionar, y no está en el perfil.').text : tr('Faltan: {list}.').text,
        vars: { mod: needer, dep: deps[0], n: deps.length, list: deps.join(', ') },
        mods: [needer],
        actions: deps.slice(0, 3).map((d) => ({ kind: 'install', query: d, name: d })),
      };
    }
    const depMod = of(first[1]);
    if (first[1].toLowerCase() === 'minecraft') {
      const m = of(first[2]);
      return { kind: 'wrongGame', title: tr('{mod} es para otra versión de Minecraft').text, detail: tr('{mod} pide Minecraft {want} y este perfil usa {have}.').text, vars: { mod: needer, want: first[3], have: first[4] }, mods: [needer], actions: [...versions(m), ...disable(m)] };
    }
    return { kind: 'wrongDep', title: tr('{mod} necesita otra versión de {dep}').text, detail: tr('Pide {want} y tienes {have}.').text, vars: { mod: needer, dep: nameOf(first[1]), want: first[3], have: first[4] }, mods: [needer, nameOf(first[1])], actions: [...versions(depMod), ...disable(of(first[2]))] };
  }

  // ---- the same mod twice ----
  const dupForge = text.match(/Mod ID: '([\w.-]+)' from mod files: ([^\n]+)/);
  const dupFabric = text.match(/[Dd]uplicate mods?[^\n]*\n?[^\n]*?'([^\n]+?)' \(([\w.-]+)\)/);
  if (dupForge || dupFabric) {
    const id = dupForge ? dupForge[1] : dupFabric[2];
    const copies = mods.filter((m) => String(m.modId || '').toLowerCase() === id.toLowerCase() && m.enabled !== false).sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
    const name = nameOf(id, dupFabric ? dupFabric[1] : undefined);
    return {
      kind: 'duplicate',
      title: tr('{mod} está dos veces').text,
      detail: tr('Hay dos archivos del mismo mod. Deja solo uno.').text,
      vars: { mod: name },
      mods: [name],
      actions: copies.length > 1 ? copies.slice(0, -1).map((m) => ({ kind: 'disable', fileName: m.fileName, name: m.fileName })) : [],
    };
  }

  // ---- Java ----
  // "class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0"
  const cls = text.match(/class file version (\d+)\.\d+\),? this version of the Java Runtime only recognizes class file versions up to (\d+)/);
  if (cls) {
    const need = Number(cls[1]) - 44;
    const have = Number(cls[2]) - 44;
    return { kind: 'java', title: tr('Este perfil necesita Java {need}').text, detail: tr('Algo del perfil pide Java {need} y se abrió con Java {have}.').text, vars: { need, have }, mods: [], actions: [{ kind: 'java' }] };
  }
  if (/Could not reserve enough space for (?:\d+KB )?object heap|Invalid maximum heap size|Initial heap size set to a larger value than the maximum/.test(text)) {
    const mb = totalMemoryMb ? Math.max(1024, Math.min(memoryMb ? memoryMb / 2 : 4096, Math.floor((totalMemoryMb * 0.5) / 512) * 512)) : 2048;
    return { kind: 'tooMuchMemory', title: tr('Le diste más memoria de la que tu equipo puede dar').text, detail: tr('El perfil pide {have} GB. Con {gb} GB debería abrir.').text, vars: { have: gb(memoryMb || 0), gb: gb(mb) }, mods: [], actions: [{ kind: 'memory', mb }] };
  }
  if (/java\.lang\.OutOfMemoryError|There is insufficient memory for the Java Runtime|Out of memory/.test(text)) {
    const room = totalMemoryMb ? Math.floor((totalMemoryMb * 0.6) / 512) * 512 : 8192;
    const mb = Math.min(room, Math.max(4096, Math.ceil(((memoryMb || 2048) * 1.5) / 512) * 512));
    if (mb > (memoryMb || 0)) return { kind: 'memory', title: tr('Al juego le faltó memoria').text, detail: tr('El perfil usa {have} GB y necesitó más. Con muchos mods o shaders conviene darle más.').text, vars: { have: gb(memoryMb || 2048), gb: gb(mb) }, mods: [], actions: [{ kind: 'memory', mb }] };
    return { kind: 'memory', title: tr('Al juego le faltó memoria').text, detail: tr('Tu equipo no tiene más memoria libre para darle. Cierra otros programas o quita mods pesados.').text, vars: { have: gb(memoryMb || 0) }, mods: [], actions: [] };
  }

  // ---- the video card ----
  if (/Pixel format not accelerated|GLFW error 65542|WGL: The driver does not appear to support OpenGL|GLFW error 65543/.test(text)) {
    return { kind: 'noDriver', title: tr('Falta el driver de tu tarjeta de video').text, detail: tr('El equipo está usando uno básico que no sirve para Minecraft. Instala el de NVIDIA, AMD o Intel desde su página.').text, vars: {}, mods: [], actions: [] };
  }
  if (/(?:atio6axx|atioglxx|atig6pxx|nvoglv(?:32|64)|ig[0-9a-z]*icd(?:32|64)|libnvidia-glcore|radeonsi_dri|iris_dri|amdxx64)\b/i.test(text) && /EXCEPTION_ACCESS_VIOLATION|SIGSEGV|A fatal error has been detected/.test(text)) {
    return { kind: 'driver', title: tr('Se cerró por el driver de tu tarjeta de video').text, detail: tr('Instala la versión más nueva del driver desde la página de NVIDIA, AMD o Intel. Si usas shaders, prueba sin ellos.').text, vars: {}, mods: [], actions: [] };
  }

  // ---- a mod's change to the game (Mixin) did not fit ----
  const mixin = text.match(/Mixin \[[^\]]*\] from mod ([\w.-]+)|from mod ([\w.-]+) failed injection check|Mixin apply for mod ([\w.-]+) failed|MixinApplyError: Mixin \[([\w.-]+?)\.mixins?\.json/);
  if (mixin) {
    const id = mixin[1] || mixin[2] || mixin[3] || mixin[4];
    const m = of(id);
    const name = nameOf(id);
    return { kind: 'mixin', title: tr('{mod} chocó con otro mod o con esta versión').text, detail: tr('Prueba otra versión de {mod}, o desactívalo.').text, vars: { mod: name }, mods: [name], actions: [...versions(m), ...disable(m)] };
  }

  // ---- a settings file that can't be read ----
  const cfg = text.match(/(?:Failed (?:loading|to load|to parse|to read) config(?:uration)?(?: file)?|ParsingException|Config file .*? (?:is )?(?:invalid|corrupt))[^\n]*?((?:config|defaultconfigs)[\\/][^\s:'"(),]+\.(?:toml|json5?|cfg|properties|txt|yml|yaml))/i);
  if (cfg) {
    const rel = cfg[1].replace(/\\/g, '/');
    return { kind: 'config', title: tr('Un archivo de ajustes está dañado').text, detail: tr('{file} no se pudo leer. Si lo quitas, el mod crea uno nuevo.').text, vars: { file: rel }, mods: [], actions: [{ kind: 'trashConfig', rel }] };
  }

  // ---- something of the world ----
  if (/Ticking (?:entity|block entity|player)|Exception ticking world|Feature placement|Exception generating new chunk/.test(text)) {
    const s = suspect(text, mods);
    return { kind: 'world', title: tr('Algo del mundo hace que se cierre').text, detail: s ? tr('Una criatura o un bloque del mundo causa el error, y en él aparece {mod}.').text : tr('Una criatura o un bloque del mundo causa el error. Si empezó después de agregar un mod, desactívalo.').text, vars: { mod: s ? s.name : '' }, mods: s ? [s.name] : [], actions: s ? [...disable(s)] : [] };
  }

  // ---- a mod that shows up in the error ----
  const s = suspect(text, mods);
  if (s) return { kind: 'suspect', title: tr('Probablemente fue {mod}').text, detail: tr('{mod} aparece en el error. Prueba otra versión o desactívalo.').text, vars: { mod: s.name }, mods: [s.name], actions: [...versions(s), ...disable(s)] };
  return null;
}

// the part of a file about the crash itself: the crash report, or the end
// of a log (earlier, harmless errors in a long log point at nothing)
function focus(text) {
  const at = text.lastIndexOf('---- Minecraft Crash Report ----');
  if (at >= 0) return text.slice(at);
  return text.split(/\r?\n/).slice(-150).join('\n');
}

// the mod the error points at: the one Forge names, or the one whose code
// shows up most in the stack trace
function suspect(whole, mods) {
  const { of } = finder(mods);
  const text = focus(whole);
  const named = text.match(/Suspected Mods?:\s*\n?\s*([^\n(]+?) \(([\w.-]+)\)/);
  if (named && of(named[2])) return of(named[2]);
  const frames = text
    .split(/\r?\n/)
    .filter((l) => /^\s*at\s/.test(l))
    .slice(0, 80)
    .join('\n')
    .toLowerCase();
  if (!frames) return null;
  let best = null;
  for (const m of mods) {
    if (m.enabled === false) continue;
    const id = String(m.modId || '').toLowerCase();
    if (id.length < 4 || NOT_A_SUSPECT.has(id)) continue;
    const re = new RegExp(`[.$/]${id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}[.$/]`, 'g');
    const n = (frames.match(re) || []).length;
    if (n && (!best || n > best.n)) best = { m, n };
  }
  return best ? best.m : null;
}

module.exports = { diagnose, readCrash, suspect, KNOWN };
