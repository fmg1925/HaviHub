// The data folder can't be opened (its disk isn't connected, no permission):
// which one and why, instead of a Havi Hub that looks newly installed. Nothing
// is loaded nor saved until it is there, or the person picks another. The
// same screen in both layouts.
import { useState } from 'react';
import { Titlebar } from '../components/Shell.jsx';
import Icon from '../components/Icon.jsx';
import { Button } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';

export default function DataMissing() {
  const app = useApp();
  const { dataDir, defaultDataDir, why } = app.appState.prism;
  const [busy, setBusy] = useState('');
  const [again, setAgain] = useState(false); // tried again, and still not there
  const open = async (key, fn) => {
    setBusy(key);
    try {
      const s = await fn();
      if (!s) return;
      setAgain(!s.prism.ok);
      if (!s.prism.ok) return;
      await Promise.all([app.refreshInstances(), app.refreshAccounts()]);
      await app.refreshState();
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
    }
  };
  const reason = {
    missing: t('Si está en un disco externo o de red, conéctalo y presiona "Reintentar". Tus perfiles y mundos siguen ahí.'),
    denied: t('El sistema no da permiso para abrirla.'),
  };
  return (
    <div className="app">
      <Titlebar />
      <main className="data-missing">
        <Icon name="alert" size={44} stroke={1.4} />
        <h1>{why === 'missing' ? t('No se encontró la carpeta de tus perfiles') : t('No se pudo abrir la carpeta de tus perfiles')}</h1>
        <code>{dataDir || defaultDataDir}</code>
        <p>{reason[why] || t('El sistema dio un error al abrirla ({code}).', { code: why })}</p>
        {again ? <p role="status">{t('Todavía no se puede abrir.')}</p> : null}
        <div className="row">
          <Button variant="primary" icon="refresh" loading={busy === 'retry'} disabled={Boolean(busy)} onClick={() => open('retry', () => call('app.retryDataDir'))}>
            {t('Reintentar')}
          </Button>
          <Button
            variant="secondary"
            icon="folder"
            loading={busy === 'pick'}
            disabled={Boolean(busy)}
            onClick={() =>
              open('pick', async () => {
                const d = await call('app.pickFolder', { title: t('Carpeta de datos de Havi Hub') });
                return d ? call('app.setDataDir', d) : null;
              })
            }
          >
            {t('Elegir otra carpeta')}
          </Button>
          {dataDir && dataDir !== defaultDataDir ? (
            <Button variant="ghost" loading={busy === 'default'} disabled={Boolean(busy)} onClick={() => open('default', () => call('app.setDataDir', ''))}>
              {t('Usar la carpeta por defecto')}
            </Button>
          ) : null}
        </div>
      </main>
    </div>
  );
}
