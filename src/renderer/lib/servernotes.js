// Havi Hub's notes about servers (src/shared/server-notes.json,
// main/modnotes.js ServerNotes) and the ones the person wrote
// (main/serverreview.js): loaded once, looked up for each server
import { useEffect, useState } from 'react';
import { call, on } from './api.js';
import { t } from './i18n.js';
import { indexServerNotes, serverNotesFor } from '../../shared/servernotes.js';

// { remote, local }: the two indexes, once loaded (null until then)
let index = null;
let loading = null;
const waiting = new Set();
const tell = () => {
  for (const fn of waiting) fn(index);
};

// the person's notes, in the shape of Havi Hub's list (mine: written here)
async function loadLocal() {
  const servers = await call('serverreview.list').catch(() => []);
  return indexServerNotes({ servers: (servers || []).map((s) => ({ ...s, notes: (s.notes || []).map((n) => ({ ...n, local: true, mine: true, key: s.key })) })) });
}

// a newer list came from GitHub, or it has been a day (main/modnotes.js looks
// for one when it is asked, once a day at most)
const DAY = 24 * 3600 * 1000;
let askedAt = 0;
async function loadRemote() {
  askedAt = Date.now();
  const list = await call('servernotes.list').catch(() => null);
  await loading; // (it may come before the first one is in place)
  if (!list || !index) return;
  index = { ...index, remote: indexServerNotes(list) };
  tell();
}

function load() {
  if (!loading) {
    askedAt = Date.now();
    loading = Promise.all([call('servernotes.list').catch(() => null), loadLocal()]).then(([list, local]) => {
      index = { remote: indexServerNotes(list), local };
      tell();
    });
    on('serverreview:changed', async () => {
      const local = await loadLocal();
      index = { ...(index || { remote: indexServerNotes(null) }), local };
      tell();
    });
    on('servernotes:changed', loadRemote);
  }
  return loading;
}

// the notes of one server ({ address } or { ip }, and the directory's { id,
// slug }), worst first: Havi Hub's (and what the server says of itself),
// then the person's of a kind those don't already have
export function serverNotesOf(idx, server) {
  if (!idx || !server) return [];
  const remote = serverNotesFor(idx.remote, server);
  const kinds = new Set(remote.map((n) => n.kind));
  return [...remote, ...serverNotesFor(idx.local, server).filter((n) => n.mine && !kinds.has(n.kind))];
}

export function useServerNotes(server) {
  const [idx, setIdx] = useState(index);
  useEffect(() => {
    waiting.add(setIdx);
    if (index) {
      setIdx(index);
      if (Date.now() - askedAt > DAY) loadRemote();
    } else load();
    return () => waiting.delete(setIdx);
  }, []);
  return serverNotesOf(idx, server);
}

export const SERVER_NOTE_KIND = {
  scam: { icon: 'alert', label: () => t('Estafa') },
  payToWin: { icon: 'zap', label: () => t('Pagar para ganar') },
  gambling: { icon: 'box', label: () => t('Apuestas') },
  privacy: { icon: 'eye', label: () => t('Pide tus datos') },
  noAuth: { icon: 'id', label: () => t('No verifica cuentas') },
  cheating: { icon: 'shield', label: () => t('Muchos tramposos') },
  moderation: { icon: 'users', label: () => t('Mala moderación') },
  ads: { icon: 'tag', label: () => t('Anuncios') },
  needsMod: { icon: 'puzzle', label: () => t('Necesita un mod') },
  closed: { icon: 'clock', label: () => t('Cerrado') },
  other: { icon: 'info', label: () => t('Aviso') },
};

// what each kind means, for whoever proposes a note
export const SERVER_NOTE_HINT = {
  scam: () => t('Roba cuentas o dinero, pide contraseñas o que instales programas.'),
  payToWin: () => t('Vende ventajas de juego: rangos con kits, armas, vida, dinero del juego.'),
  gambling: () => t('Cajas o ruletas de premios que se compran con dinero real.'),
  privacy: () => t('Pide datos personales: correo, teléfono, tu Discord…'),
  noAuth: () => t('No comprueba las cuentas premium: cualquiera puede entrar con tu nombre.'),
  cheating: () => t('Sin un anticheat que funcione: hay muchos tramposos.'),
  moderation: () => t('Los moderadores abusan o no hay ninguno.'),
  ads: () => t('Publicidad en el chat, carteles o pantallas que no se pueden quitar.'),
  needsMod: () => t('Para entrar hay que instalar su propio mod o programa.'),
  closed: () => t('Cerró o ya no responde.'),
  other: () => t('Otro aviso, con un enlace que lo pruebe.'),
};
