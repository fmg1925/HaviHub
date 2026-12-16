// A quiet mark of how proven a project is (shared/trust.js): a small shield
// with one to three dots, and why in its tip. On the project page it says
// the level in words too. Never a warning: both sites review every project.
import Icon from './Icon.jsx';
import { t } from '../lib/i18n.js';
import { trustOf } from '../../shared/trust.js';

const LEVEL = { 3: () => t('Confianza alta'), 2: () => t('Confianza media'), 1: () => t('Poco conocido') };
const REASON = {
  millions: () => t('Lo usan millones de personas'),
  many: () => t('Lo usa mucha gente'),
  few: () => t('Todavía lo usa poca gente'),
  updated: () => t('Se actualiza seguido'),
  stale: () => t('No se actualiza hace más de un año'),
  new: () => t('Es muy nuevo'),
  open: () => t('Su código es abierto'),
};

export function trustTip(tr) {
  const lines = tr.reasons.map((r) => `${r.good ? '✓' : '·'} ${REASON[r.id] ? REASON[r.id]() : ''}`);
  return `${LEVEL[tr.level]()}\n${lines.join('\n')}`;
}

export default function TrustMark({ p, label = false, className = '' }) {
  const tr = trustOf(p);
  if (!tr) return null;
  return (
    <span className={`trust-mark lvl-${tr.level} ${className}`} data-tip={trustTip(tr)} aria-label={LEVEL[tr.level]()}>
      <Icon name="shield" size={14} />
      <span className="trust-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {label ? <span className="trust-label">{LEVEL[tr.level]()}</span> : null}
    </span>
  );
}
