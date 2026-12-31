// Havi Hub in the terminal: run in Node mode by "havihub cli"
// (src/main/app/light.js), through dist/cli.js (boot.js).
const { takeStartEnv, switchToLight } = require('../main/app/light');

const { resume } = takeStartEnv(process.env); // first: nothing started from here may inherit it

const text = require('./text');
const { languageNow, settingsDir } = require('./place');
const { openMemory } = require('./memory');
const { askLine } = require('./ask');
const { watchAsks, waitEnd } = require('./play');
const { COMMANDS, runCommand, helpLines, reason } = require('./commands');

const { t, clean, paint, setLanguage, setColors, wantsColors, leavingText, noticeText } = text;
const print = (line) => process.stdout.write(`${line}\n`);
const error = (line) => process.stderr.write(`${line}\n`);

const FLAGS = { '--no-wait': 'noWait' };

// The window has opened and has the data now (session.js): this process starts
// again, without a core, as one that asks it. what: what to go on with
const become = (args) => (what) => switchToLight(args, { script: process.argv[1], resume: what });
const startCore = () => require('./core').startCore();
const after = resume ? 'yield' : '';

// one command, from a script or a shortcut: what it says goes to the output,
// what went wrong to the errors
async function once(name, args) {
  const command = COMMANDS.find((c) => c.name === name && !c.shellOnly);
  if (!command) {
    error(t('No existe el comando "{name}". Los que hay: havihub cli help', { name: clean(name) }));
    return 2;
  }
  const flags = {};
  const words = [];
  for (const [i, a] of args.entries()) {
    if (a === '--') {
      words.push(...args.slice(i + 1)); // (a profile whose name starts with a dash)
      break;
    }
    if (!a.startsWith('-')) words.push(a);
    else if (FLAGS[a] && name === 'play') flags[FLAGS[a]] = true;
    else {
      error(t('No conozco la opción "{name}".', { name: clean(a) }));
      return 2;
    }
  }
  const dir = settingsDir();
  const { openSession } = require('./session');
  const stop = new AbortController();
  let since = 0;
  let leaving = false;
  const interrupt = (signal) => {
    if (leaving) {
      if (signal !== 'SIGHUP') process.exit(1); // (what was said to be waited for is not)
      return;
    }
    // (what is being undone gets its time; asked again after it, it ends here)
    if (since && Date.now() - since > 5000) process.exit(1);
    since = since || Date.now();
    stop.abort();
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, interrupt);
  let opened = null; // the game this command opened, and waits for
  let session;
  try {
    session = await openSession({
      dir,
      start: startCore,
      after,
      // (only what can be done again gives its place half way: session.hold)
      onYield: () => become([name, ...args])(opened ? { mode: 'wait', id: opened.id, name: opened.name } : { mode: 'again' }),
    });
  } catch (e) {
    error(reason(e));
    return 1;
  }
  // (of what has no line of its own when it is done, only what may take long)
  const status = (line, { clock } = {}) => line && clock && process.stderr.isTTY && error(paint('dim', line));
  const ui = { interactive: Boolean(process.stdout.isTTY), print, error, status, ask: (q) => askLine(q, { input: process.stdin, output: process.stderr, signal: stop.signal, interrupt }) };
  const ctx = { session, ui, memory: openMemory(dir), flags, signal: stop.signal, opened: (i) => (opened = i) };
  const off = watchAsks(ctx);
  if (session.notice())
    session
      .notice()
      .split('\n')
      .forEach((l) => error(clean(l)));
  let code;
  if (resume && resume.mode === 'wait') {
    opened = { id: resume.id, name: resume.name };
    code = await waitEnd(ctx, opened).catch((e) => (error(reason(e)), 1));
  } else code = await runCommand(ctx, name, words.join(' '));
  off();
  leaving = true;
  session.on('toast', (x) => x && error(noticeText(x))); // (a game that got stuck, closed)
  await session.close({ onWait: (why) => error(leavingText(why)) });
  return code;
}

async function main([first, ...args]) {
  const name = first && first.replace(/^\//, ''); // (as in the interface)
  setLanguage(languageNow());
  setColors(wantsColors(process.env, process.stdout));
  // (closed under it, there is nobody to tell: what is half done is still ended well)
  for (const s of [process.stdout, process.stderr]) s.on('error', () => {});
  if (!name && process.stdin.isTTY && process.stdout.isTTY) {
    const dir = settingsDir();
    const { runShell } = require('./shell');
    return runShell({
      input: process.stdin,
      output: process.stdout,
      memory: openMemory(dir),
      resume,
      become: become([]),
      open: ({ onYield }) => require('./session').openSession({ dir, start: startCore, onYield, after }),
    });
  }
  if (!name || ['help', '--help', '-h'].includes(name)) {
    print([t('Uso: havihub cli [comando]'), '', ...helpLines()].join('\n'));
    return 0;
  }
  return once(name, args);
}

// the core keeps timers and watchers: it ends here, once what was said is out
main(process.argv.slice(2))
  .catch((e) => (error(reason(e)), 1))
  .then((code) => process.stdout.write('', () => process.stderr.write('', () => process.exit(code))));
