// Deleting profiles: for good (not to the trash). The dialog says what will
// be lost, and asks yes or no. Same dialog in both layouts. Resolves true to
// delete.
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { t } from '../lib/i18n.js';

export default function DeleteProfilesDialog({ instances, onResolve }) {
  const one = instances.length === 1;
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
          <Button variant="danger" icon="trash" onClick={() => onResolve(true)}>
            {t('Eliminar para siempre')}
          </Button>
        </>
      }
    >
      <div className="stack delete-profiles-body">
        <p className="confirm-message">
          {one
            ? t('"{name}" se borra para siempre, con sus mundos, mods y capturas. No va a la papelera.', { name: instances[0].name })
            : t('Estos {n} perfiles se borran para siempre, con sus mundos, mods y capturas. No van a la papelera.', { n: instances.length })}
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
          {t('¿Quieres guardar un mundo? Haz una copia antes en la pestaña Mundos.')}
        </p>
      </div>
    </Modal>
  );
}
