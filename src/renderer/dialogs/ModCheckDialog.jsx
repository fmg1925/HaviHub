// Before playing: mods that changed after they were installed, or whose
// code looks like malware (src/main/security.js). The person plays all the
// same, goes to the profile's history to go back, or doesn't play.
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import { t } from '../lib/i18n.js';
import { signText } from '../lib/safety.js';
import { modCheckTexts } from '../../shared/playtexts.js';

export default function ModCheckDialog({ name, found, onResolve }) {
  const { changed = [], since = [], suspicious = [] } = found || {};
  const texts = modCheckTexts(t);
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
            <h4>{texts.changed.title}</h4>
            <p className="muted">{texts.changed.hint}</p>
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
            <h4>{texts.since.title}</h4>
            <p className="muted">{texts.since.hint}</p>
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
            <h4>{texts.suspicious.title}</h4>
            <p className="muted">{texts.suspicious.hint}</p>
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
        <p className="muted">{t('Si juegas igual, no se volverá a preguntar por estos archivos.')}</p>
      </div>
    </Modal>
  );
}
