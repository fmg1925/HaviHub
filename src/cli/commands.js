// What can be asked for in the terminal. arg: what goes after the name.
// Each run(ctx, arg) gives the exit code: 0 done, 1 it failed, 2 badly asked,
// 3 it needed an answer and there was nobody to give it.
//   ctx: { session (session.js), ui, memory (memory.js), flags, signal }
//        tells: whoever runs it says how a game it opened ends
//   ui: { interactive, print, error, status(text, { clock }), did,
//         ask({ title, lines, options, def }), choose({ options, def }) }
//        clock: with how long it has been going on; did: a step that is done;
//        choose: from a list, '' for none (only in the interface)
const { t, tm, clean, cut, pad, width, paint } = require('./text');
const { resolve } = require('./names');
const { play, stop } = require('./play');
const { gameOf: hintOf } = require('./complete');
const { logs } = require('./logs');

// ends the command here, saying why
class Stop extends Error {
  constructor(code, ...lines) {
    super(lines.join('\n'));
    this.exit = code;
  }
}

const nameOf = (i) => clean(i.name) || clean(i.id);
const gameOf = (i) => [i.mcVersion, i.loader && i.loader.name].filter(Boolean).map(clean).join(' ');
const profiles = async (ctx) => (await ctx.session.call('instances.list')).instances;
const reason = (e) => clean(tm(e && e.message, e && e.i18n));

// The profile that goes without naming one: the one chosen, unless another
// was played after choosing it
function current(memory, all) {
  const chosen = all.find((i) => i.id === memory.profile);
  const last = all.filter((i) => i.lastLaunch).sort((a, b) => b.lastLaunch - a.lastLaunch)[0];
  return last && (!chosen || last.lastLaunch > (memory.at || 0)) ? last : chosen;
}
function remember(ctx, i) {
  ctx.memory.profile = i.id;
  ctx.memory.at = Date.now();
  ctx.memory.save();
}

const byPlayed = (all) => [...all].sort((a, b) => (b.lastLaunch || 0) - (a.lastLaunch || 0));
async function choose(ctx, all) {
  const list = byPlayed(all);
  const id = await ctx.ui.choose({ options: list.map((i) => ({ id: i.id, label: nameOf(i), hint: hintOf(i) })), def: ctx.memory.profile });
  return list.find((i) => i.id === id) || null;
}

// the profile a command is for: the one named, or the one chosen before.
// last: the last one played goes too
async function pick(ctx, arg, { last = false } = {}) {
  const all = await profiles(ctx);
  if (!all.length) throw new Stop(1, t('Todavía no tienes perfiles. Crea uno en la ventana de Havi Hub.'));
  let found;
  if (arg) {
    const r = resolve(all, arg);
    if (r.same) throw new Stop(1, t('Hay {n} perfiles con ese nombre. Escribe la carpeta del que quieres:', { n: r.same.length }), ...r.same.map((i) => `  ${clean(i.id)}/   ${gameOf(i)}`));
    if (!r.found) throw new Stop(1, t('No hay ningún perfil "{name}".', { name: clean(arg) }), ...(r.near.length ? [t('Se parecen: {list}', { list: r.near.map(nameOf).join(', ') })] : []));
    found = r.found;
  } else {
    found = last ? current(ctx.memory, all) : all.find((i) => i.id === ctx.memory.profile);
    if (!found && ctx.ui.choose) {
      found = await choose(ctx, all);
      if (!found) throw new Stop(1);
      remember(ctx, found);
    }
    if (!found) throw new Stop(2, t('Di qué perfil, o elige uno antes con "profile".'));
  }
  return found;
}
async function pickWhole(ctx, arg, how) {
  const i = await pick(ctx, arg, how);
  if (i.broken) throw new Stop(1, t('El perfil "{name}" está dañado: {why}', { name: nameOf(i), why: clean(i.broken) }));
  return i;
}

// columns as wide as what is in them, up to a limit
function table(rows, limits) {
  const cells = rows.map((r) => r.map((c, i) => cut(c, limits[i])));
  const wide = limits.map((_, i) => Math.max(...cells.map((r) => width(r[i] || ''))));
  return cells.map((r) => `  ${r.map((c, i) => (i === r.length - 1 ? c : pad(c, wide[i]))).join('  ')}`.trimEnd());
}

async function profile(ctx, arg) {
  const chosen = (i) => {
    remember(ctx, i);
    ctx.ui.print(`${paint('accent', nameOf(i))}  ${gameOf(i)}`.trimEnd());
    return 0;
  };
  if (arg) return chosen(await pick(ctx, arg));
  const all = await profiles(ctx);
  if (!all.length) throw new Stop(1, t('Todavía no tienes perfiles. Crea uno en la ventana de Havi Hub.'));
  if (ctx.ui.choose) {
    const i = await choose(ctx, all);
    return i ? chosen(i) : 0;
  }
  const list = byPlayed(all);
  const lines = table(
    list.map((i) => [i.id === ctx.memory.profile ? '>' : ' ', nameOf(i), hintOf(i)]),
    [1, 40, 60],
  );
  for (const [n, l] of lines.entries()) ctx.ui.print(list[n].id === ctx.memory.profile ? paint('good', l) : l);
  return 0;
}

const byName = (a, b) => clean(a.name).localeCompare(clean(b.name));
const modName = (m) => clean(m.name) || clean(m.fileName);

async function mods(ctx, arg) {
  const i = await pickWhole(ctx, arg);
  const { items } = await ctx.session.call('content.list', i.id, 'mods');
  if (!items.length) {
    ctx.ui.print(t('{name} no tiene mods.', { name: nameOf(i) }));
    return 0;
  }
  // what the last look for new versions found: nothing is asked for here
  const known = await ctx.session.call('content.cachedUpdates', i.id, 'mods').catch(() => null);
  const updates = (known && known.updates) || {};
  const rows = [...items].sort(byName).map((m) => {
    const to = updates[m.fileName];
    const notes = [m.enabled ? '' : t('desactivado'), m.locked ? t('bloqueado') : ''].filter(Boolean).join(', ');
    return [modName(m), `${clean(m.version)}${to ? ` → ${clean(to.versionNumber)}` : ''}`, notes];
  });
  for (const l of table(rows, [40, 50, 30])) ctx.ui.print(l);
  return 0;
}

const SERVICES = { modrinth: 'Modrinth', curseforge: 'CurseForge' };

// one mod to its new version. Ctrl+C: the install under way is undone (tasks.js)
async function updateOne(ctx, id, fileName, u) {
  const cancel = async () => {
    const tasks = await ctx.session.call('tasks.list').catch(() => []);
    for (const x of tasks) if (x.status === 'running' && x.kind === 'update' && x.instanceId === id) await ctx.session.call('tasks.cancel', x.id).catch(() => {});
  };
  ctx.signal.addEventListener('abort', cancel, { once: true });
  try {
    return await ctx.session.call('content.update', id, 'mods', fileName, { source: u.source, projectId: u.projectId, versionId: u.versionId, versionNumber: u.versionNumber });
  } finally {
    ctx.signal.removeEventListener('abort', cancel);
  }
}

async function updatemods(ctx, arg) {
  const { session, ui, signal } = ctx;
  const i = await pickWhole(ctx, arg);
  if ((await session.call('instances.running')).includes(i.id)) throw new Stop(1, t('{name} está abierto. Cierra el juego antes de actualizar.', { name: nameOf(i) }));
  const release = session.hold();
  try {
    ui.status(t('Buscando versiones nuevas…'));
    const { items } = await session.call('content.list', i.id, 'mods');
    const { updates, errors } = await session.call('content.checkUpdates', i.id, 'mods');
    let bad = 0;
    for (const s of Object.keys(errors || {})) {
      bad++;
      ui.error(t('{service} no respondió: sus mods no se revisaron ({why}).', { service: SERVICES[s] || s, why: reason(errors[s]) }));
    }
    const list = items.filter((m) => updates[m.fileName]).sort(byName);
    const rest = items.length - list.length;
    if (signal.aborted) return 1;
    if (!list.length) {
      if (!bad) ui.print(t('Todo está al día.'));
      return bad ? 1 : 0;
    }
    await session.call('history.beforeUpdate', i.id).catch((e) => {
      throw new Stop(1, t('No se pudo guardar un punto en el historial: {why}. No se actualizó nada.', { why: reason(e) }));
    });
    ui.print(paint('dim', t('Punto guardado en el historial')));
    const wide = Math.max(...list.map((m) => width(cut(modName(m), 40))));
    let done = 0;
    for (const [n, m] of list.entries()) {
      if (signal.aborted) break;
      const u = updates[m.fileName];
      const name = modName(m);
      ui.status(t('Actualizando {name} ({n} de {m})…', { name, n: n + 1, m: list.length }));
      const line = `${pad(cut(name, 40), wide)}  ${clean(m.version)} → ${clean(u.versionNumber)}`;
      const failed = (why) => {
        bad++;
        ui.error(`${paint('bad', '✘')} ${line}  ${why}`);
      };
      try {
        const r = await updateOne(ctx, i.id, m.fileName, u);
        if (r.installed.some((x) => !x.isDep)) {
          done++;
          ui.print(`${paint('good', '✔')} ${line}`);
        }
        for (const x of r.blocked) failed(t('hay que descargarlo a mano: {url}', { url: clean(x.url) }));
        for (const x of [...r.failed, ...r.skipped]) failed(`${clean(tm(x.title))}: ${clean(tm(x.reason))}`);
      } catch (e) {
        if (e.code === 'CANCELLED') break;
        // (whether that one went in is not known: it is not asked for again)
        if (e.code === 'OWNER_GONE') throw new Stop(1, t('Havi Hub se cerró a mitad de la actualización. Mira cómo quedó con "mods".'));
        failed(reason(e));
      }
    }
    if (signal.aborted) ui.error(t('Detenido.'));
    ui.print(`${done === 1 ? t('1 actualizado') : t('{n} actualizados', { n: done })}, ${t('{n} al día', { n: rest })}`);
    return bad || signal.aborted ? 1 : 0;
  } finally {
    ui.status(null);
    release();
  }
}

async function start(ctx, arg) {
  const i = await pickWhole(ctx, arg, { last: true });
  if (arg) remember(ctx, i);
  return play(ctx, i, { wait: !ctx.flags.noWait });
}

function helpLines({ slash = '' } = {}) {
  const list = COMMANDS.filter((c) => slash || !c.shellOnly);
  const uses = list.map((c) => `${slash}${c.name}${c.arg ? ` [${t('perfil')}]` : ''}`);
  const n = Math.max(...uses.map(width)) + 2;
  return list.map((c, i) => `  ${paint('accent', pad(uses[i], n))}${c.summary()}`);
}

const COMMANDS = [
  { name: 'profile', arg: 'profile', summary: () => t('Elige un perfil, o los lista'), run: profile },
  { name: 'mods', arg: 'profile', summary: () => t('Los mods del perfil'), run: mods },
  { name: 'updatemods', arg: 'profile', summary: () => t('Actualiza los mods del perfil'), run: updatemods },
  { name: 'play', arg: 'profile', summary: () => t('Abre el juego'), run: start },
  { name: 'stop', arg: 'profile', summary: () => t('Cierra el juego'), run: async (ctx, arg) => stop(ctx, await pick(ctx, arg)) },
  { name: 'logs', arg: 'profile', summary: () => t('La consola del juego, en vivo'), run: async (ctx, arg) => logs(ctx, await pick(ctx, arg)) },
  { name: 'help', arg: null, summary: () => t('Esta lista'), run: async (ctx) => (helpLines({ slash: '/' }).forEach((l) => ctx.ui.print(l)), 0) },
  { name: 'exit', arg: null, shellOnly: true, summary: () => t('Salir'), run: async () => 0 },
];

// "/play Cave Dread" → play, with all the rest of the line as its name. The
// bar may be left out of a command there is
function parse(line) {
  const m = /^\s*(\/?)(\S+)\s*([\s\S]*?)\s*$/.exec(line);
  if (!m) return null;
  const name = m[2].toLowerCase();
  return m[1] || COMMANDS.some((c) => c.name === name) ? { name, arg: m[3] } : null;
}

async function runCommand(ctx, name, arg) {
  try {
    return await COMMANDS.find((c) => c.name === name).run(ctx, arg);
  } catch (e) {
    for (const l of e instanceof Stop ? e.message.split('\n').filter(Boolean) : [reason(e)]) ctx.ui.error(l);
    return e instanceof Stop ? e.exit : 1;
  }
}

module.exports = { current, COMMANDS, parse, runCommand, helpLines, Stop, pick, pickWhole, nameOf, gameOf, reason };
