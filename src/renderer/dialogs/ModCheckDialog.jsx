// Before playing: mods that changed after they were installed, or whose
// code looks like malware (src/main/security.js). The person plays all the
// same, goes to the profile's history to go back, or doesn't play.
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import { t } from '../lib/i18n.js';
import { signText } from '../lib/safety.js';

export default function ModCheckDialog({ name, found, onResolve }) {
  const { changed = [], mismatch = [], since = [], suspicious = [], session = [], answered = true } = found || {};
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
            <p className="muted">{t('Alguien o algo cambió estos archivos. Si no fuiste tú, puede ser un virus: vuelve atrás en el historial o reinstálalos.')}</p>
            <ul>
              {changed.map((m) => (
                <li key={m.file}>
                  <b>{m.name}</b> <span className="muted">{m.file}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {mismatch.length ? (
          <section>
            <h4>{t('No son el archivo que dicen ser')}</h4>
            <p className="muted">{t('Según el perfil vienen de Modrinth o CurseForge, pero el archivo es otro. Si no los cambiaste tú, reinstálalos.')}</p>
            <ul>
              {mismatch.map((m) => (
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
            <p className="muted">{t('Mismo nombre, otro contenido. Si los cambiaste tú, puedes jugar.')}</p>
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
            <h4>{t('Con señales de malware o sin poder leerlos')}</h4>
            <p className="muted">{answered ? t('No están en Modrinth ni en CurseForge y su código parece malware o no se pudo leer entero. Si no sabes de dónde salieron, no juegues.') : t('Ahora no se pudo comprobar si están en Modrinth o CurseForge, y su código parece malware o no se pudo leer entero. Si no sabes de dónde salieron, no juegues.')}</p>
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
        {session.length ? (
          <section>
            <h4>{t('Usan tu sesión de Minecraft')}</h4>
            <p className="muted">{t('No están en Modrinth ni en CurseForge. Algunos mods la necesitan, pero uno malicioso podría entrar a servidores como tú o cambiar tu nombre y tu skin. No da acceso a tu contraseña.')}</p>
            <ul>
              {session.map((m) => (
                <li key={m.file}>
                  <b>{m.name}</b> <span className="muted">{m.file}</span>
                </li>
              ))}
            </ul>
            <p className="muted">{t('Si un mod la tomó, quítalo: esa sesión deja de servir sola en un día como máximo.')}</p>
          </section>
        ) : null}
        <p className="muted">{t('Si juegas igual, no se volverá a preguntar por estos archivos.')}</p>
      </div>
    </Modal>
  );
}
