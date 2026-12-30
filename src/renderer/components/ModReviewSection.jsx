// Ajustes → Privacidad → "Avisos en tu PC": the notes about mods Havi Hub
// found in recorded games (main/modreview.js), to dismiss, and the ones the
// person wrote (Proponer un aviso), to delete; all to propose for Havi Hub's
// list (shared/mod-notes.json) or to export in one file. Nothing is sent by
// itself: copying gives the entry, and GitHub opens with it filled in, for
// the person to read and send. In a profile's Safety tab (profileId), only
// the mods that profile has.
import { useEffect, useRef, useState } from 'react';
import { Button, Help, IconButton, Spinner } from './ui.jsx';
import Icon from './Icon.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { formatDateTime } from '../lib/format.js';
import { NOTE_KIND, noteText } from '../lib/modnotes.js';
import { ServerReviewList } from './ServerNotes.jsx';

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
  const loaded = mods !== null;
  useEffect(() => {
    if (app.route.focus === 'modreview' && ref.current) ref.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [app.route.focus, loaded]);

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
      app.toast(t('Copiado. Al compartirlo, agrega un enlace que lo pruebe.'), { type: 'success' });
    });
  const propose = (m) =>
    act(`gh:${m.key}`, async () => {
      const entry = await call('modreview.entry', m.key, true);
      const body = `${t('Avisos vistos en mis partidas para {mod}. Falta un enlace que pruebe cada uno.', { mod: m.name })}\n\n\`\`\`json\n${entry}\n\`\`\`\n`;
      const url = `${ISSUES}?${new URLSearchParams({ title: t('Avisos para {mod}', { mod: m.name }), body })}`;
      await call('app.openExternal', url);
      await call('modreview.setStatus', m.key, null, 'copied');
    });
  const dismiss = (m, n) => act(`d:${m.key}:${n ? n.id : ''}`, () => call('modreview.setStatus', m.key, n ? n.id : null, 'dismissed'));
  const remove = async (m, n) => {
    const ok = await app.confirm({ title: t('Borrar tu aviso'), message: t('Se borra el aviso que escribiste sobre {mod}. No se puede deshacer.', { mod: m.name }), confirmLabel: t('Borrar'), danger: true });
    if (ok) act(`r:${m.key}:${n.id}`, () => call('modreview.remove', m.key, n.id));
  };
  const clearAll = async () => {
    const ok = await app.confirm({ title: t('Vaciar los avisos detectados'), message: t('Se borran los avisos de tus partidas; los que escribiste tú se quedan. Pueden volver a salir si juegas.'), confirmLabel: t('Vaciar'), danger: true });
    if (ok) act('clear', () => call('modreview.clear'));
  };
  // everything for Havi Hub's lists, in one zip (main/listexport.js)
  const exportAll = () =>
    act('export', async () => {
      const dest = await call('lists.export');
      if (dest) app.toast(t('Exportado: {file}', { file: dest }), { type: 'success' });
    });

  // the list of mods and their notes (withClear: the button to empty it all)
  const body = (withClear) =>
      mods === null ? (
        <Spinner />
      ) : !mods.length ? (
        <p className="muted small">{t('Sin avisos por ahora.')}</p>
      ) : (
        <div className="modreview">
          {mods.map((m) => (
            <div key={m.key} className="modreview-mod">
              <div className="modreview-head">
                <strong>{m.name}</strong>
                {m.file ? (
                  <span className="muted small" data-tip={m.sha1 ? `SHA-1 ${m.sha1}` : undefined}>
                    {m.file}
                    {m.sha1 ? ` · SHA-1 ${m.sha1.slice(0, 8)}…` : ''}
                  </span>
                ) : null}
                <span className="spacer" />
                <IconButton icon="copy" size={18} title={t('Copiar')} disabled={Boolean(busy)} onClick={() => copy(m)} />
                {m.canPropose ? <IconButton icon="external" size={18} title={t('Proponer en GitHub')} disabled={Boolean(busy)} onClick={() => propose(m)} /> : null}
                {m.notes.some((n) => !n.own) ? (
                  <Button size="sm" variant="ghost" icon="x" onClick={() => dismiss(m, null)}>
                    {t('Descartar todo')}
                  </Button>
                ) : null}
              </div>
              {m.notes.map((n) => {
                const k = NOTE_KIND[n.kind] || NOTE_KIND.other;
                return (
                  <div key={n.id} className={`modnote-item sev-${n.severity}`}>
                    <Icon name={k.icon} size={18} />
                    <div className="modreview-text">
                      <strong>{k.label()}</strong>
                      {n.own ? <span className="modnote-local">{t('Escrito por ti')}</span> : null}
                      {n.status === 'copied' ? <span className="modnote-local">{t('Copiado')}</span> : null}
                      <p>{noteText(n)}</p>
                      {n.own ? (
                        <span className="muted small">
                          {t('Escrito el {when}', { when: formatDateTime(n.first) })}
                          {n.evidence ? (
                            <>
                              {' · '}
                              <button className="link-btn" onClick={() => call('app.openExternal', n.evidence)}>
                                {t('Ver la fuente')}
                              </button>
                            </>
                          ) : (
                            ` · ${t('sin enlace')}`
                          )}
                        </span>
                      ) : (
                        <span className="muted small">{n.seen > 1 ? t('Visto en {n} partidas, la última el {when}', { n: n.seen, when: formatDateTime(n.last) }) : t('Visto el {when}', { when: formatDateTime(n.last) })}</span>
                      )}
                    </div>
                    {n.own ? (
                      <Button size="sm" variant="ghost" loading={busy === `r:${m.key}:${n.id}`} onClick={() => remove(m, n)}>
                        {t('Borrar')}
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => dismiss(m, n)}>
                        {t('Descartar')}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {withClear && mods.some((m) => m.notes.some((n) => !n.own)) ? (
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
            <Icon name="alert" size={20} /> {t('Avisos de sus mods')}
          </h3>
          <span className="spacer" />
          <button className="link-btn" onClick={() => app.navigate({ page: 'settings', section: 'privacy', focus: 'modreview' })}>
            {t('Ver todos los perfiles')}
          </button>
        </div>
        <p className="bench-text">{t('Lo que se vio en tus partidas. Puede ser normal: descarta lo que no importe.')} {t('Un mod malicioso puede esconderse o culpar a otro.')}</p>
        {body(false)}
      </section>
    );
  }

  return (
    <section className="set-section" ref={ref}>
      <h3>{t('Avisos en tu PC')}</h3>
      <p className="muted set-desc">{t('Lo que se vio en tus partidas y los avisos que escribiste.')} {t('Un mod malicioso puede esconderse o culpar a otro.')}</p>
      <div className="row wrap">
        <Button icon="download" loading={busy === 'export'} onClick={exportAll}>
          {t('Exportar todo (.zip)…')}
        </Button>
        <Help text={t('Un .zip con estos avisos para mejorar las listas. No lleva tu usuario, carpetas ni red, y no se envía solo.')} />
      </div>
      {body(true)}
      <ServerReviewList />
    </section>
  );
}
