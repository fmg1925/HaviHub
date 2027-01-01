// Havi Hub's notes about a server (pay to win, scams, gambling…), as tags in
// the server lists; a click shows them all, each with the link to its
// evidence. The dialog to propose one for the list, and the list of the ones
// the person wrote (kept on this computer: main/serverreview.js).
import { useEffect, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button, IconButton, Input, Select, TextArea } from './ui.jsx';
import Icon from './Icon.jsx';
import { call, on } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { noteText } from '../lib/modnotes.js';
import { useServerNotes, SERVER_NOTE_KIND, SERVER_NOTE_HINT } from '../lib/servernotes.js';
import { KINDS, SEVERITIES, hostOf, serverEntry } from '../../shared/servernotes.js';

const ISSUES = 'https://github.com/havihub/HaviHub/issues/new';
const kindOf = (n) => SERVER_NOTE_KIND[n.kind] || SERVER_NOTE_KIND.other;
// a note the person wrote: not sent, or copied (proposed)
const mineLabel = (n) => (n.status === 'copied' ? t('Tuyo · compartido') : t('Tuyo · sin enviar'));

function ServerNotesDialog({ name, notes, onResolve }) {
  return (
    <Modal
      title={t('Avisos sobre {server}', { server: name })}
      icon="alert"
      onClose={() => onResolve(false)}
      footer={
        <Button variant="primary" onClick={() => onResolve(false)}>
          {t('Cerrar')}
        </Button>
      }
    >
      <div className="modnotes-list">
        {notes.map((n, i) => {
          const k = kindOf(n);
          return (
            <div key={i} className={`modnote-item sev-${n.severity}`}>
              <Icon name={k.icon} size={20} />
              <div>
                <strong>{k.label()}</strong>
                {n.mine ? <span className="modnote-local">{mineLabel(n)}</span> : null}
                <p>{noteText(n)}</p>
                {n.evidence ? (
                  <button className="link-btn" onClick={() => call('app.openExternal', n.evidence)}>
                    {t('Ver la fuente')}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      <p className="muted small">{t('Son solo avisos: puedes entrar igual.')}</p>
    </Modal>
  );
}

// server: { name, address | ip, id, slug } (a directory's, or saved in a profile)
export default function ServerNotes({ server, className = '' }) {
  const app = useApp();
  const notes = useServerNotes(server);
  if (!notes.length) return null;
  const kinds = [...new Map(notes.map((n) => [n.kind, n])).values()];
  const open = (e) => {
    e.stopPropagation();
    e.preventDefault();
    app.openDialog(ServerNotesDialog, { name: server.name || hostOf(server.address || server.ip), notes });
  };
  return (
    <span className={`modnotes ${className}`}>
      {kinds.map((n) => {
        const k = kindOf(n);
        return (
          <button key={n.kind} type="button" className={`modnote sev-${n.severity} ${n.mine ? 'local' : ''}`} data-tip={n.mine ? `${mineLabel(n)}: ${noteText(n)}` : noteText(n)} onClick={open}>
            <Icon name={k.icon} size={14} />
            {k.label()}
          </button>
        );
      })}
    </span>
  );
}

// Before entering a server with a serious note (a scam): true to go on
export async function confirmServer(app, server, notes) {
  const bad = notes.filter((n) => n.severity === 'danger');
  if (!bad.length) return true;
  return app.confirm({
    title: t('Avisos sobre {server}', { server: server.name || hostOf(server.address || server.ip) }),
    message: `${bad.map((n) => `${kindOf(n).label()}: ${noteText(n)}`).join('\n\n')}\n\n${t('¿Entrar de todos modos?')}`,
    confirmLabel: t('Entrar'),
    danger: true,
  });
}

// To propose a note for Havi Hub's list: the entry, to copy or to send as an
// issue on GitHub (read before it is sent). The address goes in it.
export function ProposeServerNoteDialog({ server, onResolve }) {
  const app = useApp();
  const [kind, setKind] = useState('payToWin');
  const [severity, setSeverity] = useState('warn');
  const [es, setEs] = useState('');
  const [en, setEn] = useState('');
  const [evidence, setEvidence] = useState('');
  const [more, setMore] = useState(false);
  const host = hostOf(server.address || server.ip);
  const name = server.name || host;
  const okSource = /^https:\/\/[^\s]+$/.test(evidence.trim());
  const ready = es.trim() && okSource;
  const [busy, setBusy] = useState('');
  const entry = () => serverEntry({ name, address: host, slug: server.slug, kind, severity, es, en, evidence });
  const SEV = { danger: t('Grave (rojo)'), warn: t('Cuidado (amarillo)'), info: t('Informativo') };

  // kept in Havi Hub (Ajustes → Privacidad → Avisos en tu PC), sent or not:
  // it shows next to the server, and goes in the export for the lists
  const keep = (status) =>
    call('serverreview.add', { name, address: host, slug: server.slug }, { kind, severity, text: { es: es.trim(), en: en.trim() }, evidence: evidence.trim() }).then((r) => (status && r ? call('serverreview.setStatus', r.key, r.id, status) : r));
  const run = (what, fn) => async () => {
    setBusy(what);
    try {
      await fn();
      onResolve(true);
    } catch (e) {
      app.showError(e);
      setBusy('');
    }
  };
  const save = run('save', async () => {
    await keep(null);
    app.toast(t('Guardado en tus avisos (Ajustes → Privacidad).'), { type: 'success' });
  });
  const copy = run('copy', async () => {
    await call('app.copyText', entry());
    await keep('copied');
    app.toast(t('Copiado. Pégalo donde quieras compartirlo; también queda guardado.'), { type: 'success' });
  });
  const propose = run('gh', async () => {
    const body = `${t('Aviso propuesto para {server}.', { server: name })}\n\n\`\`\`json\n${entry()}\n\`\`\`\n`;
    await call('app.openExternal', `${ISSUES}?${new URLSearchParams({ title: t('Aviso para el servidor {server}', { server: name }), body })}`);
    await keep('copied');
  });

  return (
    <Modal
      title={t('Proponer un aviso para {server}', { server: name })}
      icon="tag"
      width={720}
      onClose={() => onResolve(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(false)}>
            {t('Cancelar')}
          </Button>
          <Button variant="flat" icon="copy" disabled={!ready || Boolean(busy)} loading={busy === 'copy'} onClick={copy}>
            {t('Copiar')}
          </Button>
          <Button variant="flat" icon="external" data-tip={t('Se abre en GitHub para que lo revises antes de enviarlo.')} disabled={!ready || Boolean(busy)} loading={busy === 'gh'} onClick={propose}>
            {t('Proponer en GitHub')}
          </Button>
          <Button variant="primary" icon="check" disabled={!ready || Boolean(busy)} loading={busy === 'save'} onClick={save}>
            {t('Guardar')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <label className="label">{t('Tipo de aviso')}</label>
        <Select label={t('Tipo de aviso')} value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: SERVER_NOTE_KIND[k].label() }))} />
        <p className="muted small">{SERVER_NOTE_HINT[kind]()}</p>
        <label className="label">{t('Qué pasa')}</label>
        <TextArea aria-label={t('Qué pasa')} rows={3} maxLength={600} value={es} placeholder={t('En una o dos frases')} onChange={(e) => setEs(e.target.value)} />
        <label className="label">{t('Enlace que lo prueba')}</label>
        <Input aria-label={t('Enlace que lo prueba')} value={evidence} maxLength={2048} placeholder="https://" onChange={(e) => setEvidence(e.target.value)} />
        <p className="muted small">{t('Su tienda, sus reglas o una noticia. Sin prueba no entra en la lista.')}</p>
        <button type="button" className="link-btn modnote-more" aria-expanded={more} onClick={() => setMore(!more)}>
          <Icon name={more ? 'chevronUp' : 'chevronDown'} size={16} /> {t('Más opciones')}
        </button>
        {more ? (
          <>
            <label className="label">{t('Gravedad')}</label>
            <Select label={t('Gravedad')} value={severity} onChange={setSeverity} options={SEVERITIES.map((x) => ({ value: x, label: SEV[x] }))} />
            <label className="label">{t('En inglés (opcional)')}</label>
            <TextArea aria-label={t('En inglés (opcional)')} rows={2} maxLength={600} value={en} onChange={(e) => setEn(e.target.value)} />
          </>
        ) : null}
      </div>
    </Modal>
  );
}

// Ajustes → Privacidad → Avisos en tu PC: the notes about servers the person
// wrote, to copy, propose or delete (nothing is sent by itself)
export function ServerReviewList() {
  const app = useApp();
  const [servers, setServers] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    const load = () =>
      call('serverreview.list')
        .then(setServers)
        .catch(() => setServers([]));
    load();
    return on('serverreview:changed', load);
  }, []);
  if (!servers || !servers.length) return null;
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
  const copy = (s) =>
    act(`copy:${s.key}`, async () => {
      await call('app.copyText', await call('serverreview.entry', s.key));
      for (const n of s.notes) await call('serverreview.setStatus', s.key, n.id, 'copied');
      app.toast(t('Copiado. Al compartirlo, agrega un enlace que lo pruebe.'), { type: 'success' });
    });
  const propose = (s) =>
    act(`gh:${s.key}`, async () => {
      const entry = await call('serverreview.entry', s.key);
      const body = `${t('Aviso propuesto para {server}.', { server: s.name })}\n\n\`\`\`json\n${entry}\n\`\`\`\n`;
      await call('app.openExternal', `${ISSUES}?${new URLSearchParams({ title: t('Aviso para el servidor {server}', { server: s.name }), body })}`);
      for (const n of s.notes) await call('serverreview.setStatus', s.key, n.id, 'copied');
    });
  const remove = async (s, n) => {
    const ok = await app.confirm({ title: t('Borrar tu aviso'), message: t('Es tu aviso sobre {mod}. No se puede deshacer.', { mod: s.name }), confirmLabel: t('Borrar'), danger: true });
    if (ok) act(`r:${s.key}:${n.id}`, () => call('serverreview.remove', s.key, n.id));
  };
  return (
    <div className="modreview">
      <h4>{t('Servidores')}</h4>
      {servers.map((s) => (
        <div key={s.key} className="modreview-mod">
          <div className="modreview-head">
            <strong>{s.name}</strong>
            {s.match.address ? <span className="muted small">{s.match.address.join(', ')}</span> : null}
            <span className="spacer" />
            <IconButton icon="copy" size={18} title={t('Copiar')} disabled={Boolean(busy)} onClick={() => copy(s)} />
            <IconButton icon="external" size={18} title={t('Proponer en GitHub')} disabled={Boolean(busy)} onClick={() => propose(s)} />
          </div>
          {s.notes.map((n) => {
            const k = kindOf(n);
            return (
              <div key={n.id} className={`modnote-item sev-${n.severity}`}>
                <Icon name={k.icon} size={18} />
                <div className="modreview-text">
                  <strong>{k.label()}</strong>
                  <span className="modnote-local">{mineLabel(n)}</span>
                  <p>{noteText(n)}</p>
                  <span className="muted small">
                    {t('Escrito el {when}', { when: formatDateTime(n.first) })}
                    {n.evidence ? (
                      <>
                        {' · '}
                        <button className="link-btn" onClick={() => call('app.openExternal', n.evidence)}>
                          {t('Ver la fuente')}
                        </button>
                      </>
                    ) : null}
                  </span>
                </div>
                <Button size="sm" variant="ghost" loading={busy === `r:${s.key}:${n.id}`} onClick={() => remove(s, n)}>
                  {t('Borrar')}
                </Button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
