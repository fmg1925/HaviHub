// /play and /stop: what the window looks at before a game (its store.jsx
// launch), in the same order and with the same words, and how the game ends.
const { t, tm, clean, paint, seconds } = require('./text');
const { permTexts, permAsk, permRisk, signTexts, modCheckTexts, failedText } = require('../shared/playtexts');

const nameOf = (i) => clean(i.name) || clean(i.id);
const reason = (e) => clean(tm(e && e.message, e && e.i18n));
const cleaned = (vars) => Object.fromEntries(Object.entries(vars || {}).map(([k, v]) => [k, typeof v === 'string' ? clean(t(v)) : v]));

// a mod wants something its profile doesn't give. An answer is needed to give
// it, and only after the risks; without one it stays as it is
async function askPerms(ctx, i) {
  const list = await ctx.session.call('sandbox.checkMods', i.id).catch(() => []);
  for (const { perm, mods } of Array.isArray(list) ? list : []) {
    if (ctx.signal.aborted) return;
    const about = { name: nameOf(i), mods: mods.map((m) => clean(m.name)) };
    const first = permAsk(t, perm, about);
    const no = { id: 'no', label: t('Dejarlo bloqueado') };
    let said = await ctx.ui.ask({ ...first, options: [no, { id: 'yes', label: t('Permitir…') }], def: 'no' });
    if (said === null) {
      ctx.ui.error(t('{mods} no tiene permiso para: {perm}. Sin eso, esa parte del mod no funciona.', { mods: about.mods.join(', '), perm: permTexts(t, perm).label }));
      continue;
    }
    if (said === 'yes')
      said = await ctx.ui.ask({
        ...permRisk(t, perm, about),
        options: [
          { id: 'no', label: t('Mantenerlo bloqueado') },
          { id: 'yes', label: t('Permitir de todas formas') },
        ],
        def: 'no',
      });
    if (ctx.signal.aborted) return;
    const done =
      said === 'yes'
        ? ctx.session.call('sandbox.setPerm', i.id, perm, true)
        : ctx.session.call(
            'sandbox.ackMods',
            i.id,
            perm,
            mods.map((m) => m.fileName),
          );
    await done.catch((e) => ctx.ui.error(reason(e)));
  }
}

function modLines(found) {
  const texts = modCheckTexts(t, found);
  const signs = signTexts(t);
  const lines = [];
  for (const kind of Object.keys(texts)) {
    const mods = found[kind] || [];
    if (!mods.length) continue;
    lines.push(texts[kind].title, texts[kind].hint);
    for (const m of mods) lines.push(`  • ${clean(m.name)}  ${clean(m.file)}`, ...(m.signs || []).map((s) => `      ${signs[s] || clean(s)}`));
    if (texts[kind].after) lines.push(texts[kind].after);
    lines.push('');
  }
  return lines;
}

// 0: go on
async function askMods(ctx, i, checkFor) {
  let timer;
  const late = new Promise((r) => {
    timer = setTimeout(() => r(null), checkFor);
  });
  const found = await Promise.race([ctx.session.call('security.check', i.id).catch(() => null), late]);
  clearTimeout(timer);
  const all = found ? Object.keys(modCheckTexts(t)).flatMap((kind) => found[kind] || []) : [];
  if (!all.length || ctx.signal.aborted) return 0;
  const title = t('Revisa los mods de {name} antes de jugar', { name: nameOf(i) });
  const lines = modLines(found);
  const said = await ctx.ui.ask({
    title,
    lines: [...lines, t('Si juegas igual, no se volverá a preguntar por estos archivos.')],
    options: [
      { id: 'no', label: t('No jugar') },
      { id: 'play', label: t('Jugar igual') },
    ],
    def: 'no',
  });
  if (said === null) {
    for (const l of [title, ...lines, t('Nadie puede contestar aquí: el juego no se abrió.')]) ctx.ui.error(l);
    return 3;
  }
  if (said !== 'play') return 1;
  await ctx.session
    .call(
      'security.accept',
      i.id,
      all.map((m) => m.sha1),
    )
    .catch(() => {});
  return 0;
}

// how a game ended, said; the exit code
async function sayEnd(ctx, i, end) {
  const name = nameOf(i);
  if (end.error) {
    ctx.ui.error(t('No se pudo iniciar el juego: {e}', { e: clean(tm(end.error)) }));
    return 1;
  }
  if (end.crash) {
    const d = await ctx.session.call('crash.diagnose', i.id, end.crash.file).catch(() => null);
    if (d) for (const l of [d.title, d.detail].filter(Boolean)) ctx.ui.error(t(l, cleaned(d.vars)));
    else ctx.ui.error(t('{name} se cerró por un error.', { name }));
    ctx.ui.error(t('El detalle está en {file}, en la carpeta del perfil.', { file: clean(end.crash.file) }));
    return 1;
  }
  if (end.failed) {
    ctx.ui.error(clean(failedText(t, name, end.why)));
    return 1;
  }
  return 0;
}

// The game's news from now on. next(): the next one that matters ({ open },
// { end }, { gone } when nobody will say how it ended, { lost } without an
// owner to ask, { left } on Ctrl+C)
function follow(ctx, i, settle) {
  const news = [];
  let wake = () => {};
  const add = (x) => (news.push(x), wake());
  const left = () => add({ left: true });
  const offs = [
    ctx.session.on('instance:running', (p) => {
      if (p.id !== i.id) return;
      if (!p.running) add({ end: p });
      else add(p.preparing === false ? { open: true } : { starting: true });
    }),
    ctx.session.on('instance:step', (p) => p.id === i.id && add({ step: p.step })),
    // another one has the data now (the window closed, or opened): it takes
    // the open games as its own, unless this one ended in between
    ctx.session.on('role', async () => {
      await new Promise((r) => setTimeout(r, settle));
      const now = await ctx.session.call('instances.running').catch(() => null);
      if (now && !now.includes(i.id)) add({ gone: true });
    }),
    ctx.session.on('lost', (e) => add({ lost: e })),
  ];
  ctx.signal.addEventListener('abort', left);
  if (ctx.signal.aborted) left();
  return {
    add,
    next: async () => {
      while (!news.length) await new Promise((r) => (wake = r));
      return news.shift();
    },
    stop: () => {
      offs.forEach((off) => off());
      ctx.signal.removeEventListener('abort', left);
    },
  };
}

const stillOpen = (i) => t('{name} sigue abierto. Los puntos de sus mundos solo se guardan con Havi Hub abierto cuando se cierre.', { name: nameOf(i) });

// a game open already, until it ends (also for a terminal that gave its place
// to the window and goes on waiting: main.js)
async function waitEnd(ctx, i, { settle = 3000, every = 200 } = {}) {
  const news = follow(ctx, i, settle);
  try {
    // (a window that has just opened looks for the open games after it answers)
    for (const until = Date.now() + settle; !(await ctx.session.call('instances.running')).includes(i.id); await new Promise((r) => setTimeout(r, every))) if (Date.now() >= until || ctx.signal.aborted) return 0;
    return await untilEnd(ctx, i, news);
  } finally {
    news.stop();
  }
}
async function untilEnd(ctx, i, news) {
  for (;;) {
    const x = await news.next();
    if (x.end) return sayEnd(ctx, i, x.end);
    if (x.gone) return 0;
    if (x.lost) throw x.lost;
    if (x.left) {
      // (one that was quit is closing: its end is waited for on leaving)
      const { closing = [] } = await ctx.session.call('terminal.info').catch(() => ({}));
      if (!closing.includes(i.id)) ctx.ui.print(stillOpen(i));
      return 0;
    }
  }
}

const SIGN_IN = () => t('Inicia sesión en la ventana de Havi Hub y vuelve a intentarlo.');

// What a start goes through, in order: what is said while it lasts, and once
// it is done. The first two are known here; the others are told by the core
// (prism/launch.js): the last game closed (if it hadn't yet), the engine open,
// the game's Java, its first line, and its window, with which it is over
const STEPS = [
  { id: 'mods', doing: () => t('Revisando los mods…'), done: () => t('Mods revisados') },
  { id: 'profile', doing: () => t('Preparando el perfil…'), done: () => t('Perfil preparado') },
  { id: 'closing', doing: () => t('Esperando a que se cierre la partida anterior…'), done: () => t('Partida anterior cerrada') },
  { id: 'engine', doing: () => t('Iniciando sesión y revisando los archivos del juego…'), done: () => t('Sesión y archivos listos') },
  { id: 'java', doing: () => t('Abriendo Java…'), done: () => t('Java abierto') },
  { id: 'game', doing: () => t('Minecraft está cargando…'), done: () => '' },
];
function newSteps(ui) {
  const start = Date.now();
  let at = -1;
  let since = start;
  return {
    // (it never goes back: a step may be told late)
    go: (id) => {
      const next = STEPS.findIndex((s) => s.id === id);
      if (next <= at) return;
      if (at >= 0 && ui.did) ui.did(`${paint('good', '✔')} ${paint('dim', `${STEPS[at].done()} · ${seconds(Date.now() - since)}`)}`);
      at = next;
      since = Date.now();
      ui.status(STEPS[at].doing(), { clock: true });
    },
    total: () => seconds(Date.now() - start),
  };
}

// showFor: a game that doesn't say when it has its window (a very old
// Minecraft, or a changed log) counts as open after this long
async function play(ctx, i, { wait = true, checkFor = 10000, settle = 3000, showFor = 60000 } = {}) {
  const { session, ui, signal } = ctx;
  const info = await session.call('terminal.info');
  if (!info.account) {
    ui.error(SIGN_IN());
    return 1;
  }
  ui.print(i.lastLaunch ? t('Iniciando {name}…', { name: nameOf(i) }) : t('Iniciando {name}… La primera vez descarga el juego y puede tardar unos minutos.', { name: nameOf(i) }));
  const steps = newSteps(ui);
  steps.go('mods');
  const looked = async () => {
    if (info.sandbox.on && !info.sandbox.off.includes(i.id)) await askPerms(ctx, i);
    return signal.aborted ? 1 : askMods(ctx, i, checkFor);
  };
  const no = await looked().catch((e) => (ui.status(null), Promise.reject(e)));
  if (no || signal.aborted) {
    ui.status(null);
    return no || 1;
  }

  const news = follow(ctx, i, settle); // (before asking: an end can come first)
  const tells = Boolean(ctx.tells && !wait); // (its end is told by who runs this)
  let opened = false;
  let timer = null;
  try {
    steps.go('profile');
    session.call('instances.launch', i.id).then(
      (r) => news.add({ answer: r || {} }),
      (e) => news.add({ refused: e }),
    );
    let answered = false;
    let early = null; // an end that came before the answer
    let stopping = false;
    for (;;) {
      let x = await news.next();
      if (x.answer) {
        answered = true;
        if (x.answer.already) {
          ui.print(t('{name} ya está abierto', { name: nameOf(i) }));
          return 0;
        }
        if (!early) continue;
        x = early;
      }
      if (x.starting) early = null; // (that end was the last game's, which was closing)
      if (x.refused) {
        const { refused } = x;
        if (refused.code === 'CANCELLED') ui.error(t('Detenido.'));
        else if (['NO_ACCOUNT', 'NEEDS_LOGIN'].includes(refused.code)) ui.error(SIGN_IN());
        else if (refused.code === 'OWNER_GONE') ui.error(t('Havi Hub se cerró mientras abría el juego.'));
        else ui.error(t('No se pudo iniciar el juego: {e}', { e: reason(refused) }));
        return 1;
      }
      if (x.end) {
        // (what goes wrong while it is prepared comes in the answer too: said once)
        if (!answered) {
          early = x;
          continue;
        }
        if (stopping) {
          ui.error(t('Detenido.'));
          return 1;
        }
        // (an engine that was open already took the start, and opened nothing)
        if (!opened && x.end.forwarded && !x.end.error && !x.end.crash && !x.end.failed) {
          ui.error(t('{name} no se abrió: otra partida todavía se está cerrando. Espera un momento y vuelve a intentarlo.', { name: nameOf(i) }));
          return 1;
        }
        if (opened && tells) return x.end.error || x.end.crash || x.end.failed ? 1 : 0;
        return await sayEnd(ctx, i, x.end);
      }
      if (x.gone && opened) return 0;
      if (x.gone) {
        ui.error(t('Havi Hub se cerró mientras abría el juego.'));
        return 1;
      }
      if (x.lost) throw x.lost;
      if (x.left && opened) {
        ui.print(tells ? t('{name} sigue cargando.', { name: nameOf(i) }) : stillOpen(i));
        return 0;
      }
      if (x.left && !stopping) {
        // not open yet: it is given up, and its end is waited for
        stopping = true;
        const there = await session.call('instances.stop', i.id).catch((e) => news.add({ refused: e }));
        if (there === false) news.add({ end: {} });
      }
      if (x.step && x.step !== 'window') steps.go(x.step);
      if (x.open && !opened) {
        opened = true;
        if (ctx.opened) ctx.opened(i);
        steps.go('game');
        timer = setTimeout(() => news.add({ step: 'window' }), showFor);
      }
      // (a script asked only for the game to be open, not to see it)
      if (opened && (x.step === 'window' || (!wait && !tells))) {
        ui.status(null);
        ui.print(`${paint('good', '✔')} ${t('{name} está abierto', { name: nameOf(i) })} · ${steps.total()}`);
        return wait ? await untilEnd(ctx, i, news) : 0;
      }
    }
  } finally {
    clearTimeout(timer);
    ui.status(null);
    news.stop();
  }
}

// The sites a game asks for (network "Solo servidores y LAN"), one at a time.
// Whoever answers first, here or in the window, counts; nobody here to ask,
// or leaving, is not a "no" in the person's name: it is blocked in a minute.
function watchAsks(ctx) {
  const open = new Map(); // req → its question's abort
  let line = Promise.resolve();
  const off = ctx.session.on('sandbox:netAsk', (q) => {
    if (!q || !q.req) return;
    if (q.done) {
      if (open.has(q.req)) open.get(q.req).abort();
      return;
    }
    if (open.has(q.req)) return;
    const over = new AbortController();
    open.set(q.req, over);
    line = line
      .then(async () => {
        if (over.signal.aborted) return;
        const said = await ctx.ui.ask({
          title: t('{name} quiere conectarse a un sitio', { name: clean(q.name) }),
          lines: [
            `${clean(q.host)}${[80, 443].includes(q.port) ? '' : `:${q.port}`}`,
            t('El juego quiere abrir esta página web. Puede ser el paquete de texturas de un servidor o la skin de un jugador.'),
            t('Permítelo solo si conoces el sitio. Si no respondes en un minuto, se bloquea.'),
          ],
          options: [
            { id: 'deny', label: t('Bloquear') },
            { id: 'once', label: t('Permitir esta vez') },
            { id: 'always', label: t('Permitir siempre en este perfil') },
          ],
          def: 'deny',
          signal: over.signal,
        });
        if (said === null || over.signal.aborted || ctx.signal.aborted) return;
        await ctx.session.call('firewall.answer', q.req, said || 'deny');
      })
      .catch((e) => ctx.ui.error(reason(e)))
      .finally(() => open.delete(q.req));
  });
  return () => {
    off();
    for (const o of open.values()) o.abort();
  };
}

async function stop(ctx, i) {
  const { session, ui } = ctx;
  const name = nameOf(i);
  const closed = () => (ui.error(t('{name} no está abierto.', { name })), 1);
  if (!(await session.call('instances.running')).includes(i.id)) return closed();
  // (one that isn't open yet has nothing to lose)
  if (!(await session.call('terminal.info')).preparing.includes(i.id)) {
    const said = await ui.ask({
      title: t('¿Detener el juego?'),
      lines: [t('{name} se cierra de golpe y se pierde lo que el juego no haya guardado. Para guardar todo, sal desde el menú del juego.', { name })],
      options: [
        { id: 'no', label: t('Dejarlo abierto') },
        { id: 'yes', label: t('Detener') },
      ],
      def: 'no',
    });
    if (said === null) {
      ui.error(t('Nadie puede contestar aquí: el juego sigue abierto.'));
      return 3;
    }
    if (said !== 'yes') return 1;
  }
  if (!(await session.call('instances.stop', i.id))) return closed();
  ui.print(t('Cerrando {name}…', { name }));
  return 0;
}

module.exports = { play, stop, watchAsks, waitEnd, stillOpen, sayEnd };
