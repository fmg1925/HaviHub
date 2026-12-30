// instgroups.json handling (same format Prism Launcher uses).
const path = require('node:path');
const fsp = require('node:fs/promises');
const { writeJson, exists, parseLenientJson, readJsonState, withFile, setAside } = require('../util/fsx');
const { UserError } = require('../../shared/usertext');

// Prism Launcher keeps instgroups.json inside the instances folder (so it is
// shared with Prism when both use the same folder). A copy left next to
// prismlauncher.cfg is read once and then moved.
async function groupsFile(ctx) {
  const { primaryInstanceDir } = await ctx.dirs();
  return path.join(primaryInstanceDir, 'instgroups.json');
}

function oldGroupsFile(ctx) {
  return ctx.groupsFile();
}

// Reads the groups file. A file that exists but can't be parsed (for example
// while Prism is writing it) throws instead of being treated as empty, so we
// never overwrite the user's groups with partial data.
// startOver: one that is damaged for good has no groups; saveGroups keeps a
// copy of it first. One that can't be read is an error always.
async function loadGroups(ctx, { startOver = false } = {}) {
  let file = await groupsFile(ctx);
  if (!(await exists(file)) && (await exists(oldGroupsFile(ctx)))) file = oldGroupsFile(ctx);
  const r = await readJsonState(file, (t) => (t.trim() ? parseLenientJson(t) : null)).catch((e) => {
    console.error('groups', e.message);
    return { state: 'unreadable' };
  });
  if (r.state === 'unreadable' || (r.state === 'damaged' && !r.value && !startOver)) {
    const e = new UserError('No se pudieron leer los grupos (instgroups.json). Prueba en unos segundos.');
    e.code = 'GROUPS_UNREADABLE';
    throw e;
  }
  const data = r.value;
  const map = new Map(); // instanceId -> group
  const hidden = new Set();
  const order = [];
  if (data && String(data.formatVersion) === '1' && data.groups && typeof data.groups === 'object') {
    for (const [name, g] of Object.entries(data.groups)) {
      if (!name || !g || !Array.isArray(g.instances)) continue;
      order.push(name);
      if (g.hidden) hidden.add(name);
      for (const id of g.instances) map.set(String(id), name);
    }
  }
  return { map, hidden, order, ungroupedHidden: Boolean(data && data.ungrouped && data.ungrouped.hidden), damaged: r.state === 'damaged' ? file : null };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Retries once (Prism may be mid-write); used before any change. Still damaged
// then, it will not get better by itself: nothing else writes it again.
async function loadGroupsForWrite(ctx) {
  try {
    return await loadGroups(ctx);
  } catch (e) {
    if (e.code !== 'GROUPS_UNREADABLE') throw e;
    await sleep(400);
    return loadGroups(ctx, { startOver: true });
  }
}

// For read-only views: an unreadable file just means "no groups" for now.
async function loadGroupsSafe(ctx) {
  try {
    return await loadGroupsForWrite(ctx);
  } catch {
    return { map: new Map(), hidden: new Set(), order: [], ungroupedHidden: false, unreadable: true };
  }
}

async function saveGroups(ctx, { map, hidden, ungroupedHidden, damaged }) {
  // (no prototype: a group can be called "constructor")
  const groups = Object.create(null);
  for (const [id, g] of map) {
    if (!g) continue;
    if (!groups[g]) groups[g] = { hidden: hidden.has(g), instances: [] };
    groups[g].instances.push(id);
  }
  const out = { formatVersion: '1', groups };
  if (ungroupedHidden) out.ungrouped = { hidden: true };
  const file = await groupsFile(ctx);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  if (damaged) await setAside(damaged);
  await writeJson(file, out, 4, { durable: true });
  const old = oldGroupsFile(ctx);
  if (path.resolve(old) !== path.resolve(file) && (await exists(old))) await fsp.rm(old, { force: true }).catch(() => {});
}

// Reads, changes and writes the groups as one step; change(g) false: nothing to save
async function edit(ctx, change) {
  return withFile(await groupsFile(ctx), async () => {
    const g = await loadGroupsForWrite(ctx);
    if (change(g) !== false) await saveGroups(ctx, g);
  });
}

const setInstanceGroup = (ctx, id, group) =>
  edit(ctx, (g) => {
    if (group) g.map.set(id, group);
    else g.map.delete(id);
  });

const renameGroup = (ctx, from, to) =>
  edit(ctx, (g) => {
    for (const [id, name] of g.map) if (name === from) g.map.set(id, to);
    if (g.hidden.delete(from)) g.hidden.add(to);
  });

const deleteGroup = (ctx, name) =>
  edit(ctx, (g) => {
    for (const [id, n] of [...g.map]) if (n === name) g.map.delete(id);
    g.hidden.delete(name);
  });

const removeInstance = (ctx, id) => edit(ctx, (g) => g.map.delete(id));

module.exports = { loadGroups, loadGroupsSafe, loadGroupsForWrite, saveGroups, setInstanceGroup, renameGroup, deleteGroup, removeInstance, groupsFile };
