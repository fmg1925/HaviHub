// Havi Hub in the terminal: dist/cli.js, run in Node mode by "havihub cli"
// (src/main/app/light.js).
const { takeStartEnv } = require('../main/app/light');

takeStartEnv(process.env); // first: nothing started from here may inherit it

const text = require('./text');
const { languageNow, settingsDir } = require('./place');
const { openMemory } = require('./memory');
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
  const interrupt = () => stop.abort();
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, interrupt);
  let session;
  try {
    session = await openSession({ dir, start: () => require('./core').startCore() });
  } catch (e) {
    error(reason(e));
    return 1;
  }
  const ui = { interactive: false, print, error, status() {}, ask: (q) => askLine(q, stop.signal) };
  const code = await runCommand({ session, ui, memory: openMemory(dir), flags, signal: stop.signal }, name, words.join(' '));
  await session.close();
  return code;
}

// a question on the terminal itself; null with nobody there to answer it
async function askLine({ title, lines = [], options }, signal) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) return null;
  for (const l of [title, ...lines]) error(l);
  options.forEach((o, i) => error(`  ${i + 1}. ${o.label}`));
  const rl = require('node:readline/promises').createInterface({ input: process.stdin, output: process.stderr });
  try {
    const said = Number(await rl.question('> ', { signal }));
    return options[said - 1] ? options[said - 1].id : undefined;
  } catch {
    return undefined; // (Ctrl+C)
  } finally {
    rl.close();
  }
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
