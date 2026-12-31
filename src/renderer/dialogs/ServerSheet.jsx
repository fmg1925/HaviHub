// A server's page: what it says of itself, how it is right now from this
// computer, and what can be done with it. Opened by a click on it, in Descubrir
// and in Mis servidores. → 'play', 'add' or null
import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import ServerNotes from '../components/ServerNotes.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatCount } from '../lib/format.js';
import { categoryLabel, regionLabel } from '../lib/server-tags.js';

const Fact = ({ label, children }) => (
  <div className="sheet-fact">
    <span className="muted">{label}</span>
    <strong>{children}</strong>
  </div>
);

// shownAddress: the address as it may be read here (Modo streamer hides it)
export default function ServerSheet({ server: s, ping: known, shownAddress, profile, onResolve }) {
  const app = useApp();
  const address = s.address || s.ip || '';
  const [ping, setPing] = useState(known || null);
  useEffect(() => {
    if (ping || !address) return undefined;
    let alive = true;
    call('servers.ping', address).then(
      (r) => alive && setPing(r),
      () => alive && setPing({ error: true }),
    );
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- asked once, when it opens
  const up = ping && !ping.error;
  const players = up ? ping.online : s.online;
  const most = up ? ping.max : s.maxPlayers;
  const icon = s.icon || (up && ping.favicon);
  const motd = (up && ping.motd) || s.motd || '';
  const versions = s.versions || [];
  const copy = () => call('app.copyText', address).then(() => app.toast(t('IP copiada: {ip}', { ip: shownAddress || address }), { type: 'success' }), app.showError);
  return (
    <Modal
      title={s.name}
      icon="server"
      width={620}
      onClose={() => onResolve(null)}
      footer={
        <>
          {s.url ? (
            <Button variant="ghost" icon="external" onClick={() => call('app.openExternal', s.url).catch(app.showError)}>
              {t('Ver en Modrinth')}
            </Button>
          ) : null}
          <span className="spacer" />
          {!profile ? (
            <Button variant="secondary" icon="plus" onClick={() => onResolve('add')}>
              {t('Agregar a un perfil')}
            </Button>
          ) : null}
          <Button variant="primary" icon="play" onClick={() => onResolve('play')}>
            {t('Jugar')}
          </Button>
        </>
      }
    >
      <div className="server-sheet">
        <div className="sheet-head">
          {icon ? <img src={icon} alt="" className="sheet-icon" /> : <span className="sheet-icon placeholder"><Icon name="server" size={34} /></span>}
          <div className="sheet-about">
            {s.summary ? <p>{s.summary}</p> : null}
            {motd && motd.trim() !== (s.summary || '').trim() ? <p className="muted sheet-motd">{motd}</p> : null}
            <ServerNotes server={s} />
          </div>
        </div>
        <button type="button" className="sheet-address" onClick={copy} aria-label={t('Copiar la IP')}>
          <code>{shownAddress || address}</code>
          <span>
            <Icon name="copy" size={16} />
            {t('Copiar la IP')}
          </span>
        </button>
        <div className="sheet-facts">
          <Fact label={t('Estado')}>{!ping ? t('Midiendo…') : up ? t('En línea · {n} ms', { n: ping.latency }) : t('Sin respuesta')}</Fact>
          {players !== null && players !== undefined && (up || !ping) ? <Fact label={t('Jugadores')}>{most ? `${formatCount(players)} / ${formatCount(most)}` : formatCount(players)}</Fact> : null}
          {versions.length ? <Fact label={t('Versión')}>{versions.length > 1 ? `${versions[versions.length - 1]} – ${versions[0]}` : versions[0]}</Fact> : up && ping.version ? <Fact label={t('Versión')}>{ping.version}</Fact> : null}
          {s.modpack && s.modpack.name ? <Fact label={t('Modpack')}>{s.modpack.name}</Fact> : null}
          {s.region ? <Fact label={t('Región')}>{regionLabel(s.region)}</Fact> : null}
          {profile ? <Fact label={t('Perfil')}>{profile}</Fact> : null}
        </div>
        {(s.categories || []).length ? (
          <div className="sheet-chips">
            {s.categories.map((c) => (
              <span key={c} className="chip">
                {categoryLabel(c)}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
