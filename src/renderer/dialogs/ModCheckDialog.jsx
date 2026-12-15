// Before playing: mods that changed after they were installed, or whose
// code looks like malware (src/main/security.js). The person plays all the
// same, goes to the profile's history to go back, or doesn't play.
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import { t } from '../lib/i18n.js';
import { signText } from '../lib/safety.js';

export default function ModCheckDialog({ name, found, onResolve }) {
  const { changed = [], since = [], suspicious = [] } = found || {};
  return (
    <Modal
      title={t('Revisa los mods de {name} antes de jugar', { name })}
      icon="alert"
      width={620}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('No jugar')}
          </Button>
          <Button onClick={() => onResolve('history')}>{t('Ver el historial')}</Button>
          <Button variant="danger" onClick={() => onResolve('play')}>
            {t('Jugar igual')}
          </Button>
        </>
      }
    >
      <div className="stack modcheck">
        {changed.length ? (
          <section>
            <h4>{t('Cambiaron después de instalarlos')}</h4>
            <p className="muted">{t('Su archivo ya no es el que se descargó. Así se propagan algunos virus: se escriben dentro de los mods que encuentran. Si no los cambiaste tú, vuelve a un punto anterior del historial o reinstálalos.')}</p>
            <ul>
              {changed.map((m) => (
                <li key={m.file}>
                  <b>{m.name}</b> <span className="muted">{m.file}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {since.length ? (
          <section>
            <h4>{t('Distintos de la última vez que jugaste')}</h4>
            <p className="muted">{t('Tienen el mismo nombre pero otro contenido. Si los reemplazaste tú, puedes jugar.')}</p>
            <ul>
              {since.map((m) => (
                <li key={m.file}>
                  <b>{m.name}</b> <span className="muted">{m.file}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {suspicious.length ? (
          <section>
            <h4>{t('Con señales de malware')}</h4>
            <p className="muted">{t('Ni Modrinth ni CurseForge los conocen, y su código hace cosas que hace el malware. Si no sabes de dónde salieron, no juegues.')}</p>
            <ul>
              {suspicious.map((m) => (
                <li key={m.file}>
                  <b>{m.name}</b> <span className="muted">{m.file}</span>
                  <ul className="modcheck-signs">
                    {(m.signs || []).map((s) => (
                      <li key={s}>{signText(s)}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <p className="muted">{t('Si eliges «Jugar igual», Havi Hub no volverá a preguntar por estos mismos archivos en este perfil.')}</p>
      </div>
    </Modal>
  );
}
