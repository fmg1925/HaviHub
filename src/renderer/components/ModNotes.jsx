// Havi Hub's notes about a mod (telemetry, ads, incompatible…), as tags on
// its card: in the searches and in a profile's list. A click shows them all,
// each with the link to its evidence.
import { Modal } from './Modal.jsx';
import { Button } from './ui.jsx';
import Icon from './Icon.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { useNotesFor, NOTE_KIND, noteText } from '../lib/modnotes.js';

function ModNotesDialog({ title, notes, onResolve }) {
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
                {n.with ? <span className="muted"> · {t('con {mods}', { mods: n.with.join(', ') })}</span> : null}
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
      <p className="muted small">{t('Avisos escritos a mano por Havi Hub, cada uno con su fuente. No impiden instalar ni usar el mod.')}</p>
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
          <button key={n.kind} type="button" className={`modnote sev-${n.severity} ${compact ? 'compact' : ''}`} data-tip={noteText(n)} onClick={open} onContextMenu={(e) => e.stopPropagation()}>
            <Icon name={k.icon} size={14} />
            {compact ? null : k.label()}
          </button>
        );
      })}
    </span>
  );
}
