// Playing with friends, wherever Havi Hub is:
//   - a world opened to LAN here: where friends reach it, network by network
//     (home, Radmin VPN, Hamachi, ZeroTier, Tailscale), to copy and send;
//   - a friend asks on Discord to join: yes or no;
//   - a friend's "Unirse" clicked on Discord: the profile to join with, and in.
import { useEffect, useRef } from 'react';
import { Modal } from './Modal.jsx';
import { Button, IconButton } from './ui.jsx';
import Icon from './Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';

const netLabel = (r) => r.label || t('Tu red de casa');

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
      <p className="sid-note">{name ? t('Tus amigos pueden entrar a tu mundo de {name} con estas direcciones (Multijugador → Conexión directa).', { name }) : t('Tus amigos pueden entrar a tu mundo con estas direcciones (Multijugador → Conexión directa).')}</p>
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
        {t('Cada amigo usa la dirección de la red que comparten. En la red de casa también lo ven en su lista de LAN.')}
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
        a.toast(t('Tu mundo está abierto en tu red. Tus amigos pueden entrar con tu dirección.'), {
          type: 'success',
          duration: 15000,
          action: { label: t('Ver direcciones'), onClick: () => a.openDialog(WorldOpenDialog, { name, reach }) },
        });
      }),
      on('discord:joinRequest', async ({ userId, name }) => {
        const a = ref.current;
        const yes = await a.confirm({
          title: t('{name} quiere unirse a tu partida', { name: name || t('Alguien') }),
          message: t('Si aceptas, Discord le pasa la dirección de tu partida para que entre.'),
          confirmLabel: t('Aceptar'),
          cancelLabel: t('Rechazar'),
          icon: 'users',
        });
        call('discord.answerJoin', userId, Boolean(yes)).catch(() => {});
      }),
      on('discord:join', async (to) => {
        const a = ref.current;
        const { default: JoinGameDialog } = await import('../dialogs/JoinGameDialog.jsx');
        const r = await a.openDialog(JoinGameDialog, { to: { ...to, title: t('Unirse a la partida de tu amigo') } });
        if (r) a.launch(r.id, { server: r.server });
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  return null;
}
