// The last profiles played, at hand without opening Havi Hub: in the menu of its
// icon next to the clock and, on Windows, in the one of its button on the
// taskbar (a "jump list"). Each starts as its shortcut would (launch-args.js):
// Havi Hub comes to the front, asks what it has to ask, and the game opens.
const { app } = require('electron');
const state = require('./state');
const { selfCommand } = require('./system');

const HOW_MANY = 5;

// the ones that can be played, the last played first
function recentOf(instances, n = HOW_MANY) {
  return (instances || [])
    .filter((i) => i && !i.broken && Number(i.lastLaunch) > 0)
    .sort((a, b) => Number(b.lastLaunch) - Number(a.lastLaunch))
    .slice(0, n)
    .map((i) => ({ id: i.id, name: String(i.name || i.id) }));
}

// One argument of a Windows command line (as the C runtime reads it back)
const winArg = (s) => `"${String(s).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;

function jumpList(recent, { exe, preArgs, icon, removed = [], title }) {
  // (Windows refuses the whole list if it brings back one the person took out)
  const items = recent
    .map((p) => ({ type: 'task', title: p.name.slice(0, 255), description: p.name.slice(0, 255), program: exe, args: [...preArgs, '--launch', p.id].map(winArg).join(' '), iconPath: icon, iconIndex: 0 }))
    .filter((i) => !removed.some((r) => r.args === i.args));
  return items.length ? [{ type: 'custom', name: title, items }] : [];
}

let last = '';
async function update() {
  if (state.windowless) return undefined;
  if (!state.services || !state.services.instances) return soon(); // (still opening)
  const { instances } = await state.services.instances.list();
  const recent = recentOf(instances);
  const tray = require('./tray');
  tray.setRecents(recent);
  if (process.platform !== 'win32') return undefined;
  const title = tray.words({ es: 'Jugar', en: 'Play', pt: 'Jogar' });
  const key = JSON.stringify([recent, title]);
  if (key === last) return undefined;
  last = key;
  const list = jumpList(recent, { ...selfCommand(), icon: process.execPath, removed: app.getJumpListSettings().removedItems || [], title });
  const r = app.setJumpList(list.length ? list : null);
  // (Windows told not to show what was opened lately: then there is none, and that is no error)
  if (r !== 'ok' && r !== 'customCategoryAccessDeniedError') console.error('jump list', r);
  return undefined;
}

let timer = null;
function soon() {
  clearTimeout(timer);
  timer = setTimeout(() => update().catch((e) => console.error('recents', e.message)), 1500);
  if (timer.unref) timer.unref();
}

module.exports = { soon, update, recentOf, jumpList, winArg };
