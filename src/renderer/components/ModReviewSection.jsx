// Ajustes → Privacidad → "Avisos detectados en tu PC": the notes about mods
// Havi Hub found in recorded games (main/modreview.js), to dismiss or to
// propose for Havi Hub's list (shared/mod-notes.json). Nothing is sent by
// itself: copying gives the entry, and GitHub opens with it filled in, for
// the person to read and send. In a profile's Safety tab (profileId), only
// the mods that profile has.
import { useEffect, useRef, useState } from 'react';
import { Button, Spinner } from './ui.jsx';
import Icon from './Icon.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { formatDateTime } from '../lib/format.js';
import { NOTE_KIND, noteText } from '../lib/modnotes.js';

const ISSUES = 'https://github.com/havihub/HaviHub/issues/new';

export default function ModReviewSection({ profileId = null }) {
  const app = useApp();
  const ref = useRef(null);
  const [mods, setMods] = useState(null);
  const [busy, setBusy] = useState('');

  const load = () =>
    call('modreview.list', false, profileId)
      .then(setMods)
      .catch(() => setMods([]));
  useEffect(() => {
    load();
    return on('modreview:changed', load);
  }, [profileId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (app.route.focus === 'modreview' && ref.current) ref.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [app.route.focus, mods !== null]);

  const act = async (id, fn) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
    }
  };
  const copy = (m) =>
    act(`copy:${m.key}`, async () => {
      await call('app.copyText', await call('modreview.entry', m.key));
      await call('modreview.setStatus', m.key, null, 'copied');
      app.toast(t('Copiado: pégalo en src/shared/mod-notes.json y añade la fuente de cada aviso.'), { type: 'success' });
    });
  const propose = (m) =>
    act(`gh:${m.key}`, async () => {
      const entry = await call('modreview.entry', m.key);
      const body = `${t('Avisos que Havi Hub detectó en mis partidas para {mod}. Falta la fuente de cada uno (evidence).', { mod: m.name })}\n\n\`\`\`json\n${entry}\n\`\`\`\n`;
      const url = `${ISSUES}?${new URLSearchParams({ title: t('Avisos para {mod}', { mod: m.name }), body })}`;
      await call('app.openExternal', url);
      await call('modreview.setStatus', m.key, null, 'copied');
    });
  const dismiss = (m, n) => act(`d:${m.key}:${n ? n.id : ''}`, () => call('modreview.setStatus', m.key, n ? n.id : null, 'dismissed'));
  const clearAll = async () => {
    const ok = await app.confirm({ title: t('Vaciar los avisos detectados'), message: t('Se borran todos los avisos en revisión, también los descartados. Volverán a aparecer si los mods hacen lo mismo en otra partida.'), confirmLabel: t('Vaciar'), danger: true });
    if (ok) act('clear', () => call('modreview.clear'));
  };

  // the list of mods and their notes (withClear: the button to empty it all)
  const body = (withClear) =>
      mods === null ? (
        <Spinner />
      ) : !mods.length ? (
        <p className="muted small">{t('Ningún aviso en revisión.')}</p>
      ) : (
        <div className="modreview">
          {mods.map((m) => (
            <div key={m.key} className="modreview-mod">
              <div className="modreview-head">
                <strong>{m.name}</strong>
                {m.file ? <span className="muted small">{m.file}</span> : null}
                <span className="spacer" />
                <Button size="sm" icon="copy" loading={busy === `copy:${m.key}`} onClick={() => copy(m)}>
                  {t('Copiar para la lista')}
                </Button>
                <Button size="sm" icon="external" loading={busy === `gh:${m.key}`} onClick={() => propose(m)}>
                  {t('Proponer en GitHub')}
                </Button>
                <Button size="sm" variant="ghost" icon="x" onClick={() => dismiss(m, null)}>
                  {t('Descartar todo')}
                </Button>
              </div>
              {m.notes.map((n) => {
                const k = NOTE_KIND[n.kind] || NOTE_KIND.other;
                return (
                  <div key={n.id} className={`modnote-item sev-${n.severity}`}>
                    <Icon name={k.icon} size={18} />
                    <div className="modreview-text">
                      <strong>{k.label()}</strong>
                      {n.status === 'copied' ? <span className="modnote-local">{t('Copiado')}</span> : null}
                      <p>{noteText(n)}</p>
                      <span className="muted small">{n.seen > 1 ? t('Visto en {n} partidas, la última el {when}', { n: n.seen, when: formatDateTime(n.last) }) : t('Visto el {when}', { when: formatDateTime(n.last) })}</span>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => dismiss(m, n)}>
                      {t('Descartar')}
                    </Button>
                  </div>
                );
              })}
            </div>
          ))}
          {withClear ? (
            <button className="link-btn" onClick={clearAll}>
              {t('Vaciar los avisos detectados')}
            </button>
          ) : null}
        </div>
      );

  // in a profile's Safety tab
  if (profileId) {
    return (
      <section className="bench-card">
        <div className="bench-head">
          <h3>
            <Icon name="alert" size={20} /> {t('Avisos de los mods de este perfil')}
          </h3>
          <span className="spacer" />
          <button className="link-btn" onClick={() => app.navigate({ page: 'settings', section: 'privacy', focus: 'modreview' })}>
            {t('Ver los de todos los perfiles')}
          </button>
        </div>
        <p className="bench-text">{t('Lo que Havi Hub dedujo de lo que hicieron los mods de este perfil en las partidas grabadas (activa «Qué hacen los mods mientras juegas», abajo) y de las señales graves de su código. Pueden ser normales para ese mod: descártalos, o cópialos para proponerlos a la lista de Havi Hub con su fuente. No se envía nada solo.')}</p>
        {body(false)}
      </section>
    );
  }

  return (
    <section className="set-section" ref={ref}>
      <h3>{t('Avisos detectados en tu PC')}</h3>
      <p className="muted set-desc">
        {t('Con la actividad de un perfil activada (pestaña Seguridad del perfil), Havi Hub mira al terminar cada partida a qué sitios se conectó cada mod, qué archivos leyó o escribió fuera de la carpeta del juego y qué programas inició, y las señales graves de su código. De ahí saca avisos que quedan aquí en revisión y se ven en las tarjetas con borde discontinuo. Pueden ser normales para ese mod: descártalos, o cópialos para proponerlos a la lista de Havi Hub con su fuente. No se envía nada solo.')}
      </p>
      {body(true)}
    </section>
  );
}
