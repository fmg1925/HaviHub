// Worlds and servers to start straight into (the arrow next to "Play").
import Icon from './Icon.jsx';
import { MenuHeader } from './Menu.jsx';
import { Spinner } from './ui.jsx';
import { confirmServer } from './ServerNotes.jsx';
import { useApp } from '../lib/store.jsx';
import { t } from '../lib/i18n.js';
import { formatDate, maskIp, maskServerName } from '../lib/format.js';
import { useServerNotes } from '../lib/servernotes.js';
import { MODE_LABEL } from '../pages/instance/WorldsTab.jsx';

// A server marked as a scam asks before entering, like the Servers page
function ServerItem({ s, mask, instance, onClose }) {
  const app = useApp();
  const notes = useServerNotes(s);
  const name = mask ? maskServerName(s.name, s.ip) : s.name;
  const enter = async () => {
    onClose();
    if (await confirmServer(app, { ...s, name }, notes)) app.launch(instance.id, { server: s.ip });
  };
  return (
    <button className="play-row" onClick={enter}>
      {s.icon ? <img loading="lazy" decoding="async" src={s.icon} alt="" /> : <span className="play-row-icon"><Icon name="server" size={24} /></span>}
      <span className="play-row-main">
        <strong>{name}</strong>
        <small>{mask ? maskIp(s.ip) : s.ip}</small>
      </span>
    </button>
  );
}

export default function PlayDropdown({ instance, worlds, servers, onClose }) {
  const app = useApp();
  const mask = !app.config || !app.config.privacy || app.config.privacy.maskServerIps !== false;
  return (
    <div className="play-menu">
      <MenuHeader>{t('Un jugador')}</MenuHeader>
      {worlds && worlds.length ? (
        worlds.slice(0, 8).map((w) => (
          <button key={w.folder} className="play-row" onClick={() => (onClose(), app.launch(instance.id, { world: w.folder }))}>
            {w.icon ? <img loading="lazy" decoding="async" className="world-thumb" src={w.icon} alt="" /> : <span className="play-row-icon world-thumb"><Icon name="globe" size={22} /></span>}
            <span className="play-row-main">
              <strong>{w.levelName}</strong>
              <small>{w.hardcore ? t('Extremo') : MODE_LABEL()[w.gameMode] || w.gameMode}</small>
            </span>
            <span className="play-row-date">{formatDate(w.lastPlayed)}</span>
          </button>
        ))
      ) : (
        <div className="play-empty">{worlds ? t('Sin mundos todavía') : <Spinner size={16} />}</div>
      )}
      <MenuHeader>{t('Multijugador')}</MenuHeader>
      {servers && servers.length ? (
        servers.slice(0, 8).map((s) => (
          <ServerItem key={s.index} s={s} mask={mask} instance={instance} onClose={onClose} />
        ))
      ) : (
        <div className="play-empty">{servers ? t('Sin servidores guardados') : <Spinner size={16} />}</div>
      )}
    </div>
  );
}
