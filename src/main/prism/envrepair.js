// Environment variables that another launcher used for every game, which an
// earlier import copied into each profile as the profile's own: they were in
// no visible place for "all profiles", and those profiles stopped using the
// variables of Ajustes → Minecraft (the engine uses a profile's own list
// instead of the general one, never both). Repairs it once: a list that
// several profiles carry word for word moves to the general variables, where
// it can be seen and changed, and those profiles use the general ones again.
const path = require('node:path');
const { parseEnv, serializeEnv, MAX_VARS } = require('../../shared/envvars');
const { IniFile, qtBool } = require('../util/ini');
const { isRiskyEnv } = require('./launchsettings');

const isOn = (cfg, key) => qtBool(cfg.get(key, ''));
const asObject = (text) => Object.fromEntries(parseEnv(text).map((r) => [r.name, r.value]));
// the same variables, whatever their order
const keyOf = (obj) => JSON.stringify(Object.keys(obj).sort().map((k) => [k, obj[k]]));

// global: { name: value } of Ajustes → Minecraft
// profiles: [{ id, override: bool, env: { name: value } }]
// → { global, moved: [names], profiles: [ids that use the general ones again] }
function planEnvRepair(global, profiles) {
  const next = { ...(global || {}) };
  const groups = new Map();
  for (const p of profiles || []) {
    if (!p || !p.override || !p.env || !Object.keys(p.env).length) continue;
    const k = keyOf(p.env);
    if (!groups.has(k)) groups.set(k, { env: p.env, ids: [] });
    groups.get(k).ids.push(p.id);
  }
  const moved = new Set();
  const fixed = [];
  // the list most profiles share goes first
  for (const g of [...groups.values()].filter((x) => x.ids.length >= 2).sort((a, b) => b.ids.length - a.ids.length)) {
    const names = Object.keys(g.env);
    // a variable that already has another value for every profile: the
    // profiles that carry this list keep it, nothing changes for anyone
    // nor one that loads other programs: only the profiles that have it use it
    if (names.some(isRiskyEnv)) continue;
    if (names.some((n) => n in next && next[n] !== g.env[n])) continue;
    if (Object.keys({ ...next, ...g.env }).length > MAX_VARS) continue;
    for (const n of names) {
      if (!(n in next)) moved.add(n);
      next[n] = g.env[n];
    }
    fixed.push(...g.ids);
  }
  return { global: next, moved: [...moved], profiles: fixed };
}

// Reads every profile and the engine's settings, and applies the plan.
// Returns { moved, profiles } (both empty when there was nothing to repair).
async function repairImportedEnv(ctx, instanceRoots) {
  const cfgs = [];
  for (const { id, root } of instanceRoots) {
    try {
      const cfg = await IniFile.load(path.join(root, 'instance.cfg'));
      cfgs.push({ id, root, override: isOn(cfg, 'OverrideEnv'), env: asObject(cfg.get('Env', '')) });
    } catch {
      /* an unreadable profile stays as it is */
    }
  }
  const main = await ctx.loadCfg();
  const plan = planEnvRepair(asObject(main.get('Env', '')), cfgs);
  if (!plan.profiles.length) return { moved: [], profiles: [] };
  await ctx.editCfg((cfg) => cfg.set('Env', serializeEnv(Object.entries(plan.global).map(([name, value]) => ({ name, value })))));
  for (const c of cfgs) {
    if (!plan.profiles.includes(c.id)) continue;
    await IniFile.edit(path.join(c.root, 'instance.cfg'), (cfg) => {
      cfg.set('OverrideEnv', false);
      cfg.remove('Env');
    });
  }
  return { moved: plan.moved, profiles: plan.profiles };
}

// The profiles that use variables of their own instead of the general ones
// (shown under the general ones, so none stays out of sight)
async function envOverrides(instanceList) {
  const out = [];
  for (const inst of instanceList) {
    try {
      const cfg = await IniFile.load(path.join(inst.root, 'instance.cfg'));
      if (!isOn(cfg, 'OverrideEnv')) continue;
      out.push({ id: inst.id, name: inst.name, count: parseEnv(cfg.get('Env', '')).length });
    } catch {
      /* skip */
    }
  }
  return out;
}

module.exports = { planEnvRepair, repairImportedEnv, envOverrides };
