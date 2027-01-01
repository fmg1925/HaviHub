// Havi Hub's notes about mods (src/shared/mod-notes.json, main/modnotes.js)
// and the ones found on this computer, waiting to be reviewed
// (main/modreview.js): loaded once, looked up for each card
import { useEffect, useState } from 'react';
import { call, on } from './api.js';
import { t, getLanguage } from './i18n.js';
import { indexNotes, notesFor } from '../../shared/modnotes.js';

// { remote, local }: the two indexes, once loaded (null until then)
let indexes = null;
let loading = null;
const waiting = new Set();
const tell = () => {
  for (const fn of waiting) fn(indexes);
};

// the notes in review, in the shape of Havi Hub's list (keys in lower case);
// files: the ones of a file no platform knows, by the file itself (its path,
// size and date: src/main/modreview.js)
export function localIndex(mods) {
  const idx = indexNotes({
    mods: (mods || []).map((m) => ({
      name: m.name,
      match: Object.fromEntries(Object.entries(m.match || {}).map(([k, v]) => [k, (v || []).map((x) => String(x).toLowerCase())])),
      notes: (m.notes || []).filter((n) => n.status !== 'dismissed').map((n) => ({ ...n, local: true, key: m.key })),
    })),
  });
  idx.files = new Map();
  for (const m of mods || []) for (const at of m.at || []) idx.files.set(at, m.notes.filter((n) => n.status !== 'dismissed').map((n) => ({ ...n, local: true, key: m.key, mod: m.name })));
  return idx;
}

function localNotesFor(idx, item) {
  const notes = notesFor(idx, item);
  const own = (item.path && idx && idx.files && idx.files.get(`${item.path}|${item.size}|${item.mtime}`)) || [];
  return [...notes, ...own.filter((n) => !notes.some((x) => x.key === n.key && x.id === n.id))];
}

async function loadLocal() {
  const mods = await call('modreview.list').catch(() => []);
  return localIndex(mods);
}

// a newer list came from GitHub, or it has been a day (main/modnotes.js looks
// for one when it is asked, once a day at most)
const DAY = 24 * 3600 * 1000;
let askedAt = 0;
async function loadRemote() {
  askedAt = Date.now();
  const list = await call('modnotes.list').catch(() => null);
  await loading; // (it may come before the first one is in place)
  if (!list || !indexes) return;
  indexes = { ...indexes, remote: indexNotes(list) };
  tell();
}

function load() {
  if (!loading) {
    askedAt = Date.now();
    loading = Promise.all([call('modnotes.list').catch(() => null), loadLocal()]).then(([list, local]) => {
      indexes = { remote: indexNotes(list), local };
      tell();
    });
    // the notes in review change after a recorded game, or when reviewed
    on('modreview:changed', async () => {
      const local = await loadLocal();
      indexes = { ...(indexes || { remote: indexNotes(null) }), local };
      tell();
    });
    on('modnotes:changed', loadRemote);
  }
  return loading;
}

// the notes' indexes, once loaded (null until then)
export function useModNotes() {
  const [idx, setIdx] = useState(indexes);
  useEffect(() => {
    waiting.add(setIdx);
    if (indexes) {
      setIdx(indexes);
      if (Date.now() - askedAt > DAY) loadRemote();
    } else load();
    return () => waiting.delete(setIdx);
  }, []);
  return idx;
}

// the notes of one project or installed mod, worst first: Havi Hub's, then
// the ones in review of a kind Havi Hub's list doesn't already have for it
export function useNotesFor(item) {
  return notesOf(useModNotes(), item);
}

// the same, with the indexes at hand (for many items at once)
export function notesOf(idx, item) {
  if (!idx || !item) return [];
  const remote = notesFor(idx.remote, item);
  const kinds = new Set(remote.map((n) => n.kind));
  return [...remote, ...localNotesFor(idx.local, item).filter((n) => !kinds.has(n.kind))];
}

export const NOTE_KIND = {
  malware: { icon: 'alert', label: () => t('Malware') },
  corruption: { icon: 'alert', label: () => t('Puede dañar mundos') },
  telemetry: { icon: 'eye', label: () => t('Envía datos') },
  ads: { icon: 'tag', label: () => t('Anuncios') },
  incompatible: { icon: 'xCircle', label: () => t('Incompatible') },
  missingMods: { icon: 'download', label: () => t('Le faltan mods') },
  bloated: { icon: 'package', label: () => t('Modpack inflado') },
  cpu: { icon: 'fire', label: () => t('Usa mucho procesador') },
  memory: { icon: 'memory', label: () => t('Usa mucha memoria') },
  abandoned: { icon: 'clock', label: () => t('Abandonado') },
  needsConfig: { icon: 'sliders', label: () => t('Hay que configurarlo') },
  other: { icon: 'info', label: () => t('Aviso') },
};

// a note's text in the interface's language (or English, for one that isn't written in it)
export function noteText(n) {
  const lang = getLanguage();
  return (lang === 'es' ? n.text.es || n.text.en : n.text[lang] || n.text.en || n.text.es) || '';
}

// what each kind means, for whoever proposes a note (a mod or a modpack)
export const NOTE_HINT = {
  malware: () => t('Su código roba datos, descarga y abre programas o hace daño a propósito.'),
  corruption: () => t('Puede romper o borrar mundos o partidas guardadas.'),
  telemetry: () => t('Envía datos tuyos o de tu PC a un servidor.'),
  ads: () => t('Muestra publicidad en el juego o en sus menús.'),
  incompatible: () => t('El juego no abre o falla cuando también está otro mod.'),
  missingMods: () => t('Para jugarlo hay que descargar aparte mods que el modpack no trae.'),
  bloated: () => t('Trae muchos mods que no son para lo que promete, como un modpack de rendimiento lleno de adornos.'),
  cpu: () => t('Usa mucho procesador.'),
  memory: () => t('Necesita mucha memoria.'),
  abandoned: () => t('Ya no se actualiza ni se arreglan sus fallos.'),
  needsConfig: () => t('Hay que cambiar sus opciones para que funcione bien.'),
  other: () => t('Otro aviso, con un enlace que lo pruebe.'),
};
