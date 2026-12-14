// Havi Hub's notes about a server (pay to win, scams, gambling…), as tags in
// the server lists; a click shows them all, each with the link to its
// evidence. And the dialog to propose one for the list.
import { useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button, Input, Select, TextArea } from './ui.jsx';
import Icon from './Icon.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { noteText } from '../lib/modnotes.js';
import { useServerNotes, SERVER_NOTE_KIND, SERVER_NOTE_HINT } from '../lib/servernotes.js';
import { KINDS, SEVERITIES, hostOf, serverEntry } from '../../shared/servernotes.js';

const ISSUES = 'https://github.com/havihub/HaviHub/issues/new';
const kindOf = (n) => SERVER_NOTE_KIND[n.kind] || SERVER_NOTE_KIND.other;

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
      <p className="muted small">{notes.some((n) => n.own) ? t('Los avisos salen de la lista que Havi Hub escribe a mano o de lo que el servidor dice de sí mismo en Modrinth, cada uno con su fuente. No impiden entrar al servidor.') : t('Avisos escritos a mano por Havi Hub, cada uno con su fuente. No impiden entrar al servidor.')}</p>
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
          <button key={n.kind} type="button" className={`modnote sev-${n.severity}`} data-tip={noteText(n)} onClick={open}>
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
  const host = hostOf(server.address || server.ip);
  const name = server.name || host;
  const okSource = /^https:\/\/[^\s]+$/.test(evidence.trim());
  const ready = es.trim() && okSource;
  const entry = () => serverEntry({ name, address: host, slug: server.slug, kind, severity, es, en, evidence });
  const SEV = { danger: t('Grave (rojo)'), warn: t('Cuidado (amarillo)'), info: t('Informativo') };

  const copy = async () => {
    await call('app.copyText', entry());
    app.toast(t('Copiado: pégalo en src/shared/server-notes.json.'), { type: 'success' });
    onResolve(true);
  };
  const propose = async () => {
    const body = `${t('Aviso propuesto para {server}.', { server: name })}\n\n\`\`\`json\n${entry()}\n\`\`\`\n`;
    await call('app.openExternal', `${ISSUES}?${new URLSearchParams({ title: t('Aviso para el servidor {server}', { server: name }), body })}`);
    onResolve(true);
  };

  return (
    <Modal
      title={t('Proponer un aviso para {server}', { server: name })}
      icon="tag"
      width={560}
      onClose={() => onResolve(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(false)}>
            {t('Cancelar')}
          </Button>
          <Button variant="flat" icon="copy" disabled={!ready} onClick={copy}>
            {t('Copiar para la lista')}
          </Button>
          <Button variant="primary" icon="external" disabled={!ready} onClick={propose}>
            {t('Proponer en GitHub')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <label className="label">{t('Tipo de aviso')}</label>
        <Select value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: SERVER_NOTE_KIND[k].label() }))} />
        <p className="muted small">{SERVER_NOTE_HINT[kind]()}</p>
        <label className="label">{t('Gravedad')}</label>
        <Select value={severity} onChange={setSeverity} options={SEVERITIES.map((s) => ({ value: s, label: SEV[s] }))} />
        <label className="label">{t('Qué pasa, en una o dos frases')}</label>
        <TextArea rows={3} maxLength={600} value={es} onChange={(e) => setEs(e.target.value)} />
        <label className="label">{t('En inglés (opcional)')}</label>
        <TextArea rows={2} maxLength={600} value={en} onChange={(e) => setEn(e.target.value)} />
        <label className="label">{t('Fuente (enlace https)')}</label>
        <Input value={evidence} maxLength={2048} placeholder="https://" onChange={(e) => setEvidence(e.target.value)} />
        <p className="muted small">{t('Sin una fuente que lo pruebe (su tienda, sus reglas, una noticia) el aviso no entra en la lista. La propuesta lleva la dirección del servidor ({host}); en GitHub la lees antes de enviarla.', { host })}</p>
      </div>
    </Modal>
  );
}
