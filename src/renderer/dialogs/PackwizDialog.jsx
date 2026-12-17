// Importar → Desde una dirección (packwiz): the address of a pack.toml, what
// it is, and installing it (main/platforms/packwiz.js). Its updates then come
// like those of a Modrinth modpack. Resolves the install's result, or null.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Input } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { t } from '../lib/i18n.js';
import { call } from '../lib/api.js';
import { loaderDisplayName } from '../lib/compatText.js';

export default function PackwizDialog({ group = '', onResolve }) {
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    setError('');
    setInfo(null);
    try {
      setInfo(await call('platforms.packwizInfo', url));
    } catch (e) {
      setError(e.message || String(e));
    }
    setBusy(false);
  };
  const install = () => onResolve({ url: info.url, name: info.name, group });
  const facts = info ? [info.mcVersion ? `Minecraft ${info.mcVersion}` : null, info.loader ? `${loaderDisplayName(info.loader.id)} ${info.loader.version || ''}`.trim() : null].filter(Boolean) : [];
  return (
    <Modal
      title={t('Modpack de packwiz')}
      icon="package"
      width={600}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          {info ? (
            <Button variant="primary" icon="download" onClick={install}>
              {t('Instalar')}
            </Button>
          ) : (
            <Button variant="primary" loading={busy} disabled={!url.trim()} onClick={look}>
              {t('Continuar')}
            </Button>
          )}
        </>
      }
    >
      <div className="open-pack packwiz">
        <label className="label">{t('Dirección del pack.toml')}</label>
        <Input
          autoFocus
          value={url}
          placeholder="https://…/pack.toml"
          onChange={(e) => (setUrl(e.target.value), setInfo(null), setError(''))}
          onKeyDown={(e) => e.key === 'Enter' && url.trim() && !busy && (info ? install() : look())}
        />
        <p className="muted small">{t('El autor del modpack la publica (por ejemplo en GitHub). Cuando la actualice, vas a ver qué cambia antes de aplicarlo.')}</p>
        {error ? (
          <p className="warn-text">
            <Icon name="alert" size={16} /> {error}
          </p>
        ) : null}
        {info ? (
          <div className="open-pack-card">
            <div className="open-pack-icon">
              <Icon name="package" size={34} />
            </div>
            <div className="open-pack-text">
              <strong className="open-pack-name">{info.name}</strong>
              {info.version || info.author ? <span className="muted">{[info.version, info.author ? t('por {a}', { a: info.author }) : ''].filter(Boolean).join(' · ')}</span> : null}
              {facts.length ? (
                <div className="open-pack-facts">
                  {facts.map((f) => (
                    <span key={f} className="chip">
                      {f}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {info ? <p className="muted small">{t('Se creará un perfil nuevo con este modpack. Importa solo modpacks de fuentes en las que confíes.')}</p> : null}
      </div>
    </Modal>
  );
}
