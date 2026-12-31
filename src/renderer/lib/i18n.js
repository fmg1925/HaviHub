// Tiny i18n: the UI is written in Spanish; other languages map the Spanish
// source strings to translations. t('Hace {n} días', { n: 3 })
import EN from './i18n-en.js';
import PT from './i18n-pt.js';
import { mainLanguage, pick } from '../../shared/language.js';

const DICTS = { en: EN, pt: PT };
let lang = 'es';

export const LANGUAGES = [
  { id: '', name: 'Automático (sistema)' },
  { id: 'es', name: 'Español' },
  { id: 'en', name: 'English' },
  { id: 'pt', name: 'Português (Brasil)' },
];

export function setLanguage(l, systemLocale = 'es') {
  lang = mainLanguage(l, systemLocale || 'es');
  document.documentElement.lang = lang;
}

export function getLanguage() {
  return lang;
}

// how numbers and dates are written in it
export const getLocale = () => ({ es: 'es-CL', en: 'en-US', pt: 'pt-BR' })[lang] || 'en-US';

// { es, en, pt } → the one of now
export const say = (by) => pick(by, lang);

export function t(str, vars) {
  let s = str;
  if (lang !== 'es') {
    const d = DICTS[lang];
    if (d && d[str] !== undefined) s = d[str];
    // (one not in Portuguese yet: nearer in Spanish than in English)
  }
  // (a value that ends in a dot, like "9:12 p. m.", already ends the phrase it closes)
  if (vars) s = s.replace(/\{(\w+)\}(\.(?!\.))?/g, (m, k, dot = '') => (vars[k] === undefined ? m : dot && String(vars[k]).endsWith('.') ? String(vars[k]) : String(vars[k]) + dot));
  return s;
}

// A text that comes from the main process (src/shared/usertext.js): its
// template and values ({ text, vars }) when it has them, or the Spanish text.
//   tm(task.title, task.titleText)   tm(result.reason)   tm(error.message, error.i18n)
export function tm(value, text) {
  const x = text && typeof text.text === 'string' ? text : value && typeof value === 'object' && typeof value.text === 'string' ? value : null;
  if (x) return t(x.text, x.vars);
  return value === undefined || value === null ? '' : t(String(value));
}
