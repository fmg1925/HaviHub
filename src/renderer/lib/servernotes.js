// Havi Hub's notes about servers (src/shared/server-notes.json,
// main/modnotes.js ServerNotes): loaded once, looked up for each server
import { useEffect, useState } from 'react';
import { call } from './api.js';
import { t } from './i18n.js';
import { indexServerNotes, serverNotesFor } from '../../shared/servernotes.js';

let index = null;
let loading = null;
const waiting = new Set();

function load() {
  if (!loading) {
    loading = call('servernotes.list')
      .catch(() => null)
      .then((list) => {
        index = indexServerNotes(list);
        for (const fn of waiting) fn(index);
      });
  }
  return loading;
}

// the notes of one server ({ address } or { ip }, and the directory's { id, slug }), worst first
export function useServerNotes(server) {
  const [idx, setIdx] = useState(index);
  useEffect(() => {
    waiting.add(setIdx);
    if (index) setIdx(index);
    else load();
    return () => waiting.delete(setIdx);
  }, []);
  return idx && server ? serverNotesFor(idx, server) : [];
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
  privacy: () => t('Pide datos personales: correo, teléfono, cuenta de Discord vinculada…'),
  noAuth: () => t('No comprueba las cuentas premium: cualquiera puede entrar con tu nombre.'),
  cheating: () => t('No tiene un anticheat que funcione: hay muchos jugadores con trampas.'),
  moderation: () => t('Moderación abusiva o inexistente.'),
  ads: () => t('Publicidad en el chat, carteles o pantallas que no se pueden quitar.'),
  needsMod: () => t('Para entrar hace falta su propio mod o cliente.'),
  closed: () => t('Cerró o ya no responde.'),
  other: () => t('Otro aviso, con su fuente.'),
};
