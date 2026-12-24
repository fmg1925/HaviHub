// Playing with friends, wherever Havi Hub is:
//   - "Invitar" in the profile's header (both layouts) while its game is in a
//     server or a world opened to LAN: the invite, copied to paste in Discord;
//   - a world opened to LAN here: where friends reach it, network by network
//     (home, Radmin VPN, Hamachi, ZeroTier, Tailscale), to copy and send;
//   - a friend asks on Discord to join: yes or no;
//   - a friend's "Unirse" clicked on Discord: the profile to join with, and in.
import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button, IconButton } from './ui.jsx';
import Icon from './Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { enterWith } from '../lib/actions.js';
import { needsWelcome } from '../lib/welcome.js';

const netLabel = (r) => r.label || t('Tu red de casa');

const LOADER_NAMES = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

// what is pasted in Discord: where the game is, and the version to join with
function inviteText(instance, where, reach, net) {
  const loader = instance.loader ? LOADER_NAMES[instance.loader.id] || instance.loader.name || '' : '';
  const version = ['Minecraft', instance.mcVersion, loader].filter(Boolean).join(' ');
  if (reach.length) return [t('¡Vente a jugar! Mi mundo está abierto ({version}):', { version }), ...reach.map((r) => `\`${r.address}\` (${netLabel(r)})`)].join('\n');
  const { host, port } = where.server;
  // a friend's world: only for who is on that network
  if (net) return `${t('¡Vente a jugar! Estamos en un mundo abierto a LAN ({version}):', { version })}\n\`${host}:${port}\` (${netLabel(net)})`;
  return t('¡Vente a jugar! Estoy en {server} ({version}).', { server: `\`${host}${port === 25565 ? '' : `:${port}`}\``, version });
}

// only while the profile's game is somewhere a friend can join: never in a
// world of one player
export function InviteButton({ instance, layout }) {
  const app = useApp();
  const [at, setAt] = useState(null);
  useEffect(() => {
    let alive = true;
    setAt(null);
    call('game.where', instance.id)
      .then((r) => alive && setAt(r))
      .catch(() => {});
    const off = on('game:where', (r) => r.id === instance.id && setAt(r));
    return () => {
      alive = false;
      off();
    };
  }, [instance.id]);
  const where = at && at.where;
  const reach = (at && at.reach) || [];
  if (!app.running.has(instance.id) || !where || !(reach.length || where.server)) return null;
  const invite = () => navigator.clipboard.writeText(inviteText(instance, where, reach, at.net)).then(() => app.toast(t('Invitación copiada. Pégala en Discord.'), { type: 'success' }), app.showError);
  return (
    <button className={`pack-update-btn invite-btn ${layout === 'modrinth' ? 'mr' : 'cf'}`} onClick={invite} data-tip={t('Invitar a tus amigos por Discord')} aria-label={t('Invitar a tus amigos por Discord')}>
      <span className="puc-icon">
        <Icon name="userPlus" size={18} />
      </span>
      <span className="puc-text">{t('Invitar')}</span>
    </button>
  );
}

function WorldOpenDialog({ name, reach, onResolve }) {
  const app = useApp();
  const copy = (a) => {
    navigator.clipboard.writeText(a).then(() => app.toast(t('Dirección copiada'), { type: 'success' }), app.showError);
  };
  return (
    <Modal
      title={t('Tu mundo está abierto')}
      icon="globe"
      onClose={() => onResolve(null)}
      width={560}
      footer={
        <Button variant="primary" onClick={() => onResolve(null)}>
          {t('Entendido')}
        </Button>
      }
    >
      <p className="sid-note">{name ? t('Tus amigos entran a tu mundo de {name} con una de estas direcciones en Multijugador → Conexión directa.', { name }) : t('Tus amigos entran con una de estas direcciones en Multijugador → Conexión directa.')}</p>
      <div className="reach-list">
        {reach.map((r) => (
          <div key={r.address} className="reach-row">
            <span className={`net-chip net-${r.kind}`}>{netLabel(r)}</span>
            <code className="reach-address">{r.address}</code>
            {r.repeated ? <span className="muted reach-note">{t('También aparece solo en su lista de LAN')}</span> : <span className="reach-note" />}
            <IconButton icon="copy" title={t('Copiar')} onClick={() => copy(r.address)} />
          </div>
        ))}
      </div>
      <p className="muted reach-foot">
        <Icon name="info" size={16} />
        {t('Cada amigo usa la de la red que comparten.')}
      </p>
    </Modal>
  );
}

export default function PlayTogether() {
  const app = useApp();
  const ref = useRef(app);
  ref.current = app;
  // a world already announced in this game: once per opening
  const told = useRef(new Map());
  useEffect(() => {
    const offs = [
      on('game:where', ({ id, where, reach }) => {
        const a = ref.current;
        const port = where && where.lan ? where.lan.port : 0;
        if (!port) return told.current.delete(id);
        if (told.current.get(id) === port || !reach || !reach.length) return;
        told.current.set(id, port);
        const inst = a.instances.find((i) => i.id === id);
        const name = inst ? inst.name : '';
        a.toast(t('Tu mundo está abierto en tu red.'), {
          type: 'success',
          duration: 15000,
          action: { label: t('Ver direcciones'), onClick: () => a.openDialog(WorldOpenDialog, { name, reach }) },
        });
      }),
      on('discord:pending', () => readyRef.current && take()),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  // what came from Discord waits in the main process: the window can be put
  // away in the tray, just opening, or still in the welcome
  const ready = Boolean(app.appState && app.instancesLoaded && !needsWelcome(app.config));
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const take = async () => {
    const { join, asks } = await call('discord.takePending').catch(() => ({ join: null, asks: [] }));
    for (const ask of asks) answer(ref.current, ask);
    if (join) joinFriend(ref.current, join);
  };
  useEffect(() => {
    if (ready) take();
  }, [ready]);
  return null;
}

// a friend asks to join: yes or no
async function answer(app, { userId, name }) {
  const yes = await app.confirm({
    title: t('{name} quiere unirse a tu partida', { name: name || t('Alguien') }),
    message: t('Si aceptas, Discord le pasa la dirección de tu partida.'),
    confirmLabel: t('Aceptar'),
    cancelLabel: t('Rechazar'),
    cautious: true, // it comes while the person types elsewhere: nothing they press by habit says yes
    icon: 'users',
  });
  call('discord.answerJoin', userId, Boolean(yes)).catch(app.showError);
}

// a friend's "Unirse": the profile to join with, and in
async function joinFriend(app, to) {
  const { default: JoinGameDialog } = await import('../dialogs/JoinGameDialog.jsx');
  const r = await app.openDialog(JoinGameDialog, { to: { ...to, title: t('Unirse a la partida de tu amigo') } });
  if (r) enterWith(app, r);
}
