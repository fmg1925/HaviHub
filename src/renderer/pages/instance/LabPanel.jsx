// Tests Havi Hub runs by itself in a profile (src/main/app/lab.js): which
// mod makes the game crash, how many FPS each mod costs, and which Java runs
// it best. Each one opens the game several times; the profile goes back to
// how it was after each test.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Help, Pills, Progress, Spinner } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { checkMods } from '../../lib/modCheck.js';
import { t, tm } from '../../lib/i18n.js';

const num = (v, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
const signed = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(0)}`);

const KIND_NAME = {
  bisect: () => t('Buscando el mod que cierra el juego'),
  fpsCost: () => t('Midiendo cuánto cuesta cada mod'),
  javaTune: () => t('Probando versiones de Java'),
};

export default function LabPanel({ instance, focus }) {
  const app = useApp();
  const [status, setStatus] = useState(null);
  const [test, setTest] = useState('menu');
  const [mods, setMods] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    call('lab.status').then(setStatus, () => {});
    return on('lab:status', setStatus);
  }, []);
  useEffect(() => {
    if (focus && ref.current) ref.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus]);
  useEffect(() => {
    if (!picking || mods) return;
    call('content.list', instance.id, 'mods')
      .then((r) => setMods((r.items || []).filter((m) => m.enabled && !m.isDir && /\.jar$/i.test(m.baseName)).sort((a, b) => b.size - a.size)))
      .catch(() => setMods([]));
  }, [picking, mods, instance.id]);

  const start = async (kind, opts) => {
    const ok = await app.confirm({
      title: KIND_NAME[kind](),
      message: t('{name} se abre y se cierra solo varias veces. Tarda unos minutos: no toques nada. Al final queda como estaba.', { name: instance.name }),
      confirmLabel: t('Empezar'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      // (it plays with the profile's mods: looked at first, as when playing)
      if (!(await checkMods(app, instance))) return;
      setStatus(await call('lab.start', kind, instance.id, opts));
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };

  const mine = status && status.id === instance.id;
  const other = status && !mine && !status.result && status.phase !== 'done' && status.phase !== 'cancelled';
  const modded = Boolean(instance.loader);

  if (mine && status.result) return <LabResult instance={instance} status={status} innerRef={ref} />;
  if (mine)
    return (
      <section className="bench-card bench-run" ref={ref}>
        <h3>
          <Icon name="bug" size={20} /> {KIND_NAME[status.kind] ? KIND_NAME[status.kind]() : status.kind}
        </h3>
        <p className="bench-text">
          {status.phase === 'preparing'
            ? t('Preparando…')
            : status.phase === 'cancelling'
              ? t('Deteniendo…')
              : t('Prueba {i} de unas {n}', { i: status.step || 1, n: status.total || '?' })}
          {status.current ? ` · ${status.current}` : ''}
          {status.kind === 'bisect' && status.suspects ? ` · ${status.suspects === 1 ? t('1 mod sospechoso') : t('{n} mods sospechosos', { n: status.suspects })}` : ''}
        </p>
        <Progress value={status.total ? Math.min(1, ((status.step || 1) - 1) / status.total) : 0} indeterminate={!status.total} />
        <p className="bench-note">{t('No toques nada: el juego se abre y se cierra solo.')}</p>
        <div className="bench-actions">
          <Button icon="stop" disabled={status.phase === 'cancelling'} onClick={() => call('lab.cancel')}>
            {t('Detener')}
          </Button>
        </div>
      </section>
    );

  return (
    <section className="bench-card lab-card" ref={ref}>
      <h3>
        <Icon name="bug" size={20} /> {t('Pruebas automáticas')}
      </h3>
      <p className="bench-text">{t('Abren el juego varias veces y luego dejan el perfil como estaba.')}</p>
      {other ? <p className="bench-note bench-warn">{t('Ya se está probando otro perfil ({name}).', { name: status.name })}</p> : null}
      <div className={`lab-option ${focus === 'bisect' ? 'focus' : ''}`}>
        <div>
          <b>{t('Encontrar el mod que cierra el juego')}</b>
          <p className="bench-note">
            {t('Quita mods por mitades hasta dar con el culpable.')} <Help text={t('Con 200 mods son unas 9 pruebas.')} />
          </p>
          <Pills
            value={test}
            onChange={setTest}
            options={[
              { value: 'menu', label: t('Se cierra al abrir') },
              { value: 'world', label: t('Se cierra al entrar en un mundo') },
            ]}
          />
        </div>
        <Button variant={focus === 'bisect' ? 'primary' : 'secondary'} disabled={!modded || busy || other} onClick={() => start('bisect', { test })}>
          {t('Empezar')}
        </Button>
      </div>
      <div className="lab-option">
        <div>
          <b>{t('Qué mods bajan los FPS')}</b>
          <p className="bench-note">
            {t('Mide el perfil sin cada mod, uno a uno: unos 2 minutos por mod.')} <Help text={t('Usa el mundo de prueba. Si no eliges, mide los 8 mods más grandes, sin contar los que solo ayudan a otros mods.')} />
          </p>
          <Button size="sm" variant="ghost" icon={picking ? 'chevronUp' : 'chevronDown'} onClick={() => setPicking(!picking)}>
            {chosen.length === 1 ? t('1 mod elegido') : chosen.length ? t('{n} mods elegidos', { n: chosen.length }) : t('Elegir los mods')}
          </Button>
          {picking ? (
            mods === null ? (
              <Spinner />
            ) : (
              <div className="lab-mods">
                {mods.map((m) => (
                  <Checkbox key={m.baseName} checked={chosen.includes(m.baseName)} disabled={!chosen.includes(m.baseName) && chosen.length >= 12} onChange={(v) => setChosen((l) => (v ? [...l, m.baseName] : l.filter((x) => x !== m.baseName)))} label={m.name || m.baseName} />
                ))}
              </div>
            )
          ) : null}
        </div>
        <Button disabled={!modded || busy || other} onClick={() => start('fpsCost', { files: chosen })}>
          {t('Empezar')}
        </Button>
      </div>
      <div className={`lab-option ${focus === 'javaTune' ? 'focus' : ''}`}>
        <div>
          <b>{t('La mejor Java para este perfil')}</b>
          <p className="bench-note">
            {t('Prueba cada Java instalada y elige la que da menos tirones.')} <Help text={t('También prueba otras formas de limpiar la memoria (G1, ZGC, Shenandoah). Gana la que da menos tirones.')} />
          </p>
        </div>
        <Button variant={focus === 'javaTune' ? 'primary' : 'secondary'} disabled={busy || other} onClick={() => start('javaTune', {})}>
          {t('Empezar')}
        </Button>
      </div>
    </section>
  );
}

function LabResult({ instance, status, innerRef }) {
  const app = useApp();
  const r = status.result;
  const close = () => call('lab.dismiss').catch(() => {});
  const [applied, setApplied] = useState(null);
  const best = useMemo(() => (r.kind === 'javaTune' ? r.variants.find((v) => v.key === r.best) : null), [r]);

  const disable = async (file) => {
    try {
      await call('lab.disableMod', instance.id, file);
      app.toast(t('Mod desactivado.'), { type: 'success' });
    } catch (e) {
      app.showError(e);
    }
  };
  const apply = async (v) => {
    try {
      if (await call('lab.applyJava', instance.id, v.cfg)) {
        setApplied(v.key);
        app.toast(t('Ajustes de Java aplicados al perfil.'), { type: 'success' });
      }
    } catch (e) {
      app.showError(e);
    }
  };

  let body = null;
  if (status.phase === 'cancelled') body = <p className="bench-text">{t('Prueba detenida. El perfil quedó como estaba.')}</p>;
  else if (r.error) body = <p className="bench-note bench-warn">{tm(r.error, r.i18n)}</p>;
  else if (r.kind === 'bisect') {
    body = r.culprit ? (
      <>
        <p className="bench-text">{r.tests === 1 ? t('El juego se cierra por {mod}. Sin él abre bien (1 prueba).', { mod: r.culprit.name }) : t('El juego se cierra por {mod}. Sin él abre bien ({n} pruebas).', { mod: r.culprit.name, n: r.tests })}</p>
        <p className="lab-culprit">
          <Icon name="bug" size={20} /> <b>{r.culprit.name}</b> <span className="muted">{r.culprit.file}</span>
        </p>
        {r.culprit.needed.length ? <p className="bench-note">{t('Estos mods lo necesitan: {list}', { list: r.culprit.needed.map((m) => m.name).join(', ') })}</p> : null}
        <p className="bench-note">{t('Prueba otra versión del mod, o quítalo.')}</p>
        <div className="bench-actions">
          <Button variant="primary" onClick={() => disable(r.culprit.file)}>
            {t('Desactivarlo')}
          </Button>
        </div>
      </>
    ) : r.why === 'not-reproduced' ? (
      <p className="bench-text">{t('El juego abrió bien con todos los mods. Si se cierra al entrar en un mundo, prueba esa opción.')}</p>
    ) : r.why === 'no-mod' ? (
      <p className="bench-text">{t('El problema no es un mod: el juego se cierra también sin ellos. Mira el error en la Consola, o la Java del perfil.')}</p>
    ) : (
      <>
        <p className="bench-text">{t('El error aparece solo cuando estos mods están juntos:')}</p>
        <ul>
          {(r.suspects || []).map((m) => (
            <li key={m.file}>{m.name}</li>
          ))}
        </ul>
      </>
    );
  } else if (r.kind === 'fpsCost') {
    body = (
      <>
        <p className="bench-text">{t('Con todos los mods: {avg} FPS de promedio, {low} en los momentos más lentos.', { avg: num(r.base.avg), low: num(r.base.p1) })}</p>
        <table className="bench-table">
          <thead>
            <tr>
              <th>{t('Sin el mod')}</th>
              <th>FPS</th>
              <th>{t('1% bajo')}</th>
              <th title={t('FPS que se ganan al quitarlo')}>{t('Diferencia')}</th>
            </tr>
          </thead>
          <tbody>
            {r.mods.map((m) => (
              <tr key={m.file}>
                <td>
                  {m.name}
                  {m.off ? <small className="muted"> {m.off === 1 ? t('(y 1 que lo necesita)') : t('(y {n} que lo necesitan)', { n: m.off })}</small> : null}
                </td>
                <td>{m.stats ? num(m.stats.avg) : '—'}</td>
                <td>{m.stats ? num(m.stats.p1) : '—'}</td>
                <td className={m.cost && m.cost.avg > 0 ? 'better' : m.cost && m.cost.avg < 0 ? 'worse' : ''}>{m.cost ? signed(m.cost.avg) : t('no midió')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="bench-note">{t('Una diferencia de menos del 5% no significa nada.')}</p>
      </>
    );
  } else if (r.kind === 'javaTune') {
    body = (
      <>
        {best ? <p className="bench-text">{best.key === 'current' ? t('Lo que ya usa el perfil es lo mejor.') : t('Lo mejor para este perfil: {label}.', { label: best.label })}</p> : <p className="bench-text">{t('Ninguna prueba llegó a medirse.')}</p>}
        <table className="bench-table">
          <thead>
            <tr>
              <th>Java</th>
              <th>FPS</th>
              <th>{t('1% bajo')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {r.variants.map((v) => (
              <tr key={v.key} className={v.key === r.best ? 'best' : ''}>
                <td>{v.key === 'current' ? t('Como está ahora') : v.label}</td>
                <td>{v.stats ? num(v.stats.avg) : t('no abrió')}</td>
                <td>{v.stats ? num(v.stats.p1) : '—'}</td>
                <td>
                  {v.cfg && v.stats ? (
                    <Button size="sm" variant={v.key === r.best ? 'primary' : 'ghost'} disabled={applied === v.key} onClick={() => apply(v)}>
                      {applied === v.key ? t('Aplicada') : t('Usar esta')}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  }
  return (
    <section className="bench-card" ref={innerRef}>
      <div className="bench-head">
        <h3>
          <Icon name="checkCircle" size={20} /> {KIND_NAME[r.kind] ? KIND_NAME[r.kind]() : t('Prueba automática')}
        </h3>
        <Button variant="ghost" onClick={close}>
          {t('Cerrar')}
        </Button>
      </div>
      {body}
    </section>
  );
}
