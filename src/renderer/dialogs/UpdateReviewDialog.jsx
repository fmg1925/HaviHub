// Asked the first time a mod, pack or shader is updated: open the "Actualizar
// proyectos" window first, or update straight away. The same choice lives in
// Ajustes → Addons → Descargas.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import { t } from '../lib/i18n.js';

// The window: a list of projects with their new version, one with its changes open
function ReviewPicture() {
  return (
    <svg viewBox="0 0 220 120" className="cb-pic" aria-hidden="true">
      <rect x="0" y="0" width="220" height="120" rx="3" fill="var(--bg)" />
      <rect x="26" y="12" width="168" height="98" rx="4" fill="var(--surface)" />
      <rect x="38" y="22" width="70" height="8" rx="2" fill="var(--text-muted)" />
      <rect x="38" y="40" width="10" height="10" rx="2" fill="var(--accent)" />
      <rect x="54" y="41" width="50" height="8" rx="2" fill="var(--surface2)" />
      <path d="M116 45h16m-4-4 4 4-4 4" stroke="var(--text-muted)" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="140" y="40" width="42" height="10" rx="2" fill="var(--surface2)" />
      <rect x="54" y="58" width="128" height="26" rx="2" fill="var(--bg)" opacity="0.6" />
      <rect x="60" y="63" width="90" height="5" rx="2" fill="var(--surface2)" />
      <rect x="60" y="73" width="64" height="5" rx="2" fill="var(--surface2)" />
      <rect x="132" y="92" width="50" height="11" rx="2" fill="var(--accent)" />
    </svg>
  );
}

// Straight away: the project's row with its new version already in
function DirectPicture() {
  return (
    <svg viewBox="0 0 220 120" className="cb-pic" aria-hidden="true">
      <rect x="0" y="0" width="220" height="120" rx="3" fill="var(--bg)" />
      <rect x="22" y="40" width="176" height="40" rx="4" fill="var(--surface)" />
      <rect x="32" y="50" width="20" height="20" rx="3" fill="var(--surface2)" />
      <rect x="62" y="52" width="60" height="7" rx="2" fill="var(--text-muted)" />
      <rect x="62" y="63" width="38" height="5" rx="2" fill="var(--surface2)" />
      <circle cx="174" cy="60" r="11" fill="var(--accent)" />
      <path d="m168.5 60.5 3.8 3.8 7.2-7.6" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ReviewChoice({ value, onChange }) {
  const options = [
    { value: true, title: t('Revisar antes de actualizar'), text: t('Se abre una ventana con la versión nueva y sus cambios. Eliges qué actualizar.'), Picture: ReviewPicture },
    { value: false, title: t('Actualizar directo'), text: t('Se instala la versión nueva de inmediato, sin abrir ninguna ventana.'), Picture: DirectPicture },
  ];
  return (
    <div className="cb-options" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.value)} role="radio" aria-checked={value === o.value} className={`cb-option ${value === o.value ? 'on' : ''}`} onClick={() => onChange(o.value)}>
          <o.Picture />
          <strong>{o.title}</strong>
          <span>{o.text}</span>
        </button>
      ))}
    </div>
  );
}

export default function UpdateReviewDialog({ onResolve }) {
  const [choice, setChoice] = useState(null);
  return (
    <Modal
      title={t('¿Cómo quieres actualizar?')}
      icon="download"
      width={640}
      onClose={() => onResolve(null)}
      className="close-behavior update-review"
      footer={
        <>
          <span className="muted small cb-note">{t('Puedes cambiarlo cuando quieras en Ajustes → Addons → Descargas.')}</span>
          <Button variant="primary" disabled={choice === null} onClick={() => onResolve(choice)}>
            {t('Continuar')}
          </Button>
        </>
      }
    >
      <ReviewChoice value={choice} onChange={setChoice} />
    </Modal>
  );
}
