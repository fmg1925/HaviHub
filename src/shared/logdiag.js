// Common reasons a game fails, read from its log or crash report, in words a
// player understands. Pure: the Logs tab shows the result above the log.
// Each finding: { id, title, detail, vars } (Spanish source strings; the
// renderer translates them).

const CLASS_TO_JAVA = (v) => (v >= 45 ? v - 44 : 0); // class file 52 -> Java 8, 61 -> 17, 65 -> 21

function uniq(a) {
  return [...new Set(a.filter(Boolean))];
}

// What Fabric and Quilt say of a mod they refuse, one line each:
//   Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires any version of fabric-api, which is missing!
//   Mod 'X' (x) 1.0 requires version 0.90.0 or later of mod 'Fabric API' (fabric-api), which is missing!
//   Mod 'X' (x) 1.0 requires version 21 or later of 'Java HotSpot(TM) 64-Bit Server VM' (java), but only the wrong version is present: 17!
//   Mod 'X' (x) 1.0 is incompatible with any version of mod 'Y' (y), but a matching version is present: 2.0!
// → [{ kind: 'missing' | 'wrong' | 'clash', id, name, depId, depName, want, have }]
// The log is the game's, and a mod can write any line in it: each line is
// looked at once and in short pieces, so that no text takes long. (Names can
// have quotes and parentheses in them.)
function refusedMods(text) {
  const out = [];
  for (const [line] of String(text || '').matchAll(/Mod '[^\r\n]{1,1000}/g)) {
    if (out.length >= 200) break;
    const m = /^Mod '(.+?)' \(([\w.-]+)\) /.exec(line);
    if (!m) continue;
    const rest = line.slice(m[0].length);
    const at = rest.search(/(?:^| )(?:requires|is incompatible with) /);
    if (at < 0) continue;
    const clash = /^ ?is incompatible with /.exec(rest.slice(at));
    const said = rest.slice(at).replace(/^ ?(?:requires|is incompatible with) /, '');
    let kind = 'clash';
    let have = '';
    let end = -1;
    if (clash) {
      end = said.indexOf(', but ');
      if (end < 0) end = said.length;
    } else if ((end = said.indexOf(', which is missing')) >= 0) kind = 'missing';
    else if ((end = said.indexOf(', but only the wrong version is present: ')) >= 0) {
      kind = 'wrong';
      have = (/^[^!\s]+/.exec(said.slice(end + ', but only the wrong version is present: '.length)) || [''])[0];
    } else continue;
    const what = said.slice(0, end);
    let depId;
    let depName = '';
    let want;
    const named = /'? \(([\w.-]+)\)$/.exec(what);
    const open = what.indexOf("'");
    if (named && open >= 0 && open < named.index) {
      depId = named[1];
      depName = what.slice(open + 1, named.index);
      want = what.slice(0, open).replace(/ ?of (?:mod )?$/, '');
    } else {
      const of = what.lastIndexOf(' of ');
      want = of < 0 ? '' : what.slice(0, of);
      depId = (of < 0 ? what : what.slice(of + 4)).replace(/^mod /, '').replace(/^'|'$/g, '');
      if (!/^[\w.-]+$/.test(depId)) continue;
    }
    out.push({ kind, id: m[2], name: m[1], depId, depName, want: want.replace(/^version /i, ''), have });
  }
  return out;
}

function missingDependencies(text) {
  const out = [];
  // Fabric / Quilt: "Mod 'Sodium Extra' (sodium-extra) 0.5 requires any version of 'sodium', which is missing!"
  for (const m of refusedMods(text)) if (m.kind === 'missing' && !['java', 'minecraft'].includes(m.depId.toLowerCase())) out.push(`${m.depId} (${m.name})`);
  // Fabric (newer): "- Install fabric-api, any version."
  for (const m of text.matchAll(/^[ \t]*- Install ([\w.-]{1,100}), (?:any version|version [^\n.]{1,200})\.?$/gim)) out.push(m[1]);
  // Forge / NeoForge: "Mod ID: 'jei', Requested by: 'emi', Expected range: …, Actual version: '[MISSING]'"
  for (const m of text.matchAll(/Mod ID: '([\w.-]{1,100})', Requested by: '([\w.-]{1,100})'(?:, Expected range: '[^'\n]{0,200}', Actual version: '([^'\n]{0,200})')?/g)) if (!m[3] || /MISSING/i.test(m[3])) out.push(`${m[1]} (${m[2]})`);
  // Forge (older): "Missing Mods: … modid : [1.0,)"
  if (/Missing or unsupported mandatory dependencies|Missing Mods:/i.test(text)) {
    for (const m of text.matchAll(/^[ \t]*(?:(?:Mod ID|modid)[ \t]*:?[ \t]*)?'?([\w.-]{1,100})'?[ \t]*:[ \t]*\[[^\]\n]{0,200}[\])]/gim)) out.push(m[1]);
    if (!out.length) out.push('?');
  }
  return uniq(out).slice(0, 6);
}

function javaProblem(text) {
  const cls = /class file version (\d+)(?:\.\d+)?\), this version of the Java Runtime only recognizes class file versions up to (\d+)/.exec(text);
  if (cls) return { need: CLASS_TO_JAVA(Number(cls[1])), have: CLASS_TO_JAVA(Number(cls[2])) };
  const req = /(?:requires|needs) (?:at least )?Java (\d+)|Java (\d+) (?:or (?:newer|later|above) )?is required/i.exec(text);
  if (req && /java/i.test(req[0]) && /(incompatible|unsupported|requires|required)/i.test(text)) return { need: Number(req[1] || req[2]), have: 0 };
  if (/UnsupportedClassVersionError/.test(text)) return { need: 0, have: 0 };
  if (/Could not create the Java Virtual Machine|Unrecognized VM option|Unrecognized option: /.test(text) && !/Could not reserve enough space/.test(text)) return { need: 0, have: 0, vmOption: true };
  return null;
}

function memoryProblem(text) {
  if (/Could not reserve enough space for (?:object heap|\d+KB object heap)|Invalid maximum heap size|Initial heap size set to a larger value than the maximum/i.test(text)) return 'reserve';
  // (the computer's own memory ran out, not the game's: more for the game makes it worse)
  if (/There is insufficient memory for the Java Runtime|Native memory allocation \((?:malloc|mmap)\) failed|OutOfMemoryError: unable to create (?:new )?native thread/i.test(text)) return 'system';
  if (/java\.lang\.OutOfMemoryError/i.test(text)) return 'oom';
  return null;
}

function diagnoseLog(text) {
  const s = String(text || '');
  if (!s) return [];
  const out = [];
  const deps = missingDependencies(s);
  if (deps.length) {
    const known = deps.filter((d) => d !== '?');
    out.push({
      id: 'missing-dependency',
      title: 'Falta una dependencia',
      detail: known.length ? 'Falta un mod que otros necesitan: {list}. Instálalo, o quita el que lo pide.' : 'Falta un mod que otros necesitan. Busca "Missing" en el log para ver cuál.',
      vars: { list: known.join(', ') },
    });
  }
  const java = javaProblem(s);
  if (java) {
    out.push({
      id: 'java',
      title: 'Java incompatible',
      detail: java.vmOption
        ? 'Java no aceptó uno de sus argumentos. Revísalos en Opciones del perfil → Java y memoria, o vuelve a los predeterminados.'
        : java.need && java.have
          ? 'Este perfil necesita Java {need} y usa Java {have}. Activa la descarga automática en Ajustes → Java y memoria.'
          : java.need
          ? 'Este perfil necesita Java {need}. Activa la descarga automática en Ajustes → Java y memoria.'
          : 'Este perfil necesita una Java más nueva. Activa la descarga automática en Ajustes → Java y memoria.',
      vars: { need: java.need || '', have: java.have || '' },
    });
  }
  const mem = memoryProblem(s);
  if (mem) {
    out.push({
      id: 'memory',
      title: 'Falta de memoria (RAM)',
      detail: mem === 'reserve' || mem === 'system' ? 'Tu PC no tiene libre la memoria que pide el perfil. Baja la memoria máxima o cierra otros programas.' : 'El juego se quedó sin memoria. Súbela en Opciones del perfil → Java y memoria, sin pasar de la mitad de tu RAM.',
      vars: {},
    });
  }
  if (!out.length && /Mixin apply (?:for mod [\w.-]+ )?failed|MixinApplyError|InvalidMixinException/.test(s)) {
    const mod = /Mixin apply for mod ([\w.-]+) failed/.exec(s);
    out.push({ id: 'mixin', title: 'Mods incompatibles', detail: mod ? 'El mod {mod} no es compatible con otro mod o con esta versión del juego. Actualízalo o quítalo.' : 'Dos mods no son compatibles entre sí o con esta versión del juego. Busca "Mixin" en el log para ver cuáles.', vars: { mod: mod ? mod[1] : '' } });
  }
  return out;
}

module.exports = { diagnoseLog, refusedMods, missingDependencies, javaProblem, memoryProblem };
