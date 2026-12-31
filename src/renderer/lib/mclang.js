// The game's languages, for a list to choose from: those of the person's own
// language first, then the rest by name. Each says its name in Havi Hub's
// language too, so "japonés" finds 日本語.
import MC_LANGUAGES from '../../shared/mclanguages.js';
import { getLanguage, t } from './i18n.js';

export function gameLanguages(ui = getLanguage()) {
  let names = null;
  try {
    names = new Intl.DisplayNames([ui], { type: 'language', fallback: 'none' });
  } catch {
    /* only their own names */
  }
  const translated = (code) => {
    try {
      return (names && names.of(code.split('_')[0])) || '';
    } catch {
      return ''; // (one of the game's own, like the pirates')
    }
  };
  const mine = (code) => code.split('_')[0] === ui.slice(0, 2);
  const rows = MC_LANGUAGES.map(([value, name, region]) => {
    const other = translated(value);
    const same = other && name.toLowerCase().startsWith(other.toLowerCase());
    return { value, label: `${name} (${region})`, hint: other && !same ? other : undefined, find: `${name} ${region} ${other} ${value}` };
  });
  const by = new Intl.Collator(ui, { sensitivity: 'base' });
  rows.sort((a, b) => Number(mine(b.value)) - Number(mine(a.value)) || by.compare(a.hint || a.label, b.hint || b.label));
  return [{ value: '', label: t('El que elija Minecraft') }, ...rows];
}
