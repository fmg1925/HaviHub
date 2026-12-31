// A pack dropped on the game's window (its packs screen says "drag and drop
// files into this window"). In the sandbox the game can't read it where it is
// (Descargas, the desktop…) and says it isn't a pack. It writes the path in
// its log, so Havi Hub offers to put it in the profile.
//
// The log is the game's, and a mod can write what it wants there: nothing is
// copied without the person's click on the whole path, only a .zip that is a
// resource pack is offered, only from this computer (reading a network path
// on Windows would send the person's sign-in to it), and never more than one
// question at a time.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zip = require('../util/zip');
const { UserError } = require('../../shared/usertext');
const state = require('./state');
const { emit } = require('./events');
const { headsUp } = require('./headsup');

// "[12:00:00] [Render thread/WARN]: Path <path> does not seem like pack"
// (Forge: "[…] [Render thread/WARN] [net.minecraft…/]: …")
const LINE = /^\[[^\]]{1,40}\] \[[^\]]{1,80}\/WARN\](?: \[[^\]]{0,200}\])?: (?:Path (.{1,1000}) does not seem like pack|Failed to check (.{1,1000}) for packs)$/;
function droppedPath(line, platform = process.platform) {
  const m = LINE.exec(String(line).slice(0, 2500));
  const file = m && (m[1] || m[2]);
  // (a path to show and to open: no control or right-to-left characters in it)
  if (!file || /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(file)) return '';
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (platform === 'win32' ? !/^[A-Za-z]:\\[^:]*$/.test(file) : !file.startsWith('/') || /^\/(proc|sys|dev)\//.test(file)) return '';
  return p.normalize(file) === file ? file : '';
}

// what was dropped: 'resourcepack', 'datapack', 'folder' (a pack not in a
// .zip), or '' (not a pack: the game's own message is right)
async function kindOf(file) {
  const st = await fsp.stat(file).catch(() => null);
  if (!st) return '';
  if (st.isDirectory()) return (await fsp.stat(path.join(file, 'pack.mcmeta')).catch(() => null)) ? 'folder' : '';
  if (!st.isFile() || !/\.zip$/i.test(file)) return '';
  const list = await zip.listEntries(file).catch(() => []);
  if (!list.includes('pack.mcmeta')) return '';
  if (list.some((n) => n.startsWith('assets/'))) return 'resourcepack';
  return list.some((n) => n.startsWith('data/')) ? 'datapack' : '';
}

let asking = null; // { req, id, file, kind }
const answered = new Map(); // "profile|path" -> when it was asked
const AGAIN = 10 * 60 * 1000;

async function onLines(id, lines) {
  if (asking) return;
  // (a server's reason to disconnect goes in the log as it comes, line breaks included)
  if (lines.some((l) => l.includes('isconnect'))) return;
  for (const l of lines) {
    if (!l.includes(' pack')) continue;
    const file = droppedPath(l);
    if (!file) continue;
    const key = `${id}|${file}`;
    if (Date.now() - (answered.get(key) || 0) < AGAIN) continue;
    const mine = { req: crypto.randomBytes(8).toString('hex'), id, file, kind: '' };
    asking = mine;
    try {
      mine.kind = await kindOf(file);
      if (!mine.kind) continue;
      if (answered.size > 200) answered.clear();
      answered.set(key, Date.now());
      const inst = await state.services.instances.get(id);
      setTimeout(() => {
        if (asking === mine) asking = null;
      }, AGAIN).unref();
      emit('game:dropped', { req: mine.req, profile: id, name: inst.name, file, kind: mine.kind });
      const name = path.basename(file);
      headsUp((say) => ({
        title: say({ es: `El juego no puede leer ${name}`, en: `The game can't read ${name}`, pt: `O jogo não consegue ler ${name}` }),
        body: say({ es: 'Haz clic para agregarlo al perfil desde Havi Hub.', en: 'Click to add it to the profile from Havi Hub.', pt: 'Clique para adicionar ao perfil pelo Havi Hub.' }),
      }));
      return;
    } catch (e) {
      console.error('dropped on the game', e.message);
      mine.kind = '';
    } finally {
      if (!mine.kind && asking === mine) asking = null;
    }
  }
}

// The person's answer: the pack is copied to the profile, or nothing
async function answer(req, yes) {
  const q = asking;
  if (!q || q.req !== req) return false;
  asking = null;
  if (!yes || q.kind !== 'resourcepack') return false;
  if ((await kindOf(q.file)) !== 'resourcepack') return false;
  const { added, left } = await state.services.content.addFiles(q.id, 'resourcepacks', [q.file]);
  if (!added.length && left.length) throw new UserError(left[0].i18n ? left[0].i18n.text : left[0].message, left[0].i18n && left[0].i18n.vars);
  return added.length > 0;
}

module.exports = { onLines, answer, droppedPath, kindOf };
