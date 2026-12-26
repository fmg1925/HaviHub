// Havi Hub in the terminal: dist/cli.js, run in Node mode by "havihub cli"
// (src/main/app/light.js).
const { takeStartEnv } = require('../main/app/light');

takeStartEnv(process.env); // first: nothing started from here may inherit it

const text = require('./text');
const { languageNow, settingsDir } = require('./place');
const { openMemory } = require('./memory');
const { askLine } = require('./ask');
const { watchAsks } = require('./play');
const { COMMANDS, runCommand, helpLines, reason } = require('./commands');

const { t, clean, setLanguage, setColors, wantsColors } = text;
const print = (line) => process.stdout.write(`${line}\n`);
const error = (line) => process.stderr.write(`${line}\n`);

const FLAGS = { '--no-wait': 'noWait' };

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
  const interrupt = () => {
    // (what is being undone gets its time; asked again after it, it ends here)
    if (since && Date.now() - since > 5000) process.exit(1);
    since = since || Date.now();
    stop.abort();
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, interrupt);
  let session;
  try {
    session = await openSession({ dir, start: () => require('./core').startCore() });
  } catch (e) {
    error(reason(e));
    return 1;
  }
  const ui = { interactive: Boolean(process.stdout.isTTY), print, error, status() {}, ask: (q) => askLine(q, { input: process.stdin, output: process.stderr, signal: stop.signal, interrupt }) };
  const ctx = { session, ui, memory: openMemory(dir), flags, signal: stop.signal };
  const off = watchAsks(ctx);
  const code = await runCommand(ctx, name, words.join(' '));
  off();
  await session.close();
  return code;
}

async function main([name, ...args]) {
  setLanguage(languageNow());
  setColors(wantsColors(process.env, process.stdout));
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
