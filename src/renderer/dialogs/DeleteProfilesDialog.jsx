// Deleting profiles: for good (not to the trash), so it is asked twice. First
// what will be lost; then the person types the profile's name (or, for
// several, the word the dialog shows) before the button works. Same dialog in
// both layouts. Resolves true to delete.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Input } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { t } from '../lib/i18n.js';

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

export default function DeleteProfilesDialog({ instances, onResolve }) {
  const [step, setStep] = useState(1);
  const [typed, setTyped] = useState('');
  const one = instances.length === 1;
  const word = one ? instances[0].name : t('ELIMINAR');
  const ok = norm(typed) === norm(word);
  const title = one ? t('Eliminar perfil') : t('Eliminar {n} perfiles', { n: instances.length });

  return (
    <Modal
      className="delete-profiles"
      title={title}
      icon="alert"
      width={520}
      onClose={() => onResolve(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(false)}>
            {t('Cancelar')}
          </Button>
          {step === 1 ? (
            <Button variant="danger" onClick={() => setStep(2)}>
              {t('Continuar')}
            </Button>
          ) : (
            <Button variant="danger" icon="trash" disabled={!ok} onClick={() => ok && onResolve(true)}>
              {t('Eliminar para siempre')}
            </Button>
          )}
        </>
      }
    >
      {step === 1 ? (
        <div className="stack delete-profiles-body">
          <p className="confirm-message">
            {one
              ? t('Se va a borrar "{name}" de tu PC para siempre, con sus mundos, mods, capturas y ajustes. No va a la papelera: no se puede recuperar.', { name: instances[0].name })
              : t('Se van a borrar estos {n} perfiles de tu PC para siempre, con sus mundos, mods, capturas y ajustes. No van a la papelera: no se pueden recuperar.', { n: instances.length })}
          </p>
          {!one ? (
            <ul className="delete-profiles-list">
              {instances.slice(0, 12).map((i) => (
                <li key={i.id}>{i.name}</li>
              ))}
              {instances.length > 12 ? <li className="muted">{t('y {n} más', { n: instances.length - 12 })}</li> : null}
            </ul>
          ) : null}
          <p className="muted delete-profiles-hint">
            <Icon name="info" size={16} />
            {t('Si quieres guardar un mundo, haz una copia antes desde la pestaña Mundos.')}
          </p>
        </div>
      ) : (
        <div className="stack delete-profiles-body">
          <label className="label">{one ? t('Para confirmar, escribe el nombre del perfil: {name}', { name: word }) : t('Para confirmar, escribe {word}', { word })}</label>
          <Input value={typed} autoFocus maxLength={200} placeholder={word} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok && onResolve(true)} />
        </div>
      )}
    </Modal>
  );
}
