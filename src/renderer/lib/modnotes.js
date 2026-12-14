// Havi Hub's notes about mods (src/shared/mod-notes.json, main/modnotes.js):
// loaded once, looked up for each card
import { useEffect, useState } from 'react';
import { call } from './api.js';
import { t, getLanguage } from './i18n.js';
import { indexNotes, notesFor } from '../../shared/modnotes.js';

let index = null;
let loading = null;
const waiting = new Set();

function load() {
  if (!loading) {
    loading = call('modnotes.list')
      .then((list) => {
        index = indexNotes(list);
      })
      .catch(() => {
        index = indexNotes(null);
      })
      .finally(() => {
        for (const fn of waiting) fn(index);
      });
  }
  return loading;
}

// the notes' index, once loaded (null until then)
export function useModNotes() {
  const [idx, setIdx] = useState(index);
  useEffect(() => {
    if (index) return undefined;
    waiting.add(setIdx);
    load();
    return () => waiting.delete(setIdx);
  }, []);
  return idx;
}

// the notes of one project or installed mod, worst first
export function useNotesFor(item) {
  const idx = useModNotes();
  return idx && item ? notesFor(idx, item) : [];
}

export const NOTE_KIND = {
  malware: { icon: 'alert', label: () => t('Malware') },
  corruption: { icon: 'alert', label: () => t('Puede dañar mundos') },
  telemetry: { icon: 'eye', label: () => t('Telemetría') },
  ads: { icon: 'tag', label: () => t('Anuncios') },
  incompatible: { icon: 'xCircle', label: () => t('Incompatible') },
  cpu: { icon: 'fire', label: () => t('Usa mucho procesador') },
  memory: { icon: 'memory', label: () => t('Usa mucha memoria') },
  abandoned: { icon: 'clock', label: () => t('Abandonado') },
  needsConfig: { icon: 'sliders', label: () => t('Hay que configurarlo') },
  other: { icon: 'info', label: () => t('Aviso') },
};

// a note's text in the interface's language (Spanish, or English for any other)
export function noteText(n) {
  const lang = getLanguage();
  return (lang === 'es' ? n.text.es || n.text.en : n.text.en || n.text.es) || '';
}
