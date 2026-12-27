// The whole interface: the line to write in, what is said above it, and one
// command at a time. The core loads behind it: what is written meanwhile
// waits its turn.
const readline = require('node:readline');
const { t, tm, clean, paint, seconds, leavingText, noticeText } = require('./text');
const { COMMANDS, current, parse, runCommand, nameOf, gameOf, reason } = require('./commands');
const { watchAsks, sayEnd, stillOpen } = require('./play');
const { suggest } = require('./complete');
const { newEditor, press, marked } = require('./editor');
const { newScreen } = require('./screen');

const LEAVING = 5000; // what this terminal was doing has this long to be undone, when leaving
const AGAIN = 2000; // the second Ctrl+C counts for this long
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// open({ onYield }) → session (session.js); become(resume): this process
// goes on as one that asks the window (main.js); signals: where SIGHUP and
// SIGTERM come from. Ends with the exit code.
function runShell({ input, output: terminal, open, memory, resume = null, become = () => {}, signals = process }) {
  // A terminal closed under it fails at whatever it is asked, and what is to
  // be done on leaving is done all the same
  const gone = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const output = {
    write: (s) => gone(() => terminal.write(s)),
    get columns() {
      return terminal.columns;
    },
    get rows() {
      return terminal.rows;
    },
  };
  const screen = newScreen(output);
  let session = null;
  let instances = [];
  let editor = newEditor({ history: memory.history });
  if (resume && resume.text) editor = { ...editor, text: resume.text, cursor: resume.text.length, menuClosed: true };
  let active = null; // { line, name, stop, done }, the command going on
  let question = null; // { options, mark, answer }
  let status = '';
  let since = 0; // when it began, for the one that shows it
  let progress = '';
  let hint = '';
  let hintTimer = null;
  let frame = 0;
  let spinner = null;
  let paste = null;
  let over = false;
  const waiting = []; // lines written while another one was going on
  const games = new Map((resume && resume.games ? resume.games : []).map((g) => [g.id, g])); // the ones opened here, whose end is told
  const all = new AbortController(); // everything, when leaving

  let end;
  const ended = new Promise((r) => (end = r));

  const chosen = () => instances.find((i) => i.id === memory.profile);
  const suggestions = () => suggest(editor.text, { commands: COMMANDS, instances });
  function draw() {
    if (over) return;
    const list = question ? null : suggestions();
    const profile = chosen();
    screen.live({
      prompt: `${profile ? `${nameOf(profile)} ` : ''}> `,
      text: editor.text,
      cursor: editor.cursor,
      menu: list && !editor.menuClosed ? { items: list.items, mark: marked(editor, list) } : null,
      status: status ? `${SPIN[frame]} ${status}${since ? ` · ${seconds(Date.now() - since, 0)}` : ''}${progress}` : hint,
      question,
    });
  }
  const print = (line) => {
    if (!over) screen.print(line);
  };
  function setStatus(text, { clock = false } = {}) {
    status = text || '';
    since = clock ? Date.now() : 0;
    if (!status) progress = '';
    clearInterval(spinner);
    spinner = null;
    if (status && !over)
      spinner = setInterval(() => {
        frame = (frame + 1) % SPIN.length;
        draw();
      }, 120);
    draw();
  }
  function setHint(text, ms) {
    clearTimeout(hintTimer);
    hint = text;
    if (text) hintTimer = setTimeout(() => setHint(''), ms);
    draw();
  }

  // one question at a time; '' when it is dismissed, or taken away
  let asking = Promise.resolve();
  const askFor =
    (signal) =>
    ({ title, lines = [], options, def, signal: own, quiet = false }) => {
      const signalsOf = [all.signal, signal, own].filter(Boolean);
      const next = asking.then(
        () =>
          new Promise((resolve) => {
            if (signalsOf.some((s) => s.aborted)) return resolve('');
            if (!quiet) for (const l of [paint('bold', title), ...lines]) print(l);
            const answer = (id) => {
              for (const s of signalsOf) s.removeEventListener('abort', dismiss);
              question = null;
              const o = options.find((x) => x.id === id);
              if (o && !quiet) print(paint('dim', `> ${o.label}`));
              draw();
              resolve(id);
            };
            const dismiss = () => answer('');
            for (const s of signalsOf) s.addEventListener('abort', dismiss);
            question = { options, mark: Math.max(0, options.findIndex((o) => o.id === def)), answer };
            return draw();
          }),
      );
      asking = next.catch(() => {});
      return next;
    };
  const uiFor = (signal) => ({ interactive: true, print, error: print, did: print, status: setStatus, ask: askFor(signal), choose: (q) => askFor(signal)({ ...q, quiet: true }) });

  async function run(line) {
    print(`${paint('dim', '>')} ${clean(line)}`);
    const asked = parse(line);
    if (!asked) return print(t('Escribe / para ver los comandos.'));
    if (!COMMANDS.some((c) => c.name === asked.name)) return print(t('No existe el comando "{name}". Escribe / para verlos.', { name: clean(asked.name) }));
    if (asked.name === 'exit') return leave(0);
    const stop = new AbortController();
    const ctx = { session, ui: uiFor(stop.signal), memory, flags: { noWait: true }, signal: stop.signal, tells: true, opened: (i) => (games.set(i.id, { id: i.id, name: i.name }), (active.opened = true)) };
    active = { line, name: asked.name, stop };
    active.done = runCommand(ctx, asked.name, asked.arg);
    draw();
    await active.done;
    active = null;
    setStatus('');
    return undefined;
  }
  let running = false;
  async function pump() {
    if (running || !session) return;
    running = true;
    while (waiting.length && !over) await run(waiting.shift()).catch((e) => print(reason(e)));
    running = false;
  }

  function answerKey(key) {
    const n = question.options.length;
    if (key.name === 'up' || key.name === 'down') question.mark = (question.mark + (key.name === 'up' ? n - 1 : 1)) % n;
    else if (key.name === 'return' || key.name === 'enter') return question.answer(question.options[question.mark].id);
    else if (key.name === 'escape') return question.answer('');
    return draw();
  }
  function onKey(_, key) {
    if (over) return;
    if (key.name === 'paste-start') {
      paste = '';
      return;
    }
    if (paste !== null) {
      if (key.name !== 'paste-end') {
        paste += key.sequence || '';
        return;
      }
      key = { paste };
      paste = null;
      if (question) return;
    }
    const interrupt = key.ctrl && key.name === 'c';
    if (interrupt && active) {
      waiting.length = 0;
      active.stop.abort();
      return;
    }
    if (question && !interrupt) {
      answerKey(key);
      return;
    }
    if (question) {
      question.answer('');
      return;
    }
    const r = press(editor, key, suggestions());
    editor = r.state;
    if (r.action === 'exit') leave(0);
    else if (r.action === 'cancel') {
      if (hint) leave(0);
      else setHint(t('Ctrl+C otra vez para salir'), AGAIN);
    } else if (r.action === 'back') {
      if (active && active.name === 'logs') active.stop.abort();
    } else if (r.action) {
      memory.history = editor.history;
      memory.save();
      draw();
      waiting.push(r.action.run);
      pump();
    } else draw();
  }

  // the terminal, as it was found
  const restore = () => {
    clearInterval(spinner);
    clearTimeout(hintTimer);
    input.off('keypress', onKey);
    terminal.off('resize', draw);
    output.write('\x1b[?2004l\x1b[?25h');
    gone(() => input.setRawMode(false));
    input.pause();
  };
  const onSignal = () => leave(1);
  const SIGNALS = ['SIGHUP', 'SIGTERM', 'SIGINT'];

  let leaving = false;
  async function leave(code) {
    if (leaving || over) return;
    leaving = true;
    waiting.length = 0;
    const soon = (p) => {
      let timer;
      const late = new Promise((r) => (timer = setTimeout(r, LEAVING)));
      return Promise.race([p, late]).finally(() => clearTimeout(timer));
    };
    all.abort();
    if (active) {
      active.stop.abort();
      await soon(active.done);
    }
    // (with the window, or another terminal, open the points are saved)
    if (session && session.role() === 'owner') {
      const open = await soon(session.call('instances.running')).catch(() => []);
      // (one that was quit is closing: its end is waited for below)
      const { closing = [] } = (await soon(session.call('terminal.info')).catch(() => null)) || {};
      for (const id of (open || []).filter((x) => !closing.includes(x))) print(stillOpen(instances.find((i) => i.id === id) || { id }));
    }
    finish();
    // (Ctrl+C is the system's again: it ends this at once. The terminal's
    // window closed under it does not)
    signals.on('SIGHUP', () => {});
    if (session) await session.close({ onWait: (why) => output.write(`${leavingText(why)}\n`) }).catch(() => {});
    memory.history = editor.history;
    memory.save();
    end(code);
  }
  function finish() {
    if (over) return;
    over = true;
    screen.clear();
    restore();
    for (const s of SIGNALS) signals.off(s, onSignal);
  }

  // The window opened and has the data now. A command that was not to be cut
  // has ended already (session.js); any other is written again, not run
  function onYield() {
    if (leaving) return;
    // (a game that is loading is open: it is not to be opened again)
    const text = active && !active.opened && !(active.name === 'logs' && editor.text) ? active.line : editor.text;
    if (active && active.name === 'logs') active.stop.abort();
    finish();
    become({ mode: 'shell', text, greeted: true, ...(games.size ? { games: [...games.values()] } : {}) });
  }

  const refresh = async () => {
    instances = (await session.call('instances.list')).instances;
    draw();
  };
  async function begin() {
    const slow = setTimeout(() => setStatus(t('Abriendo Havi Hub…')), 300);
    try {
      session = await open({ onYield });
    } catch (e) {
      clearTimeout(slow);
      setStatus('');
      if (leaving) return;
      for (const l of String(tm(e.message, e.i18n)).split('\n')) print(clean(l));
      leave(1);
      return;
    }
    clearTimeout(slow);
    setStatus('');
    if (over) return;
    const ctx = { session, ui: uiFor(null), memory, flags: {}, signal: all.signal };
    watchAsks(ctx);
    session.on('lost', (e) => {
      print(reason(e));
      leave(1);
    });
    session.on('notice', (text) => text.split('\n').forEach((l) => print(clean(l))));
    session.on('toast', (x) => x && (over ? output.write(`${noticeText(x)}\n`) : print(noticeText(x))));
    session.on('tasks:update', (list) => {
      const x = (list || []).find((k) => k.status === 'running' && k.progress > 0 && k.progress < 1);
      const files = (list || []).find((k) => k.status === 'running' && k.kind === 'launch' && k.detail); // (what the game downloads)
      progress = x ? ` ${Math.floor(x.progress * 100)}%` : files ? ` · ${clean(tm(files.detail))}` : '';
    });
    const again = () => refresh().catch(() => {});
    session.on('instances:changed', again);
    session.on('role', again);
    session.on('instance:running', async (p) => {
      const game = games.get(p.id);
      if (!game || p.running) return;
      games.delete(p.id);
      if (!(await sayEnd(ctx, game, p))) print(t('{name} se cerró.', { name: nameOf(game) }));
    });
    if (session.notice()) for (const l of session.notice().split('\n')) print(clean(l));
    try {
      await refresh();
      // the last one played, if that was after choosing: from here on it only
      // changes by what is done in this terminal
      const now = !(resume && resume.greeted) && current(memory, instances);
      if (now) memory.profile = now.id;
      draw();
      if (resume && resume.greeted) print(paint('dim', t('La ventana de Havi Hub está abierta: la terminal sigue a través de ella.')));
      else {
        const info = await session.call('terminal.info');
        const p = chosen();
        const parts = [`Havi Hub ${clean(info.version)}`, clean(info.account) || t('sin cuenta'), p ? `${nameOf(p)}${gameOf(p) ? ` (${gameOf(p)})` : ''}` : ''];
        print(paint('dim', parts.filter(Boolean).join(' · ')));
      }
    } catch (e) {
      print(reason(e));
    }
    pump();
  }

  readline.emitKeypressEvents(input, { escapeCodeTimeout: 50 });
  input.setRawMode(true);
  output.write('\x1b[?2004h'); // (what is pasted comes between marks)
  input.on('keypress', onKey);
  input.once('end', () => leave(0));
  terminal.on('resize', draw);
  for (const s of SIGNALS) signals.on(s, onSignal);
  input.resume();
  draw();
  begin().catch((e) => {
    print(reason(e));
    leave(1);
  });
  return ended;
}

module.exports = { runShell };
