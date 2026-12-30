// What Havi Hub keeps of a profile outside of it goes by the name of its
// folder: its worlds' restore points, its history and what its sandbox was
// allowed. With Prism Launcher's profiles in the place of Havi Hub's own
// (sharing.js), two different profiles can have one name: the points of one
// would show in the other, and go with it when it is deleted. So the names
// belong to the profiles in use, and what is of the others waits aside, with
// "@havi" or "@prism" after its name.
const path = require('node:path');
const { exists, listDir } = require('../util/fsx');
const { renameOver } = require('../util/gamefs');
const { keyOf } = require('./worldpoints');

const ASIDE = /@(?:havi|prism)$/;
const folders = (dataDir) => [
  { dir: path.join(dataDir, 'havihub-worlds'), key: (id) => keyOf(String(id)) },
  { dir: path.join(dataDir, 'havihub-history', 'profiles'), key: (id) => String(id) },
];
// (never over something that is there)
async function rename(dir, from, to) {
  if (from === to || !(await exists(path.join(dir, from))) || (await exists(path.join(dir, to)))) return;
  await renameOver(path.join(dir, from), path.join(dir, to)).catch((e) => console.error('kept of the profile', e.message));
}

// the sandbox's settings that go by profile
const BY_PROFILE = ['allow', 'ack', 'netProfile', 'netAllow', 'netSeen'];
const pickSandbox = (s) => ({ off: s.off || [], ...Object.fromEntries(BY_PROFILE.map((k) => [k, s[k] || {}])) });
// The profiles in use change: from `before` ('havi' | 'prism') to the other ones
async function change({ dataDir, appConfig }, before) {
  const after = before === 'havi' ? 'prism' : 'havi';
  for (const { dir } of folders(dataDir)) {
    const names = (await listDir(dir)).filter((e) => e.isDirectory()).map((e) => e.name);
    for (const n of names) if (!ASIDE.test(n)) await rename(dir, n, `${n}@${before}`);
    for (const n of names) if (n.endsWith(`@${after}`)) await rename(dir, n, n.replace(ASIDE, ''));
  }
  const cfg = appConfig.get();
  const sandbox = cfg.sandbox || {};
  const aside = (cfg.sharedInstances || {}).aside || {};
  await appConfig.replaceKey('sandbox', { ...sandbox, ...pickSandbox(aside[after] || {}) });
  await appConfig.replaceKey('sharedInstances', { ...cfg.sharedInstances, names: after, aside: { [before]: pickSandbox(sandbox) } });
}

// One profile went from the ones aside ('havi' | 'prism') to the ones in use, as `to`
async function follow({ dataDir, appConfig }, side, from, to) {
  for (const { dir, key } of folders(dataDir)) await rename(dir, `${key(from)}@${side}`, key(to));
  const cfg = appConfig.get();
  const mine = ((cfg.sharedInstances || {}).aside || {})[side];
  if (!mine) return;
  const sandbox = { ...(cfg.sandbox || {}) };
  if ((mine.off || []).includes(from)) sandbox.off = [...(sandbox.off || []).filter((x) => x !== to), to];
  for (const k of BY_PROFILE) if (Object.hasOwn(mine[k] || {}, from)) sandbox[k] = { ...(sandbox[k] || {}), [to]: mine[k][from] };
  await appConfig.replaceKey('sandbox', sandbox);
}

module.exports = { change, follow };
