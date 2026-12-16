// Which mods need which: each mod's own file says the mods it can't run
// without (fabric.mod.json "depends", quilt.mod.json, mods.toml's required
// dependencies), and the metadata of a mod installed from Modrinth or
// CurseForge lists its required projects. Havi Hub also writes down the
// mods it installed on its own as a dependency of another
// (<game>/.havihub/autodeps.json), so that one nobody needs anymore can be
// shown and offered to remove.
const path = require('node:path');
const fsp = require('node:fs/promises');
const TOML = require('smol-toml');

// what every mod "needs" that isn't a mod of the folder
const NOT_MODS = new Set(['minecraft', 'java', 'fabricloader', 'fabric-loader', 'quilt_loader', 'quilt-loader', 'forge', 'neoforge', 'fml', 'javafml', 'lowcodefml', 'mcp', 'mixinextras']);
const clean = (id) => String(id || '').trim().toLowerCase();

function parseJson(buf) {
  try {
    return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    try {
      // some mods leave a trailing comma or a comment
      return JSON.parse(
        buf
          .toString('utf8')
          .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
          .replace(/,(\s*[}\]])/g, '$1'),
      );
    } catch {
      return null;
    }
  }
}

// { requires: [ids], provides: [ids] } from a mod's own files (a Map of
// entry name → Buffer, as content.js reads them)
function ownDeps(entries) {
  const requires = new Set();
  const provides = new Set();
  const fab = entries.get('fabric.mod.json') && parseJson(entries.get('fabric.mod.json'));
  if (fab && typeof fab === 'object') {
    for (const id of Object.keys(fab.depends || {})) requires.add(clean(id));
    for (const id of [].concat(fab.provides || [])) provides.add(clean(id));
  }
  const quilt = entries.get('quilt.mod.json') && parseJson(entries.get('quilt.mod.json'));
  const ql = quilt && quilt.quilt_loader;
  if (ql) {
    for (const d of [].concat(ql.depends || [])) {
      const one = Array.isArray(d) ? d[0] : d;
      const id = typeof one === 'string' ? one : one && !one.optional && one.id;
      if (id) requires.add(clean(String(id).split(':').pop()));
    }
    for (const p of [].concat(ql.provides || [])) provides.add(clean(typeof p === 'string' ? p : p && p.id));
  }
  const toml = entries.get('META-INF/neoforge.mods.toml') || entries.get('META-INF/mods.toml');
  if (toml) {
    let t = null;
    try {
      t = TOML.parse(toml.toString('utf8'));
    } catch {
      t = null;
    }
    const deps = t && t.dependencies && typeof t.dependencies === 'object' ? t.dependencies : {};
    for (const list of Object.values(deps)) {
      for (const d of Array.isArray(list) ? list : []) {
        if (!d || typeof d !== 'object') continue;
        // Forge: mandatory = true; NeoForge: type = "required"
        const required = d.mandatory === true || String(d.type || '').toLowerCase() === 'required';
        if (required && d.modId) requires.add(clean(d.modId));
      }
    }
  }
  for (const id of NOT_MODS) requires.delete(id);
  requires.delete('');
  provides.delete('');
  return { requires: [...requires], provides: [...provides] };
}

// ---- what Havi Hub installed on its own, by project ("modrinth:P7dR8mSH")
// or, without one, by file
const autoFile = (game) => path.join(game, '.havihub', 'autodeps.json');

async function readAuto(game) {
  try {
    const j = JSON.parse(await fsp.readFile(autoFile(game), 'utf8'));
    return j && typeof j.mods === 'object' && j.mods ? j : { mods: {} };
  } catch {
    return { mods: {} };
  }
}

async function writeAuto(game, data) {
  await fsp.mkdir(path.dirname(autoFile(game)), { recursive: true });
  const tmp = `${autoFile(game)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2));
  await fsp.rename(tmp, autoFile(game));
}

// key: "provider:projectId" (or a file name); forName: the mod it came for
async function markAuto(game, key, { name, forName } = {}) {
  const data = await readAuto(game);
  const prev = data.mods[key];
  const forList = new Set(prev ? prev.for : []);
  if (forName) forList.add(String(forName).slice(0, 120));
  data.mods[key] = { name: String(name || (prev && prev.name) || '').slice(0, 120), for: [...forList].slice(0, 50), at: prev ? prev.at : Date.now() };
  await writeAuto(game, data);
}

// the person installed it themselves: no longer "came with another"
async function forgetAuto(game, keys) {
  const data = await readAuto(game);
  let changed = false;
  for (const k of keys) {
    if (k && data.mods[k]) {
      delete data.mods[k];
      changed = true;
    }
  }
  if (changed) await writeAuto(game, data);
}

const keyOf = (item) => (item.meta && item.meta.provider && item.meta.projectId ? `${item.meta.provider}:${item.meta.projectId}` : `file:${String(item.baseName || item.fileName || '').toLowerCase()}`);

// Fabric API is one mod made of many modules: a mod that needs one of them
// ("fabric-networking-api-v1"…) needs Fabric API
const FABRIC_API_IDS = ['fabric-api', 'fabric'];
const isFabricModule = (id) => /^fabric-/.test(id) && !['fabric-language-kotlin', 'fabric-loader', 'fabric-language-scala'].includes(id);

// For each mod of the list: requiredBy (the names of the mods turned on
// that need it), auto (installed by Havi Hub for another; the names it came
// for) and unused (auto, and nothing turned on needs it anymore).
// items: content.list's, with requires / provides / depIds
function relations(items, auto) {
  const byId = new Map();
  const add = (id, item) => {
    if (id && !byId.has(id)) byId.set(id, item);
  };
  for (const it of items) add(clean(it.modId), it);
  for (const it of items) for (const p of it.provides || []) add(clean(p), it);
  const byProject = new Map(items.filter((it) => it.meta && it.meta.projectId).map((it) => [`${it.meta.provider}:${it.meta.projectId}`, it]));
  const fabricApi = FABRIC_API_IDS.map((id) => byId.get(id)).find(Boolean) || null;
  const needs = new Map(items.map((it) => [it, new Set()]));
  for (const it of items) {
    if (!it.enabled) continue;
    const targets = new Set();
    for (const id of it.requires || []) {
      const found = byId.get(id) || (isFabricModule(id) ? fabricApi : null);
      if (found && found !== it) targets.add(found);
    }
    for (const pid of it.depIds || []) {
      const found = byProject.get(`${it.meta.provider}:${pid}`);
      if (found && found !== it) targets.add(found);
    }
    for (const tgt of targets) needs.get(tgt).add(it.name);
  }
  const mods = (auto && auto.mods) || {};
  return items.map((it) => {
    const a = mods[keyOf(it)];
    const requiredBy = [...needs.get(it)].sort((x, y) => x.localeCompare(y));
    return { fileName: it.fileName, requiredBy, auto: a ? a.for : null, unused: Boolean(a) && requiredBy.length === 0 };
  });
}

module.exports = { ownDeps, readAuto, markAuto, forgetAuto, keyOf, relations, NOT_MODS };
