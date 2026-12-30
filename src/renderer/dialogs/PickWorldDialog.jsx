// Which world a data pack goes in, when it was added from somewhere that
// doesn't say. Resolves the world's folder, or null.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Select } from '../components/ui.jsx';
import { t } from '../lib/i18n.js';

export default function PickWorldDialog({ worlds, name, onResolve }) {
  const [world, setWorld] = useState(worlds[0].folder);
  return (
    <Modal
      title={t('¿En qué mundo va {name}?', { name })}
      icon="globe"
      width={460}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" autoFocus onClick={() => onResolve(world)}>
            {t('Agregar')}
          </Button>
        </>
      }
    >
      <p className="muted">{t('Un data pack va dentro de un mundo.')}</p>
      <Select value={world} onChange={setWorld} options={worlds.map((w) => ({ value: w.folder, label: w.levelName || w.folder }))} />
    </Modal>
  );
}
