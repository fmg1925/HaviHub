// Where Havi Hub's settings are, known before anything of it is loaded, and
// the language to speak until then. Only read: the settings are written by
// their owner (src/main/app/owner.js).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mainLanguage } = require('../shared/language');

const configHome = (env = process.env) => env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), '.config');
const settingsDir = (env = process.env) => env.HAVIHUB_USER_DATA || path.join(configHome(env), 'havihub');

const systemLanguage = (env = process.env) => String(env.LC_ALL || env.LC_MESSAGES || env.LANG || '');

function languageNow(env = process.env) {
  let own = '';
  try {
    own = JSON.parse(fs.readFileSync(path.join(settingsDir(env), 'config.json'), 'utf8')).language || '';
  } catch {
    /* none yet, or damaged: the system's */
  }
  return mainLanguage(own === 'auto' ? '' : own, systemLanguage(env));
}

module.exports = { configHome, settingsDir, systemLanguage, languageNow };
