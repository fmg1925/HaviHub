// The look at a profile's mods before any of its games starts: playing, a
// benchmark or one of Havi Hub's own tests (src/main/security.js). It never
// ends in silence: what it finds, that it is taking long, or that it couldn't
// be done is said, and the person decides.
import { call } from './api.js';

// how long it goes on without a word, and again after "Esperar"
const SOON = 10000;
const LATER = 30000;

const dialogs = {
  found: () => import('../dialogs/ModCheckDialog.jsx'),
  pending: () => import('../dialogs/ModCheckPendingDialog.jsx'),
};

export const anythingFound = (f) => Boolean(f && [f.changed, f.mismatch, f.since, f.suspicious, f.session].some((l) => l && l.length));

// app: { openDialog, navigate }. Gives true when the game can start.
// (ask, load, soon, later: for the tests)
export async function checkMods(app, { id, name }, { ask = call, load = dialogs, soon = SOON, later = LATER } = {}) {
  const check = ask('security.check', id).then(
    (found) => ({ found }),
    (error) => ({ error: error || new Error('?') }),
  );
  let r = null;
  for (let ms = soon; !r; ms = later) {
    let timer;
    r = await Promise.race([check, new Promise((resolve) => (timer = setTimeout(() => resolve(null), ms)))]);
    clearTimeout(timer);
    if (r) break;
    const { default: Pending } = await load.pending();
    // (it closes by itself when the check ends, with what it gave)
    const answer = await app.openDialog(Pending, { name, check });
    if (answer === 'play') return true;
    if (answer !== 'wait') r = answer;
    if (!answer) return false;
  }
  if (r.error) {
    const { default: Pending } = await load.pending();
    return (await app.openDialog(Pending, { name, error: r.error })) === 'play';
  }
  const { found } = r;
  if (!anythingFound(found)) return true;
  const { default: Found } = await load.found();
  const answer = await app.openDialog(Found, { name, found });
  if (answer === 'history') app.navigate({ page: 'instance', id, tab: 'history' });
  if (answer !== 'play') return false;
  await ask('security.accept', id, [...found.changed, ...found.mismatch, ...found.since, ...found.suspicious, ...found.session].map((m) => m.sha1)).catch(() => {});
  return true;
}
