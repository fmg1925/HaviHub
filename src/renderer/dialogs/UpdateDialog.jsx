// There is a new version of Havi Hub (main/appupdate.js): update now, or not
// now. Saying yes downloads it, checks it, puts it in place and opens Havi Hub
// again with it. Closed half way, it goes on by itself and says when it is ready.
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Progress } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t, tm } from '../lib/i18n.js';

// start: they already said yes (Ajustes → Launcher)
export default function UpdateDialog({ version, start = false, onResolve }) {
  const app = useApp();
  const st = app.updateStatus || {};
  const [step, setStep] = useState(start ? 'working' : 'ask'); // ask, working, ready, error
  const [error, setError] = useState('');
  const open = useRef(true);
  const v = st.latest || version;

  const restart = async () => {
    try {
      await call('update.restart');
      if (open.current) setStep('ready'); // (the question about what is still downloading was answered with "no")
    } catch (e) {
      if (!open.current) return;
      setError(e.message);
      setStep('ready');
    }
  };
  const update = async () => {
    setError('');
    setStep('working');
    try {
      const r = await call('update.install');
      if (!open.current) return;
      if (r && r.ready && !r.error) return restart();
      if (r && r.error) {
        setError(tm(r.error));
        setStep('error');
      } else onResolve(null); // (stopped)
    } catch (e) {
      if (!open.current) return;
      setError(e.message);
      setStep('error');
    }
  };
  useEffect(() => {
    open.current = true;
    if (start) update();
    return () => {
      open.current = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const no = () => {
    call('update.later').catch(() => {});
    onResolve(null);
  };
  const page = (url) => call('app.openExternal', url).catch(app.showError);
  const self = st.mode === 'auto';
  const close = step === 'ask' ? no : () => onResolve(null);

  let footer;
  if (step === 'ask')
    footer = (
      <>
        <Button variant="ghost" onClick={no}>
          {t('Ahora no')}
        </Button>
        {self ? (
          <Button variant="primary" icon="download" autoFocus onClick={update}>
            {t('Actualizar')}
          </Button>
        ) : (
          <Button variant="primary" icon="external" autoFocus onClick={() => (page(st.page), no())}>
            {t('Ver la descarga')}
          </Button>
        )}
      </>
    );
  else if (step === 'working')
    footer = (
      <>
        <Button variant="ghost" onClick={() => call('update.cancel').catch(app.showError)}>
          {t('Cancelar')}
        </Button>
        <Button variant="secondary" autoFocus onClick={() => onResolve(null)}>
          {t('Seguir en segundo plano')}
        </Button>
      </>
    );
  else if (step === 'ready')
    footer = (
      <>
        <Button variant="ghost" onClick={() => onResolve(null)}>
          {t('Después')}
        </Button>
        <Button variant="primary" autoFocus disabled={app.running.size > 0} onClick={restart}>
          {t('Reiniciar ahora')}
        </Button>
      </>
    );
  else
    footer = (
      <>
        <Button variant="ghost" onClick={() => onResolve(null)}>
          {t('Cerrar')}
        </Button>
        <Button variant="primary" icon="refresh" autoFocus onClick={update}>
          {t('Reintentar')}
        </Button>
      </>
    );

  return (
    <Modal title={step === 'ask' ? t('Versión nueva de Havi Hub') : t('Actualizar Havi Hub a la {v}', { v })} icon="download" width={500} onClose={close} closeOnBackdrop={step !== 'ask'} footer={footer}>
      <div className="stack update-dialog">
        {step === 'ask' ? (
          <>
            <p>{t('Salió la {v}, y tienes la {mine}. ¿Quieres actualizar?', { v, mine: st.version || '' })}</p>
            <p className="muted">{self ? t('La ventana se cierra y se abre sola con la versión nueva. Tus perfiles, cuentas y ajustes se conservan.') : t('Esta copia se actualiza descargando el archivo nuevo. Tus perfiles, cuentas y ajustes se conservan.')}</p>
            <div>
              <button className="link-btn" onClick={() => page(st.news || st.page)}>
                {t('Ver las novedades')}
              </button>
            </div>
          </>
        ) : null}
        {step === 'working' ? (
          <>
            <p role="status">
              {st.holding ? t('La versión {v} se instalará cuando cierres el juego.', { v }) : st.progress >= 1 ? (st.channel === 'deb' ? t('Tu sistema te pide la contraseña para instalarla.') : t('Comprobando e instalando…')) : t('Descargando Havi Hub {v}…', { v })}
            </p>
            <Progress value={st.progress || 0} indeterminate={!st.progress || st.progress >= 1} />
          </>
        ) : null}
        {step === 'ready' ? <p>{t('Está lista: se instala al reiniciar Havi Hub.')}</p> : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
