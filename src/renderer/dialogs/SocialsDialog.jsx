// Whether Havikun's channels on the Home page load on their own, asked once to
// whoever updated from a version that didn't ask yet (a new installation gets
// "only when opened" from the first-start welcome). Until then, nothing loads.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import { SocialChoice } from '../components/SocialChoice.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';

export default function SocialsDialog({ onResolve }) {
  const [choice, setChoice] = useState(true);
  return (
    <Modal
      title={t('Las redes de Havikun en Inicio')}
      icon="shield"
      width={640}
      closeOnBackdrop={false}
      onClose={null}
      className="close-behavior socials-ask"
      footer={
        <>
          <span className="muted small cb-note">{t('Puedes cambiarlo en Ajustes → Privacidad.')}</span>
          <Button variant="primary" onClick={() => onResolve(choice)}>
            {t('Guardar')}
          </Button>
        </>
      }
    >
      <p className="socials-ask-lead">{t('Havikun hace Havi Hub. En Inicio verás sus últimos videos, si está en vivo y sus links. Así lo apoyas gratis.')}</p>
      <SocialChoice value={choice} onChange={setChoice} />
      <p className="muted small socials-ask-note">
        {t('Se conecta a YouTube, Twitch y Linktree, que ven tu IP como cualquier página web.')}{' '}
        <button className="link-btn" onClick={() => call('app.openExternal', 'https://havihub.github.io/privacy/')}>
          {t('Ver la política de privacidad')}
        </button>
      </p>
    </Modal>
  );
}
