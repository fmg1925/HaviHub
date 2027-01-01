// Havi Hub's notes about a mod (telemetry, ads, incompatible…), as tags on
// its card: in the searches and in a profile's list. A click shows them all,
// each with the link to its evidence.
import { useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button, Input, Select, Spinner, TextArea } from './ui.jsx';
import Icon from './Icon.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { useNotesFor, useModNotes, notesOf, NOTE_KIND, NOTE_HINT, noteText } from '../lib/modnotes.js';
import { KINDS, SEVERITIES, modEntry } from '../../shared/modnotes.js';

const ISSUES = 'https://github.com/havihub/HaviHub/issues/new';

// where a note that isn't in Havi Hub's list comes from: a recorded game,
// or the person, who wrote it to propose it (main/modreview.js)
const localLabel = (n) => (n.own ? (n.status === 'copied' ? t('Tuyo · compartido') : t('Tuyo · sin enviar')) : t('Visto en tu PC · por revisar'));

function ModNotesDialog({ title, notes, onResolve }) {
  const app = useApp();
  const local = notes.some((n) => n.local);
  const review = () => {
    onResolve(false);
    app.navigate({ page: 'settings', section: 'privacy', focus: 'modreview' });
  };
  return (
    <Modal
      title={t('Avisos sobre {mod}', { mod: title })}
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
          const k = NOTE_KIND[n.kind] || NOTE_KIND.other;
          return (
            <div key={i} className={`modnote-item sev-${n.severity}`}>
              <Icon name={k.icon} size={20} />
              <div>
                <strong>{k.label()}</strong>
                {n.local ? <span className="modnote-local">{localLabel(n)}</span> : null}
                {n.with ? <span className="muted"> · {t('con {mods}', { mods: n.with.join(', ') })}</span> : null}
                <p>{noteText(n)}</p>
                {n.evidence ? (
                  <button className="link-btn" onClick={() => call('app.openExternal', n.evidence)}>
                    {t('Ver la fuente')}
                  </button>
                ) : !n.local || n.own ? (
                  <span className="muted small">{t('Sin enlace: se ve al abrir el modpack.')}</span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {notes.some((n) => !n.local) ? <p className="muted small">{t('Son solo avisos: puedes instalarlo y usarlo igual.')}</p> : null}
      {local ? (
        <p className="muted small">
          {t('Los "por revisar" salen de tus partidas y pueden ser normales.')}{' '}
          <button className="link-btn" onClick={review}>
            {t('Revisar')}
          </button>
        </p>
      ) : null}
    </Modal>
  );
}

// item: a project of a search, or a mod of a profile; compact: only icons
export default function ModNotes({ item, title, compact = false, className = '' }) {
  const app = useApp();
  const notes = useNotesFor(item);
  if (!notes.length) return null;
  const kinds = [...new Map(notes.map((n) => [n.kind, n])).values()];
  const open = (e) => {
    e.stopPropagation();
    e.preventDefault();
    app.openDialog(ModNotesDialog, { title: title || (item && (item.title || item.name)) || '', notes });
  };
  return (
    <span className={`modnotes ${className}`}>
      {kinds.map((n) => {
        const k = NOTE_KIND[n.kind] || NOTE_KIND.other;
        return (
          <button key={n.kind} type="button" className={`modnote sev-${n.severity} ${n.local ? 'local' : ''} ${compact ? 'compact' : ''}`} data-tip={n.local ? `${localLabel(n)}: ${noteText(n)}` : noteText(n)} aria-label={compact ? `${k.label()}: ${noteText(n)}` : undefined} onClick={open} onContextMenu={(e) => e.stopPropagation()}>
            <Icon name={k.icon} size={14} />
            {compact ? null : k.label()}
          </button>
        );
      })}
    </span>
  );
}

// Each mod of a list with its notes ({ item, name, notes }), worst first
function withNotes(idx, items) {
  const out = [];
  for (const it of items || []) {
    const notes = notesOf(idx, it);
    if (notes.length) out.push({ item: it, name: it.title || it.name || it.file || '?', notes });
  }
  const rank = (n) => SEVERITIES.indexOf(n.severity) * 100 + KINDS.indexOf(n.kind);
  return out.sort((a, b) => rank(a.notes[0]) - rank(b.notes[0]) || a.name.localeCompare(b.name));
}

// The notes of many mods, mod by mod
function ModsNotesDialog({ title, mods, onResolve }) {
  return (
    <Modal title={title} icon="alert" width={640} onClose={() => onResolve(false)} footer={<Button variant="primary" onClick={() => onResolve(false)}>{t('Cerrar')}</Button>}>
      {!mods.length ? (
        <p className="muted">{t('Ninguno de sus mods tiene avisos.')}</p>
      ) : (
        <div className="modnotes-mods">
          {mods.map((m) => (
            <div key={`${m.name}:${m.item.key || m.item.baseName || m.item.id || ''}`} className="modnotes-mod">
              <strong>{m.name}</strong>
              <div className="modnotes-list">
                {m.notes.map((n, i) => {
                  const k = NOTE_KIND[n.kind] || NOTE_KIND.other;
                  return (
                    <div key={i} className={`modnote-item sev-${n.severity}`}>
                      <Icon name={k.icon} size={18} />
                      <div>
                        <strong>{k.label()}</strong>
                        {n.local ? <span className="modnote-local">{localLabel(n)}</span> : null}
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
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// A summary of the notes of many mods (a modpack's, a profile's): one tag per
// kind, with how many mods have it; a click shows them mod by mod
export function ModsNotesSummary({ items, title, className = '' }) {
  const app = useApp();
  const idx = useModNotes();
  const mods = useMemo(() => withNotes(idx, items), [idx, items]);
  if (!mods.length) return null;
  const kinds = new Map();
  for (const m of mods) {
    for (const n of m.notes) {
      const k = kinds.get(n.kind) || { kind: n.kind, severity: n.severity, names: new Set(), local: true };
      if (SEVERITIES.indexOf(n.severity) < SEVERITIES.indexOf(k.severity)) k.severity = n.severity;
      if (!n.local) k.local = false;
      k.names.add(m.name);
      kinds.set(n.kind, k);
    }
  }
  const list = [...kinds.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  const open = (e) => {
    e.stopPropagation();
    app.openDialog(ModsNotesDialog, { title, mods });
  };
  return (
    <span className={`modnotes ${className}`}>
      {list.map((k) => {
        const info = NOTE_KIND[k.kind] || NOTE_KIND.other;
        const names = [...k.names];
        return (
          <button key={k.kind} type="button" className={`modnote sev-${k.severity} ${k.local ? 'local' : ''}`} data-tip={`${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}`} onClick={open}>
            <Icon name={info.icon} size={14} />
            {info.label()}
            {names.length > 1 ? <span className="modnote-n">{names.length}</span> : null}
          </button>
        );
      })}
    </span>
  );
}

// A modpack's mods and their notes, read from the pack before installing it
export function ModpackModsNotesDialog({ project, onResolve }) {
  const idx = useModNotes();
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    call('platforms.modpackContents', { source: project.source, projectId: project.id })
      .then((r) => alive && setEntries(r.entries || []))
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [project.source, project.id]);
  const title = t('Avisos de los mods de {name}', { name: project.title });
  if (error || !entries || !idx) {
    return (
      <Modal title={title} icon="alert" width={640} onClose={() => onResolve(false)} footer={<Button variant="primary" onClick={() => onResolve(false)}>{t('Cerrar')}</Button>}>
        {error ? <p>{error.message || String(error)}</p> : (
          <div className="mp-content-state">
            <Spinner />
            <p className="muted">{t('Leyendo el contenido del modpack…')}</p>
          </div>
        )}
      </Modal>
    );
  }
  return <ModsNotesDialog title={title} mods={withNotes(idx, entries)} onResolve={onResolve} />;
}

// To propose a note for Havi Hub's list about a mod or a modpack
// (item: { name, source, id, slug, modId }; pack: it is a modpack): the
// entry, to copy or to send as an issue on GitHub (read before it is sent).
// A modpack's note may go without a link: what it lacks or what it brings
// shows only on opening it, and its page often doesn't say
export function ProposeModNoteDialog({ item, pack, onResolve }) {
  const app = useApp();
  const [kind, setKind] = useState('other');
  const [severity, setSeverity] = useState('warn');
  const [es, setEs] = useState('');
  const [en, setEn] = useState('');
  const [evidence, setEvidence] = useState('');
  const [more, setMore] = useState(false);
  const link = evidence.trim();
  const ready = es.trim() && (/^https:\/\/[^\s]+$/.test(link) || (pack && !link));
  const [busy, setBusy] = useState('');
  const entry = () => modEntry({ ...item, kind, severity, es, en, evidence });
  const SEV = { danger: t('Grave (rojo)'), warn: t('Cuidado (amarillo)'), info: t('Informativo') };
  // kept in Havi Hub with the notes in review (Ajustes → Privacidad), sent
  // or not: it shows on its cards, and can be copied, proposed or exported
  // later. Copied or proposed now, it is kept as such
  const keep = (status) =>
    call('modreview.add', { ...item, pack: Boolean(pack) }, { kind, severity, text: { es: es.trim(), en: en.trim() }, evidence: link }).then((r) => (status && r ? call('modreview.setStatus', r.key, r.id, status) : r));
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
    const body = `${t('Aviso propuesto para {mod}.', { mod: item.name })}\n\n\`\`\`json\n${entry()}\n\`\`\`\n`;
    await call('app.openExternal', `${ISSUES}?${new URLSearchParams({ title: t('Aviso para {mod}', { mod: item.name }), body })}`);
    await keep('copied');
  });
  return (
    <Modal
      title={t('Proponer un aviso para {mod}', { mod: item.name })}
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
          <Button variant="flat" icon="external" disabled={!ready || Boolean(busy)} loading={busy === 'gh'} onClick={propose} data-tip={t('Se abre en GitHub para que lo revises antes de enviarlo.')}>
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
        <Select label={t('Tipo de aviso')} value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: NOTE_KIND[k].label() }))} />
        <p className="muted small">{NOTE_HINT[kind]()}</p>
        <label className="label">{t('Qué pasa')}</label>
        <TextArea aria-label={t('Qué pasa')} rows={3} maxLength={600} value={es} placeholder={t('En una o dos frases')} onChange={(e) => setEs(e.target.value)} />
        <label className="label">{pack ? t('Enlace que lo prueba (opcional)') : t('Enlace que lo prueba')}</label>
        <Input aria-label={pack ? t('Enlace que lo prueba (opcional)') : t('Enlace que lo prueba')} value={evidence} maxLength={2048} placeholder="https://" onChange={(e) => setEvidence(e.target.value)} />
        <p className="muted small">{pack ? t('Un enlace o un video. Si solo se ve al abrir el modpack, déjalo vacío.') : t('Un enlace a su código o a su página. Sin prueba no entra en la lista.')}</p>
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
