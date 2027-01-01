// Safety: the profile's mods that no platform knows and what their code shows
// (src/main/security.js, jarinfo.js), what its games did when recorded
// (activity.js: files read and written outside the game, connections,
// programs started, by mod) and, in the Linux sandbox, the sites its games
// asked for (app/firewall.js). And the notes Havi Hub found about its mods,
// waiting to be reviewed (main/modreview.js), as in Ajustes → Privacidad.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Help, IconButton, Pills, Spinner, Toggle } from '../../components/ui.jsx';
import NetworkSelect from '../../components/NetworkSelect.jsx';
import Icon from '../../components/Icon.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on, platform } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { formatDateTime, formatSize } from '../../lib/format.js';
import { RISK_LABEL, PLACE_LABEL, signText } from '../../lib/safety.js';
import { NET_HINTS, netModeOf, sandboxOn } from '../../lib/sandbox.js';
import ModReviewSection from '../../components/ModReviewSection.jsx';

export default function SafetyTab({ instance }) {
  return (
    <div className="bench-tab safety-tab">
      <UnknownMods instance={instance} />
      <ModReviewSection profileId={instance.id} />
      <Activity instance={instance} />
      <Network instance={instance} />
    </div>
  );
}

function UnknownMods({ instance }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setList(null);
    setError('');
    call('security.unknown', instance.id)
      .then(setList)
      .catch((e) => setError(e.message || String(e))); // never "all well" for what could not be looked at
  }, [instance.id]);
  return (
    <section className="bench-card">
      <h3>
        <Icon name="shield" size={20} /> {t('Mods desconocidos')}
        <Help text={t('Busca trucos típicos del malware en su código, sin ejecutarlo. Una señal no significa que el mod sea malo.')} />
      </h3>
      <p className="bench-text">{t('Mods que no están en Modrinth ni en CurseForge, revisados por dentro.')}</p>
      {error ? (
        <Empty icon="alert" title={t('No se pudo cargar ahora.')} text={error} />
      ) : list === null ? (
        <Spinner />
      ) : !list.length ? (
        <Empty icon="checkCircle" title={t('Todo en orden')} text={t('Todos sus mods vienen de Modrinth o CurseForge.')} />
      ) : (
        <ul className="safety-list">
          {list.map((m) => (
            <li key={m.file} className={`risk-${m.risk}`}>
              <div className="safety-row">
                <span className={`risk-badge risk-${m.risk}`}>{m.unread ? t('No se pudo leer') : RISK_LABEL[m.risk] ? RISK_LABEL[m.risk]() : m.risk}</span>
                <b>{m.name}</b>
                <small className="muted">{m.file}</small>
              </div>
              {m.claims ? <p className="muted">{t('Según el perfil, viene de {source}, pero el archivo no se reconoció.', { source: m.claims === 'curseforge' ? 'CurseForge' : 'Modrinth' })}</p> : null}
              {m.signs && m.signs.length ? (
                <ul className="modcheck-signs">
                  {m.signs.map((s) => (
                    <li key={s}>{signText(s)}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const KIND = {
  read: () => t('Leyó'),
  write: () => t('Escribió'),
  net: () => t('Se conectó a'),
  exec: () => t('Inició'),
};

function Activity({ instance }) {
  const app = useApp();
  const [enabled, setEnabled] = useState(null);
  const [runs, setRuns] = useState(null);
  const [pick, setPick] = useState(0);
  const [scope, setScope] = useState('outside');

  const load = useCallback(() => {
    call('activity.enabled', instance.id)
      .then(setEnabled)
      .catch(() => setEnabled(false));
    call('activity.list', instance.id)
      .then(setRuns)
      .catch(() => setRuns([]));
  }, [instance.id]);
  useEffect(() => {
    load();
    return on('activity:recorded', (p) => p && p.id === instance.id && load());
  }, [load, instance.id]);

  const run = runs && runs[pick];
  const items = useMemo(() => {
    if (!run) return [];
    // inside the game folder is what mods do all the time: shown only when asked
    const l = run.items.filter((x) => scope === 'all' || x.kind === 'net' || x.kind === 'exec' || (x.place && x.place !== 'game'));
    const order = { exec: 0, net: 1, write: 2, read: 3 };
    return l.sort((a, b) => order[a.kind] - order[b.kind] || (a.mod || '~').localeCompare(b.mod || '~') || b.n - a.n).slice(0, 400);
  }, [run, scope]);

  const toggle = async (v) => {
    try {
      await call('activity.setEnabled', instance.id, v);
      setEnabled(v);
    } catch (e) {
      app.showError(e);
    }
  };

  return (
    <section className="bench-card">
      <div className="bench-head">
        <h3>
          <Icon name="eye" size={20} /> {t('Vigilar lo que hacen los mods')}
          <Help text={t('Casi no afecta al rendimiento. Necesita Java 14 o más nueva.')} />
        </h3>
        {enabled !== null ? <Toggle label={t('Vigilar lo que hacen los mods')} checked={enabled} onChange={toggle} /> : null}
      </div>
      <p className="bench-text">{t('Qué archivos tocan, a qué se conectan y qué programas abren. Solo queda en tu PC.')} {t('Un mod malicioso puede esconderse o culpar a otro.')}</p>
      {runs === null ? (
        <Spinner />
      ) : !runs.length ? (
        <Empty icon="eye" title={t('Aún no hay nada')} text={enabled ? t('Juega una partida y aparecerá aquí.') : t('Actívalo y juega una partida.')} />
      ) : (
        <>
          <div className="bench-head">
            <Pills value={pick} onChange={setPick} options={runs.slice(0, 5).map((r, i) => ({ value: i, label: formatDateTime(r.startedAt) }))} />
            <Pills
              value={scope}
              onChange={setScope}
              options={[
                { value: 'outside', label: t('Fuera del juego') },
                { value: 'all', label: t('Todo') },
              ]}
            />
            <IconButton icon="trash" title={t('Borrar lo anotado')} onClick={() => call('activity.clear', instance.id).then(load, app.showError)} />
          </div>
          {!run.recorded ? <p className="bench-note bench-warn">{t('Esa partida no se anotó: usaba una Java anterior a la 14 o se cerró muy pronto.')}</p> : null}
          {run.dropped ? <p className="bench-note">{run.dropped === 1 ? t('Hubo tanto movimiento que 1 cosa quedó fuera.') : t('Hubo tanto movimiento que {n} cosas quedaron fuera.', { n: run.dropped })}</p> : null}
          {run.recorded && !items.length ? <p className="muted">{t('No se anotó nada fuera de lo normal.')}</p> : null}
          {items.length ? (
            <table className="bench-table activity-table">
              <thead>
                <tr>
                  <th>{t('Mod')}</th>
                  <th>{t('Qué')}</th>
                  <th>{t('Dónde')}</th>
                  <th>{t('Veces')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((x, i) => (
                  <tr key={i} className={`act-${x.kind}`}>
                    <td title={x.classes.join('\n')}>{x.mod || <span className="muted">{x.classes[0] ? x.classes[0].split('.').slice(0, -1).join('.') : '?'}</span>}</td>
                    <td>{KIND[x.kind] ? KIND[x.kind]() : x.kind}</td>
                    <td className="activity-target" title={x.target}>
                      {x.target}
                      {x.place && x.place !== 'game' && PLACE_LABEL[x.place] ? <span className="bench-tag">{PLACE_LABEL[x.place]()}</span> : null}
                    </td>
                    <td>
                      {x.n}
                      {x.bytes ? <small className="muted"> · {formatSize(x.bytes)}</small> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </>
      )}
    </section>
  );
}

// the network this profile's game gets (its own, or the general one), and
// with "servers and LAN only", the sites it asked for
function Network({ instance }) {
  const app = useApp();
  const sb = (app.config && app.config.sandbox) || {};
  if (!sandboxOn(sb) || (platform !== 'linux' && platform !== 'win32') || (sb.off || []).includes(instance.id)) return null;
  const mode = netModeOf(sb, instance.id);
  return (
    <>
      <section className="bench-card safety-net">
        <div className="bench-head">
          <h3>
            <Icon name="globe" size={20} /> {t('Red del juego')}
          </h3>
          <NetworkSelect id={instance.id} sb={sb} />
        </div>
        <p className="bench-text">{NET_HINTS[mode] ? NET_HINTS[mode]() : null} {t('Se aplica la próxima vez que juegues.')}</p>
      </section>
      {(platform === 'linux' || platform === 'win32') && mode === 'games' ? <Sites instance={instance} /> : null}
    </>
  );
}

const DECISION = {
  asked: () => t('Preguntado'),
  once: () => t('Permitido una vez'),
  always: () => t('Permitido siempre'),
  deny: () => t('Bloqueado'),
  timeout: () => t('Bloqueado (sin respuesta)'),
};

function Sites({ instance }) {
  const app = useApp();
  const [r, setR] = useState(null);
  const load = useCallback(() => {
    call('firewall.report', instance.id)
      .then(setR)
      .catch(() => setR({ allowed: [], seen: [] }));
  }, [instance.id]);
  useEffect(() => {
    load();
    const off1 = on('sandbox:netAsk', load);
    const off2 = on('config:changed', load);
    return () => {
      off1();
      off2();
    };
  }, [load]);
  const set = (host, v) => call('firewall.setAllowed', instance.id, host, v).then(load, app.showError);
  if (!r) return null;
  return (
    <section className="bench-card">
      <h3>
        <Icon name="globe" size={20} /> {t('Sitios que pidió el juego')}
      </h3>
      <p className="bench-text">{t('Antes de abrir un sitio nuevo te pregunta.')}</p>
      {r.allowed.length ? (
        <ul className="safety-list">
          {r.allowed.map((h) => (
            <li key={h}>
              <div className="safety-row">
                <span className="risk-badge risk-none">{t('Permitido')}</span>
                <b>{h}</b>
                <Button size="sm" variant="ghost" onClick={() => set(h, false)}>
                  {t('Quitar')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {r.seen.filter((x) => !r.allowed.includes(x.host)).length ? (
        <ul className="safety-list">
          {r.seen
            .filter((x) => !r.allowed.includes(x.host))
            .map((x) => (
              <li key={x.host}>
                <div className="safety-row">
                  <span className={`risk-badge ${x.decision === 'once' ? 'risk-low' : 'risk-medium'}`}>{DECISION[x.decision] ? DECISION[x.decision]() : x.decision}</span>
                  <b>{x.host}</b>
                  <small className="muted">{formatDateTime(x.at)}</small>
                  <Button size="sm" variant="ghost" onClick={() => set(x.host, true)}>
                    {t('Permitir siempre')}
                  </Button>
                </div>
              </li>
            ))}
        </ul>
      ) : null}
      {!r.allowed.length && !r.seen.length ? <p className="muted">{t('El juego no ha pedido ningún sitio.')}</p> : null}
    </section>
  );
}
