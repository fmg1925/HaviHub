// A modpack opened with Havi Hub from the file manager, or dropped on it: what it is, and
// whether to import it. Nothing is imported unless the person chooses to.
// Resolves true (import) or false.
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { t } from '../lib/i18n.js';
import { formatSize } from '../lib/format.js';
import { loaderDisplayName } from '../lib/compatText.js';

export default function OpenPackDialog({ info, onResolve }) {
  const facts = [
    info.mcVersion ? `Minecraft ${info.mcVersion}` : null,
    info.loader ? `${loaderDisplayName(info.loader.id)} ${info.loader.version || ''}`.trim() : null,
    info.files === 1 ? t('1 archivo') : info.files ? t('{n} archivos', { n: info.files }) : null,
    info.size ? formatSize(info.size) : null,
  ].filter(Boolean);
  return (
    <Modal
      title={t('¿Importar este modpack?')}
      icon="package"
      width={520}
      onClose={() => onResolve(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(false)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" icon="download" autoFocus onClick={() => onResolve(true)}>
            {t('Importar')}
          </Button>
        </>
      }
    >
      <div className="open-pack">
        <div className="open-pack-card">
          <div className="open-pack-icon">
            <Icon name="package" size={34} />
          </div>
          <div className="open-pack-text">
            <strong className="open-pack-name">{info.name || info.file}</strong>
            {info.version ? <span className="muted">{info.version}</span> : null}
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
        {info.summary ? <p className="open-pack-summary">{info.summary}</p> : null}
        <p className="muted small open-pack-file" title={info.path}>
          {info.file}
        </p>
        <p className="muted small">{t('Se crea un perfil nuevo. Importa solo modpacks en los que confíes.')}</p>
      </div>
    </Modal>
  );
}
