// A profile passed to another computer on the same network
// (src/main/app/lan.js): one Havi Hub shares it with a 6-digit code, the
// other lists what is shared nearby, types the code and imports it.
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Checkbox, Empty, Input, Progress, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import RefreshButton from '../components/RefreshButton.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { radio } from '../lib/focus.js';
import { formatSize } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import * as actions from '../lib/actions.js';

// Sharing on the local network, as the "Red local" choice of "Compartir
// perfil": what it says and the buttons under it, before and while sharing.
export function useLanShare(instance, onClose) {
  const app = useApp();
  const [status, setStatus] = useState(null);
  const [worlds, setWorlds] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call('lan.shareStatus').then((s) => setStatus(s && s.id === instance.id ? s : null), () => {});
    return on('lan:share', (s) => setStatus(s && s.id === instance.id ? s : null));
  }, [instance.id]);

  const start = async () => {
    setBusy(true);
    try {
      setStatus(await call('lan.share', instance.id, { includeWorlds: worlds }));
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    await call('lan.stopShare').catch(() => {});
    setStatus(null);
  };
  // the minutes left go down while it is open
  const [, tick] = useState(0);
  const sharing = Boolean(status);
  useEffect(() => {
    if (!sharing) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, [sharing]);
  const minutes = status ? Math.max(0, Math.round((status.endsAt - Date.now()) / 60000)) : 0;

  const footer = status ? (
    <>
      <Button variant="ghost" onClick={onClose}>
        {t('Seguir en segundo plano')}
      </Button>
      <Button variant="danger" onClick={stop}>
        {t('Dejar de compartir')}
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={onClose}>
        {t('Cancelar')}
      </Button>
      <Button variant="primary" loading={busy} disabled={busy} onClick={start}>
        {t('Compartir')}
      </Button>
    </>
  );

  const body = !status ? (
    <>
      <p>{t('Pásalo a otro PC de tu red con un código de 6 cifras.')}</p>
      <p className="muted">{t('Va sin cifrar, con tus servidores y sin tus datos (Java, comandos): úsalo solo en redes de confianza.')}</p>
      <Checkbox checked={worlds} onChange={setWorlds} label={t('Incluir los mundos')} />
    </>
  ) : status.preparing ? (
    <>
      <p>{t('Preparando el perfil…')}</p>
      <Progress indeterminate />
    </>
  ) : (
    <div className="stack lan-share">
      <ol className="lan-steps">
        <li>{t('En el otro equipo, ve a Importar → «Desde la red local».')}</li>
        <li>{t('Elige {name}.', { name: instance.name })}</li>
        <li>{t('Escribe este código:')}</li>
      </ol>
      <div className="lan-code">{status.code.replace(/(\d{3})(\d{3})/, '$1 $2')}</div>
      <p>{t('El mismo código sirve para todos: pueden usarlo varios a la vez, o más tarde.')}</p>
      {status.addresses && status.addresses.length ? <p className="muted">{t('En el otro equipo, el perfil tiene que aparecer desde {ip}.', { ip: status.addresses.join(', ') })}</p> : null}
      <p className="muted">
        {formatSize(status.size)} · {status.downloads === 1 ? t('Recibido 1 vez') : t('Recibido {n} veces', { n: status.downloads })} · {status.active ? <>{status.active === 1 ? t('Enviando a 1 equipo') : t('Enviando a {n} equipos', { n: status.active })} · </> : null}
        {t('Se deja de compartir en {n} min', { n: minutes })}
      </p>
      {status.wrong ? <p className="bench-note bench-warn">{status.wrong === 1 ? t('1 código incorrecto. Con 30, se deja de compartir.') : t('{n} códigos incorrectos. Con 30, se deja de compartir.', { n: status.wrong })}</p> : null}
    </div>
  );

  return { sharing, footer, body };
}

export function LanReceiveDialog({ onResolve }) {
  const app = useApp();
  const [found, setFound] = useState(null);
  const [pick, setPick] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const gone = useRef(false); // closed: what was arriving is not imported

  useEffect(() => {
    let alive = true;
    gone.current = false;
    call('lan.listen')
      .then((l) => alive && setFound(l))
      .catch((e) => {
        app.showError(e);
        if (alive) setFound([]);
      });
    const timer = setInterval(() => call('lan.found').then((l) => alive && setFound(l), () => {}), 2000);
    const off1 = on('lan:found', (l) => alive && setFound(l));
    const off2 = on('lan:progress', (p) => alive && setProgress(p));
    return () => {
      alive = false;
      gone.current = true;
      call('lan.cancelReceive').catch(() => {});
      clearInterval(timer);
      off1();
      off2();
      call('lan.stopListening').catch(() => {});
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // "Actualizar": the search from the start. The others say what they share every
  // 2 s, so it goes on turning until they had the time to.
  const refresh = async () => {
    setFound(await call('lan.refresh'));
    await new Promise((r) => setTimeout(r, 2600));
    if (gone.current) return [];
    const l = await call('lan.found');
    setFound(l);
    return l;
  };

  const chosen = (found || []).find((f) => f.key === pick);
  const receive = async () => {
    if (chosen && chosen.twin) {
      const ok = await app.confirm({
        title: t('¿Es ese el otro PC?'),
        message: t('Hay dos iguales en tu red. Elegiste el de {ip}: comprueba que sea la dirección que muestra el otro PC, junto al código.', { ip: chosen.address }),
        confirmLabel: t('Sí, es ese'),
        cautious: true,
      });
      if (!ok || gone.current) return;
    }
    setBusy(true);
    let file = null;
    try {
      const r = await call('lan.receive', pick, code.replace(/\s/g, ''));
      file = r.path;
      if (gone.current) return;
      const done = await actions.importArchive(app, { path: file });
      if (done && !gone.current) {
        onResolve(done);
        await actions.showPackResult(app, done, t('Importación'));
        app.navigate({ page: 'instance', id: done.id, tab: 'content', sub: 'mods' });
      }
    } catch (e) {
      app.showError(e);
    } finally {
      if (file) call('lan.discard', file).catch(() => {});
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Modal
      title={t('Recibir un perfil de la red local')}
      icon="download"
      width={560}
      closeOnBackdrop={false}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" loading={busy} disabled={busy || !chosen || code.replace(/\s/g, '').length !== 6} onClick={receive}>
            {t('Recibir')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="lan-head">
          <p className="muted">{t('Perfiles que comparten otros PCs de tu red.')}</p>
          {busy ? null : <RefreshButton variant="text" size={18} label={t('Actualizar')} onRefresh={refresh} describe={(l) => (l.length ? t('Lista actualizada') : '')} />}
        </div>
        {found === null ? (
          <Spinner />
        ) : !found.length ? (
          <Empty icon="share" title={t('Buscando…')} text={t('En el otro PC: ⋮ en el perfil → «Compartir perfil» → «Red local». ¿No aparece? Revisa la red y el firewall.')} />
        ) : (
          <ul className="lan-list" role="radiogroup" aria-label={t('Perfiles que comparten otros PCs de tu red.')}>
            {found.map((f) => (
              <li key={f.key} className={pick === f.key ? 'active' : ''} {...radio(pick === f.key, () => setPick(f.key))} onClick={() => setPick(f.key)}>
                <Icon name="cube" size={22} />
                <div>
                  <b>{f.name}</b>
                  <b>{f.address}</b>
                  <small className="muted">
                    {[f.mc, f.loader].filter(Boolean).join(' · ')} · {formatSize(f.size)} · {t('desde {pc}', { pc: f.from || f.address })}
                  </small>
                  {f.twin ? <small className="lan-twin">{t('Hay dos iguales: elige el de la dirección que muestra el otro PC.')}</small> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {chosen ? (
          <label className="stack">
            <span className="label">{t('Código del otro equipo')}</span>
            <Input aria-label={t('Código del otro equipo')} value={code} maxLength={7} inputMode="numeric" autoFocus placeholder="123 456" onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && !busy && code.replace(/\s/g, '').length === 6 && receive()} />
          </label>
        ) : null}
        {progress && progress.waiting ? (
          <>
            <p className="muted">{t('Otros lo están recibiendo. Empieza solo en cuanto haya lugar.')}</p>
            <Progress indeterminate />
          </>
        ) : null}
        {progress && progress.total ? <Progress value={progress.got / progress.total} /> : null}
      </div>
    </Modal>
  );
}
