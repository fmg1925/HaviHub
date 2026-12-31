// "havihub cli": Havi Hub in the terminal (src/cli). It needs no browser, so
// the process that Electron has just started replaces itself, before anything
// else is loaded, with the same program in Node mode running dist/cli.js.
// Nothing of Chromium stays in memory, and the terminal's keyboard goes with
// it. The variables that make the change are taken out again on the other side
// (takeStartEnv): the engine and the games are started from there, and with
// ELECTRON_RUN_AS_NODE another copy of Havi Hub would open as plain Node.

const RESUME = 'HAVIHUB_CLI_RESUME'; // what a terminal that gave its place was doing (src/cli/session.js)
const ADDED = 'HAVIHUB_CLI_SET'; // which of WANTED were added here, not by the person
// Node's own requests, as Electron makes them: with the system's certificates and proxy variables
const WANTED = { NODE_USE_SYSTEM_CA: '1', NODE_USE_ENV_PROXY: '1' };

// what follows "cli", or null when this start is for something else. dev: run
// from the repository ("electron . cli"), where the app's own path comes first
function cliArgs(argv, { dev = false } = {}) {
  const rest = argv.slice(1);
  const next = () => {
    while (rest.length && rest[0].startsWith('-')) {
      if (rest[0] === '--launch') return undefined; // (its profile may be called "cli")
      rest.shift();
    }
    return rest.shift();
  };
  if (dev && next() === undefined) return null;
  return next() === 'cli' ? rest : null;
}

// Does not return: this process becomes the terminal's
function switchToLight(args, { execve = process.execve, execPath = process.execPath, env = process.env, script, resume = null, input = resume ? process.stdin : null }) {
  const added = Object.keys(WANTED).filter((k) => env[k] === undefined);
  const next = { ...env, ELECTRON_RUN_AS_NODE: '1', [ADDED]: added.join(',') };
  for (const k of added) next[k] = WANTED[k];
  if (resume) next[RESUME] = JSON.stringify(resume);
  // (in the middle of a question: the next program would take that keyboard for the usual one)
  if (input && input.isRaw) input.setRawMode(false);
  execve.call(process, execPath, [execPath, script, ...args], next);
}

function takeStartEnv(env) {
  let resume = null;
  try {
    resume = JSON.parse(env[RESUME] || 'null');
  } catch {
    /* starts afresh */
  }
  for (const k of String(env[ADDED] || '').split(',')) if (k in WANTED) delete env[k];
  for (const k of ['ELECTRON_RUN_AS_NODE', ADDED, RESUME]) delete env[k];
  return { resume };
}

module.exports = { cliArgs, switchToLight, takeStartEnv };
