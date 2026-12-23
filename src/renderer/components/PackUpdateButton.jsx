// On a modpack profile's page (both layouts): a button that shows up when a
// newer version of its pack is out. Nothing is updated until the person
// presses it and picks a version (dialogs/UpdateModpackDialog.jsx).
import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { t } from '../lib/i18n.js';
import * as actions from '../lib/actions.js';

export default function PackUpdateButton({ instance, layout }) {
  const app = useApp();
  const [latest, setLatest] = useState(null);
  const managed = instance && instance.managed;
  useEffect(() => {
    let alive = true;
    setLatest(null);
    actions.packUpdateOf(instance).then((v) => alive && setLatest(v));
    return () => {
      alive = false;
    };
  }, [instance && instance.id, managed && managed.versionId]); // eslint-disable-line react-hooks/exhaustive-deps -- not every time the profile's data is read again
  if (!latest) return null;
  const tip = t('Hay una versión nueva del modpack: {v}', { v: latest.name });
  // smaller than Jugar, next to it: Jugar stays the main button
  return (
    <button className={`pack-update-btn ${layout === 'modrinth' ? 'mr' : 'cf'}`} onClick={() => actions.updateModpack(app, instance)} data-tip={tip} aria-label={tip}>
      <span className="puc-icon">
        <Icon name="download" size={18} />
      </span>
      <span className="puc-text">
        <span className="puc-label">{t('Actualizar')}</span>
        <span className="puc-ver">{String(latest.name).split('+')[0]}</span>
      </span>
    </button>
  );
}
