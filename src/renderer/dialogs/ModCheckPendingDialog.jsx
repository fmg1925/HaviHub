// Before playing: the look at the mods (lib/modCheck.js) is taking long, or
// couldn't be done. The game doesn't start without saying so.
import { useEffect } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Spinner } from '../components/ui.jsx';
import { t } from '../lib/i18n.js';

export default function ModCheckPendingDialog({ name, check, error, onResolve }) {
  useEffect(() => {
    let open = true;
    if (check) check.then((r) => open && onResolve(r));
    return () => {
      open = false;
    };
  }, [check]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal
      title={error ? t('No se pudieron revisar los mods de {name}', { name }) : t('Todavía se están revisando los mods de {name}', { name })}
      icon="alert"
      width={520}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="danger" onClick={() => onResolve('play')}>
            {t('Jugar igual')}
          </Button>
          {error ? (
            <Button variant="primary" onClick={() => onResolve(null)}>
              {t('No jugar')}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => onResolve('wait')}>
              {t('Esperar')}
            </Button>
          )}
        </>
      }
    >
      <div className="stack">
        <p>{error ? t('Si juegas igual, el juego se abre sin saber si alguno cambió o parece malware.') : t('Algunos mods aún no se revisaron. Si juegas igual, el juego se abre sin saber si alguno cambió o parece malware.')}</p>
        {error ? <p className="muted">{error.message || String(error)}</p> : <Spinner />}
      </div>
    </Modal>
  );
}
