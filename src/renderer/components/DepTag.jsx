// A small mark beside a mod: "Dependencia" when other mods turned on need it
// (the tip says which), "Sin usar" when Havi Hub installed it for another
// and nothing needs it anymore; beside a resource pack or shader, "En todos"
// when it is in every profile.
import Icon from './Icon.jsx';
import { t } from '../lib/i18n.js';

export const namesList = (names, max = 4) => (names.length > max ? t('{list} y {n} más', { list: names.slice(0, max).join(', '), n: names.length - max }) : names.join(', '));

export default function DepTag({ item }) {
  if (!item) return null;
  if (item.shared) {
    return (
      <span className="dep-tag shared" data-tip={t('Está en todos tus perfiles, sin ocupar espacio extra.')}>
        <Icon name="layers" size={12} />
        <span className="badge-text">{t('En todos')}</span>
      </span>
    );
  }
  if (item.isDir) return null;
  if (item.unused) {
    const tip = item.autoFor && item.autoFor.length ? t('Se instaló sola para {list}. Ningún mod activado la necesita ahora: puedes quitarla.', { list: namesList(item.autoFor) }) : t('Ningún mod activado la necesita ahora: puedes quitarla.');
    return (
      <span className="dep-tag unused" data-tip={tip}>
        <Icon name="link" size={12} />
        <span className="badge-text">{t('Sin usar')}</span>
      </span>
    );
  }
  if (item.requiredBy && item.requiredBy.length) {
    return (
      <span className="dep-tag" data-tip={t('La necesita: {list}', { list: namesList(item.requiredBy) })}>
        <Icon name="link" size={12} />
        <span className="badge-text">{t('Dependencia')}</span>
      </span>
    );
  }
  return null;
}
