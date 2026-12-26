// Havi Hub in the terminal: dist/cli.js, run in Node mode by "havihub cli"
// (src/main/app/light.js).
const { takeStartEnv } = require('../main/app/light');

takeStartEnv(process.env); // first: nothing started from here may inherit it

const text = require('./text');
const { languageNow } = require('./place');
const { COMMANDS } = require('./commands');

const { t, clean, pad, paint } = text;

function help() {
  const list = COMMANDS.filter((c) => !c.shellOnly);
  const uses = list.map((c) => (c.arg ? `${c.name} [${t('perfil')}]` : c.name));
  const n = Math.max(...uses.map(text.width)) + 2;
  return [t('Uso: havihub cli [comando]'), '', ...list.map((c, i) => `  ${paint('accent', pad(uses[i], n))}${c.summary()}`)].join('\n');
}

async function main(args) {
  text.setLanguage(languageNow());
  text.setColors(text.wantsColors(process.env, process.stdout));
  const [name] = args;
  if (!name || ['help', '--help', '-h'].includes(name)) {
    console.log(help());
    return 0;
  }
  console.error(t('No existe el comando "{name}". Los que hay: havihub cli help', { name: clean(name) }));
  return 2;
}

main(process.argv.slice(2)).then((code) => (process.exitCode = code));
