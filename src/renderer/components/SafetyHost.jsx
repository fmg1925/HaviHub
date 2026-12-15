// Mounted once: the game's questions about sites (Linux sandbox, network
// "Solo servidores y LAN": src/main/app/firewall.js), and the tests Havi Hub
// runs by itself (their crashes are on purpose: no "se cerró por un error")
import { useEffect, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button } from './ui.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';

export default function SafetyHost() {
  const [asks, setAsks] = useState([]);
  useEffect(() => {
    const off1 = on('sandbox:netAsk', (q) => {
      if (!q || !q.req) return;
      if (q.done) setAsks((l) => l.filter((x) => x.req !== q.req));
      else setAsks((l) => (l.some((x) => x.req === q.req) ? l : [...l, q].slice(-5)));
    });
    const setLab = (s) => {
      window.havihubLab = s && !s.result && s.phase !== 'done' && s.phase !== 'cancelled' ? { id: s.id } : null;
    };
    call('lab.status').then(setLab).catch(() => {});
    const off2 = on('lab:status', setLab);
    return () => {
      off1();
      off2();
    };
  }, []);
  const q = asks[0];
  if (!q) return null;
  const answer = (d) => {
    setAsks((l) => l.filter((x) => x.req !== q.req));
    call('firewall.answer', q.req, d).catch(() => {});
  };
  return (
    <Modal title={t('{name} quiere conectarse a un sitio', { name: q.name })} icon="globe" width={500} onClose={() => answer('deny')} closeOnBackdrop={false}>
      <div className="stack">
        <p className="firewall-host">
          <b>{q.host}</b>
          {q.port !== 443 && q.port !== 80 ? <span className="muted">:{q.port}</span> : null}
        </p>
        <p className="muted">{t('Este perfil solo puede conectarse a servidores, a la red local y a Mojang y Microsoft. Un servidor o un mod pide ahora esta página web: por ejemplo, el paquete de recursos de un servidor o la skin de otro jugador.')}</p>
        <p className="muted">{t('Permítelo solo si conoces el sitio. Si no respondes en un minuto, se bloquea.')}</p>
        <div className="row-end">
          <Button variant="ghost" onClick={() => answer('deny')}>
            {t('Bloquear')}
          </Button>
          <Button onClick={() => answer('once')}>{t('Permitir esta vez')}</Button>
          <Button variant="primary" onClick={() => answer('always')}>
            {t('Permitir siempre en este perfil')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
