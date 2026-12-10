// On a modpack profile's page (both layouts): a button that shows up when a
// newer version of its pack is out. Nothing is updated until the person
// presses it and picks a version (dialogs/UpdateModpackDialog.jsx).
import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Button } from './ui.jsx';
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
  }, [instance && instance.id, managed && managed.versionId]);
  if (!latest) return null;
  const tip = t('Hay una versión nueva del modpack: {v}', { v: latest.name });
  if (layout === 'modrinth') {
    return (
      <button className="mr-btn lg pack-update-btn" onClick={() => actions.updateModpack(app, instance)} data-tip={tip}>
        <Icon name="download" size={20} />
        {t('Actualizar modpack')}
      </button>
    );
  }
  return (
    <Button variant="secondary" size="lg" icon="download" className="pack-update-btn" onClick={() => actions.updateModpack(app, instance)} data-tip={tip}>
      {t('Actualizar modpack')}
    </Button>
  );
}
