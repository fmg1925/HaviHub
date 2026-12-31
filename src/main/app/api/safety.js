// A profile's history and its safety: points to go back to (history.js), the
// check of its mods before playing (security.js), what its games did
// (activity.js), the sites its games asked for (app/firewall.js), the tests
// Havi Hub runs by itself (app/lab.js), a profile made from a server
// (serverprofile.js) and profiles passed over the local network (app/lan.js)
const { need } = require('../services');
const { emit } = require('../events');
const { UserError, tr, textOf } = require('../../../shared/usertext');
const firewall = require('../firewall');
const gamedrops = require('../gamedrops');
const lan = require('../lan');
const path = require('node:path');
const { app, shell } = require('electron');
const { saveDialog } = require('../helpers');
const zip = require('../../util/zip');
const { buildExport } = require('../../listexport');
const state = require('../state');

const str = (v, n = 256) => String(v == null ? '' : v).slice(0, n);
const POINT = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;
const point = (p) => {
  const s = str(p, 64);
  if (!POINT.test(s)) throw new UserError('Ese punto del historial ya no existe.');
  return s;
};

module.exports = {
  // ---- notes about mods found here, waiting to be reviewed (modreview.js)
  // (with a profile: only the mods it has)
  'modreview.list': async (all, profileId) => need('modreview').list({ all: all === true, profileId: profileId ? str(profileId) : null }),
  'modreview.setStatus': async (key, id, status) => {
    const r = await need('modreview').setStatus(str(key), id ? str(id) : null, str(status, 16));
    emit('modreview:changed', {});
    return r;
  },
  'modreview.clear': async () => {
    await need('modreview').clear();
    emit('modreview:changed', {});
  },
  // a note the person wrote about a mod or modpack, kept with the others
  'modreview.add': async (item, note) => {
    const r = await need('modreview').add(item && typeof item === 'object' ? item : {}, note && typeof note === 'object' ? note : {});
    if (!r) throw new UserError('No se pudo guardar el aviso.');
    emit('modreview:changed', {});
    return r;
  },
  'modreview.remove': async (key, id) => {
    const r = await need('modreview').remove(str(key), str(id, 64));
    emit('modreview:changed', {});
    return r;
  },
  // ---- notes about servers the person wrote (serverreview.js)
  'serverreview.list': async () => need('serverreview').list(),
  'serverreview.add': async (server, note) => {
    const r = await need('serverreview').add(server && typeof server === 'object' ? server : {}, note && typeof note === 'object' ? note : {});
    if (!r) throw new UserError('No se pudo guardar el aviso.');
    emit('serverreview:changed', {});
    return r;
  },
  'serverreview.setStatus': async (key, id, status) => {
    const r = await need('serverreview').setStatus(str(key), str(id, 64), str(status, 16));
    emit('serverreview:changed', {});
    return r;
  },
  'serverreview.remove': async (key, id) => {
    const r = await need('serverreview').remove(str(key), str(id, 64));
    emit('serverreview:changed', {});
    return r;
  },
  'serverreview.entry': async (key) => {
    const e = await need('serverreview').entry(str(key));
    if (!e) throw new UserError('Ese servidor ya no tiene avisos.');
    return JSON.stringify(e, null, 2);
  },
  // ---- everything for Havi Hub's lists, in one zip (listexport.js); gives its path
  'lists.export': async () => {
    const dest = await saveDialog({ defaultPath: path.join(app.getPath('downloads'), `havihub-avisos-${new Date().toISOString().slice(0, 10)}.zip`), filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (!dest) return '';
    const s = (name) => (state.services && state.services[name]) || null;
    await need('tasks').run(tr('Exportando los datos para las listas de avisos'), { kind: 'export', cancelable: false }, async (task) => {
      const files = await buildExport({ instances: s('instances'), content: s('content'), activity: s('activity'), jarinfo: s('jarinfo'), modreview: s('modreview'), serverreview: s('serverreview') }, { task });
      await zip.writeZip(dest, files);
    });
    shell.showItemInFolder(dest);
    return dest;
  },
  // a mod's entry for Havi Hub's list (shared/mod-notes.json), as text
  // (propose: only what can be proposed on GitHub)
  'modreview.entry': async (key, propose) => {
    const e = await need('modreview').entry(str(key), { propose: propose === true });
    if (!e) throw new UserError('Ese mod ya no tiene avisos en revisión.');
    return JSON.stringify(e, null, 2);
  },
  // ---- history
  'history.list': async (id) => need('history').list(str(id)),
  'history.preview': async (id, p) => need('history').preview(str(id), point(p)),
  'history.save': async (id, label) => {
    const r = await need('history').snapshot(str(id), { reason: 'manual', label: str(label, 80), force: true });
    emit('history:changed', { id: str(id) });
    return r;
  },
  // the profile before a round of updates (lib/updates.js, once for all of them)
  'history.beforeUpdate': async (id) => {
    await need('history').snapshot(str(id), { reason: 'update' });
    emit('history:changed', { id: str(id) });
  },
  'history.rename': async (id, p, label) => need('history').rename(str(id), point(p), str(label, 80)),
  'history.remove': async (id, p) => {
    await need('history').remove(str(id), point(p));
    // the copies only that point had
    need('history').gc().catch(() => {});
    emit('history:changed', { id: str(id) });
    return true;
  },
  'history.restore': async (id, p) => {
    const r = await need('history').restore(str(id), point(p));
    emit('content:changed', { instanceId: str(id) });
    emit('history:changed', { id: str(id) });
    return r;
  },
  'history.clear': async (id) => {
    await need('history').clear(str(id));
    emit('history:changed', { id: str(id) });
    return true;
  },
  'history.size': async () => need('history').size(),

  // ---- the check before playing, and the mods no platform knows
  'security.check': async (id) => need('security').check(str(id)),
  'security.accept': async (id, sha1s) => {
    await need('security').accept(str(id), (Array.isArray(sha1s) ? sha1s : []).slice(0, 2000));
    return true;
  },
  'security.unknown': async (id) => need('security').unknownFiles(str(id)),

  // ---- what the games did
  'activity.enabled': async (id) => need('activity').enabled(str(id)),
  'activity.setEnabled': async (id, on) => {
    await need('activity').setEnabled(str(id), on === true);
    return on === true;
  },
  'activity.list': async (id) => need('activity').list(str(id)),
  'activity.clear': async (id) => {
    await need('activity').clear(str(id));
    return true;
  },

  // ---- a pack dropped on the game's window (../gamedrops.js)
  'gamedrops.answer': async (req, yes) => gamedrops.answer(str(req, 32), yes === true),

  // ---- the firewall (Linux, network "Solo servidores y LAN")
  'firewall.answer': async (req, decision) => firewall.answer(str(req, 32), str(decision, 8)),
  'firewall.report': async (id) => firewall.report(str(id)),
  'firewall.setAllowed': async (id, host, on) => firewall.setAllowed(str(id), str(host), on === true),

  // ---- tests Havi Hub runs by itself
  'lab.status': async () => need('lab').status(),
  // kind: 'bisect' (opts.test: 'menu' | 'world'), 'fpsCost' (opts.files), 'javaTune'
  'lab.start': async (kind, id, opts = {}) => need('lab').start(str(kind, 16), str(id), opts && typeof opts === 'object' ? opts : {}),
  'lab.cancel': async () => need('lab').cancel(),
  'lab.dismiss': async () => need('lab').dismiss(),
  'lab.applyJava': async (id, cfg) => need('lab').applyJava(str(id), cfg && typeof cfg === 'object' ? cfg : {}),
  // the crash's mod, turned off (its file renamed to .disabled)
  'lab.disableMod': async (id, file) => {
    id = str(id);
    const f = str(file, 512);
    if (!/\.jar$/i.test(f) || /[\\/]/.test(f)) throw new UserError('Ese mod ya no está.');
    if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes.');
    await need('content').setEnabled(id, 'mods', f, false);
    emit('content:changed', { instanceId: id, kind: 'mods' });
    return true;
  },

  // ---- a profile for a modded server
  'servers.planProfile': async (address) => {
    const a = str(address, 300).trim();
    if (!a) throw new UserError('Escribe la dirección del servidor.');
    const { plan } = require('../../serverprofile');
    return plan(a, { modrinth: require('../../platforms/modrinth').modrinth, curseforge: require('../../platforms/curseforge').curseforge, meta: need('meta') });
  },
  // plan: what planProfile returned, with the mods the person kept
  'servers.makeProfile': async (p = {}) => {
    const mc = str(p.mcVersion, 32);
    const loader = ['forge', 'neoforge', 'fabric', 'quilt'].includes(p.loader) ? p.loader : null;
    const loaderVersion = str(p.loaderVersion, 64);
    // (both come from the server's own answer)
    const plain = (v) => /^[0-9A-Za-z.+_-]{1,64}$/.test(v) && !v.includes('..');
    if (!loader || !plain(mc) || (loaderVersion && !plain(loaderVersion))) throw new UserError('No se sabe qué versión usa este servidor.');
    const name = str(p.name, 64).trim() || 'Servidor con mods'; // (never its address: see profileName)
    const id = await need('instances').create({ name, mcVersion: mc, loader, loaderVersion });
    // the server in the profile's list (servers.dat), to join it from the game
    if (p.address) {
      try {
        await need('worlds').addServer(id, { name, ip: str(p.address, 300) });
      } catch {
        /* the list is a convenience */
      }
    }
    emit('instances:changed', {});
    const mods = (Array.isArray(p.mods) ? p.mods : []).filter((m) => m && m.source && m.projectId && m.versionId).slice(0, 500);
    const failed = [];
    const blocked = []; // to fetch from CurseForge's own page
    for (const m of mods) {
      try {
        const r = await need('platforms').install({ source: m.source === 'curseforge' ? 'curseforge' : 'modrinth', projectId: str(m.projectId, 64), versionId: str(m.versionId, 64), instanceId: id, type: 'mod', title: str(m.title, 128) });
        failed.push(...r.failed);
        blocked.push(...r.blocked);
      } catch (e) {
        failed.push({ title: str(m.title, 128), reason: textOf(e) });
      }
    }
    emit('content:changed', { instanceId: id, kind: 'mods' });
    return { id, failed, blocked };
  },

  // ---- passing a profile over the local network
  'lan.share': async (id, opts = {}) => lan.startShare(str(id), { includeWorlds: Boolean(opts && opts.includeWorlds) }),
  'lan.stopShare': async () => lan.stopShare(),
  'lan.shareStatus': async () => lan.shareStatus(),
  'lan.listen': async () => lan.listen(),
  'lan.refresh': async () => lan.refresh(),
  'lan.stopListening': async () => lan.stopListening(),
  // (asked every 2 s while the dialog is open: it goes on listening)
  'lan.found': async () => lan.listen(),
  'lan.receive': async (key, code) => lan.receive(str(key, 32), str(code, 8)),
  'lan.cancelReceive': async () => lan.cancelReceive(),
  'lan.discard': async (file) => lan.discard(str(file, 1024)),

  // ---- worlds opened to LAN nearby, on every network (lanworlds.js)
  'lanworlds.watch': async () => require('../lanworlds').watch(),
  'lanworlds.unwatch': async () => require('../lanworlds').unwatch(),
  'lanworlds.networks': async () => require('../../netkinds').networks().map(({ kind, label, address }) => ({ kind, label, address })),
  // the first of these addresses that answers (a friend's world: on which of their networks it is reachable)
  'game.reachable': async (addresses, port) => {
    const list = (Array.isArray(addresses) ? addresses : []).slice(0, 8).map((a) => str(a, 64));
    const p = Number(port);
    if (!(p > 0 && p < 65536)) return '';
    const net = require('node:net');
    const tryOne = (host) =>
      new Promise((resolve) => {
        const s = net.connect({ host, port: p, timeout: 1500 });
        const done = (ok) => {
          s.destroy();
          resolve(ok ? host : '');
        };
        s.once('connect', () => done(true));
        s.once('timeout', () => done(false));
        s.once('error', () => done(false));
      });
    const found = await Promise.all(list.map(tryOne));
    return found.find(Boolean) || '';
  },
  // what Discord said and the page has to ask about: { join, asks }, taken once
  'discord.takePending': async () => require('../discord-presence').takePending(),
  // a friend asked on Discord to join this game: yes or no
  'discord.answerJoin': async (userId, accept) => require('../discord-presence').answerJoin(str(userId, 24), Boolean(accept)),
  // where an open game is now: { where, reach, net } (../lanworlds.js)
  'game.where': async (id) => {
    const svc = state.services && state.services.gamestate;
    const where = svc ? svc.get(str(id)) : null;
    return require('../lanworlds').seen(where);
  },
};
