// Mounted once: a pack dropped on the game's window, which the sandboxed game
// can't read (src/main/app/gamedrops.js), the game's questions about sites (Linux sandbox, network
// "Solo servidores y LAN": src/main/app/firewall.js), and the tests Havi Hub
// runs by itself (their crashes are on purpose: no "se cerró por un error")
import { useEffect, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button } from './ui.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';

export default function SafetyHost() {
  const app = useApp();
  const [asks, setAsks] = useState([]);
  const [drop, setDrop] = useState(null);
  useEffect(() => {
    const off1 = on('sandbox:netAsk', (q) => {
      if (!q || !q.req) return;
      if (q.done) setAsks((l) => l.filter((x) => x.req !== q.req));
      else setAsks((l) => (l.some((x) => x.req === q.req) ? l : [...l, q].slice(-5)));
    });
    const off4 = on('sandbox:netQuiet', () => app.toast(t('Los demás sitios que pida el juego en esta partida se bloquean sin preguntar. Quedan en Avanzado → Seguridad.'), { type: 'info', duration: 10000 }));
    const off3 = on('game:dropped', (d) => d && d.req && setDrop(d));
    const setLab = (s) => {
      window.havihubLab = s && !s.result && s.phase !== 'done' && s.phase !== 'cancelled' ? { id: s.id } : null;
    };
    call('lab.status').then(setLab).catch(() => {});
    const off2 = on('lab:status', setLab);
    return () => {
      off1();
      off2();
      off3();
      off4();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const q = asks[0];
  if (!q) return drop ? <DroppedPack drop={drop} app={app} onDone={() => setDrop(null)} /> : null;
  const answer = (d) => {
    setAsks((l) => l.filter((x) => x.req !== q.req));
    call('firewall.answer', q.req, d).catch(() => {});
  };
  return (
    <Modal title={t('{name} quiere conectarse a un sitio', { name: q.name })} icon="globe" width={700} onClose={() => answer('deny')} closeOnBackdrop={false}>
      <div className="stack">
        <p className="firewall-host">
          <b>{q.host}</b>
          {q.port !== 443 && q.port !== 80 ? <span className="muted">:{q.port}</span> : null}
        </p>
        <p className="muted">{t('Lo pide el juego o uno de sus mods. No se sabe cuál ni para qué.')}</p>
        <p className="muted">{t('Permítelo solo si conoces el sitio. Si no respondes en un minuto, se bloquea.')}</p>
        <div className="row-end">
          <Button variant="ghost" onClick={() => answer('always')}>
            {t('Permitir siempre en este perfil')}
          </Button>
          <Button onClick={() => answer('once')}>{t('Permitir esta vez')}</Button>
          <Button variant="primary" autoFocus onClick={() => answer('deny')}>
            {t('Bloquear')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DroppedPack({ drop, app, onDone }) {
  const pack = drop.kind === 'resourcepack';
  const answer = async (yes) => {
    onDone();
    const added = await call('gamedrops.answer', drop.req, yes).catch((e) => app.toast(e.message, { type: 'error' }));
    if (yes && added) app.toast(t('Resource pack agregado: elígelo en el juego, en Opciones → Paquetes de recursos.'), { type: 'success' });
  };
  return (
    <Modal title={t('El juego no puede leer ese archivo')} icon="shield" width={520} onClose={() => answer(false)}>
      <div className="stack">
        <p className="firewall-host selectable">{drop.file}</p>
        <p className="muted">
          {pack
            ? t('Lo soltaste en la ventana de {name}, pero el juego aislado solo ve su propia carpeta. ¿Lo copio a sus resource packs?', { name: drop.name })
            : drop.kind === 'datapack'
              ? t('Es un data pack, que va dentro de un mundo. Agrégalo desde Havi Hub: en {name}, abre Data packs y elige el mundo.', { name: drop.name })
              : t('Es una carpeta, y el juego aislado solo ve la suya. Cópiala a la carpeta resourcepacks de {name} (en el juego la abre el botón de Opciones → Paquetes de recursos).', { name: drop.name })}
        </p>
        <div className="row-end">
          {pack ? (
            <>
              <Button variant="ghost" onClick={() => answer(false)}>
                {t('Ahora no')}
              </Button>
              <Button variant="primary" onClick={() => answer(true)}>
                {t('Agregar a este perfil')}
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => answer(false)}>
              {t('Entendido')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
