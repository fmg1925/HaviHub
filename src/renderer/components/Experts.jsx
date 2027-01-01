// The settings few people need (commands, libraries, servers…), closed under
// the everyday ones. It opens by itself when one of them is in use here, and
// when the settings' search leads to one of them (pages/Settings.jsx).
import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { t } from '../lib/i18n.js';

export default function Experts({ what, inUse = false, children }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (inUse) setOpen(true);
  }, [inUse]);
  return (
    <details className="experts" open={open} onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}>
      {/* opened by hand at the bottom of the page: what it has comes into view */}
      <summary
        onClick={(e) => {
          const box = e.currentTarget.parentElement;
          if (!box.open) setTimeout(() => box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30);
        }}
      >
        <Icon name="sliders" size={20} />
        <span className="experts-text">
          <strong>{t('Para expertos')}</strong>
          <small className="muted">{what}</small>
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={20} />
      </summary>
      <div className="experts-body">{children}</div>
    </details>
  );
}
