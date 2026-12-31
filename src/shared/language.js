// Havi Hub's languages: Spanish (the one it is written in), English and
// Portuguese. Whoever hasn't chosen one gets their computer's, or English.
const LANGS = ['es', 'en']; // (pt: once the page's texts are in it)

function mainLanguage(chosen, systemLocale) {
  if (LANGS.includes(chosen)) return chosen;
  const own = String(systemLocale || '').toLowerCase().slice(0, 2);
  return LANGS.includes(own) ? own : 'en';
}

// { es, en, pt } → the one for that language (one not translated yet: English)
const pick = (by, lang) => by[lang] || by.en || by.es || '';

module.exports = { LANGS, mainLanguage, pick };
