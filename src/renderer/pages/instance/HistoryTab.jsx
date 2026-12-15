// History: the profile as it was before each game, each update and each
// test (src/main/history.js). Going back to a point puts its mods, packs and
// settings as they were; the profile as it is now is kept first, so going
// back can be undone. Worlds and screenshots are not in the history.
import { useCallback, useEffect, useState } from 'react';
import { Button, Empty, IconButton, Spinner } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { formatDateTime, formatSize } from '../../lib/format.js';
import { REASON_LABEL } from '../../lib/safety.js';

const fileName = (rel) => rel.split('/').pop();

function Changes({ c }) {
  if (!c) return null;
  const parts = [];
  if (c.added.length) parts.push(t('{n} añadidos', { n: c.added.length }));
  if (c.removed.length) parts.push(t('{n} quitados', { n: c.removed.length }));
  if (c.changed.length) parts.push(t('{n} cambiados', { n: c.changed.length }));
  if (c.disabled.length) parts.push(t('{n} desactivados', { n: c.disabled.length }));
  if (c.enabled.length) parts.push(t('{n} activados', { n: c.enabled.length }));
  if (c.settings) parts.push(t('{n} archivos de ajustes', { n: c.settings }));
  return <span className="muted">{parts.length ? parts.join(' · ') : t('Sin cambios')}</span>;
}

function ChangeList({ c }) {
  const groups = [
    ['added', t('Se añadirán'), 'plus'],
    ['removed', t('Se quitarán'), 'minus'],
    ['changed', t('Volverán a su versión de entonces'), 'history'],
    ['enabled', t('Se activarán'), 'checkCircle'],
    ['disabled', t('Se desactivarán'), 'xCircle'],
  ];
  const any = groups.some(([k]) => c[k].length) || c.settings;
  if (!any) return <p className="muted">{t('El perfil ya está igual que en este punto.')}</p>;
  return (
    <div className="history-preview">
      {groups.map(([k, label, icon]) =>
        c[k].length ? (
          <div key={k}>
            <h5>
              <Icon name={icon} size={16} /> {label}
            </h5>
            <ul>
              {c[k].map((rel) => (
                <li key={rel} title={rel}>
                  {fileName(rel)}
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {c.settings ? <p className="muted">{t('Y {n} archivos de ajustes (config, opciones del juego).', { n: c.settings })}</p> : null}
      {c.more ? <p className="muted">{t('Y {n} cambios más.', { n: c.more })}</p> : null}
    </div>
  );
}

export default function HistoryTab({ instance }) {
  const app = useApp();
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState(null);
  const running = app.running.has(instance.id);

  const load = useCallback(() => {
    call('history.list', instance.id)
      .then(setList)
      .catch(() => setList([]));
    call('history.size')
      .then(setSize)
      .catch(() => {});
  }, [instance.id]);

  useEffect(() => {
    load();
    return on('history:changed', (p) => p && p.id === instance.id && load());
  }, [load, instance.id]);

  const show = async (p) => {
    if (open === p.id) {
      setOpen(null);
      return;
    }
    setOpen(p.id);
    setPreview(null);
    setPreview(await call('history.preview', instance.id, p.id).catch(() => null));
  };

  const save = async () => {
    const label = await app.prompt({ title: t('Guardar un punto'), label: t('Nombre'), placeholder: t('Por ejemplo «antes de probar shaders»'), maxLength: 80, confirmLabel: t('Guardar') });
    if (label === null || label === undefined) return;
    setBusy(true);
    try {
      await call('history.save', instance.id, label);
      app.toast(t('Punto guardado.'), { type: 'success' });
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (p) => {
    const ok = await app.confirm({
      title: t('¿Volver a este punto?'),
      message: t('Los mods, packs y ajustes de {name} quedarán como estaban el {date}. Lo que tienes ahora se guarda antes como un punto, así que puedes deshacerlo. Los mundos no cambian.', { name: instance.name, date: formatDateTime(p.at) }),
      confirmLabel: t('Volver a este punto'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await call('history.restore', instance.id, p.id);
      if (r.missing && r.missing.length) app.toast(t('Listo, pero faltaban {n} archivos que ya no se pueden recuperar.', { n: r.missing.length }), { type: 'warning', duration: 9000 });
      else app.toast(t('El perfil volvió a ese punto.'), { type: 'success' });
      setOpen(null);
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };

  const rename = async (p) => {
    const label = await app.prompt({ title: t('Renombrar punto'), label: t('Nombre'), value: p.label, maxLength: 80, confirmLabel: t('Renombrar') });
    if (label === null || label === undefined) return;
    await call('history.rename', instance.id, p.id, label).catch(app.showError);
    load();
  };

  const clear = async () => {
    if (!(await app.confirm({ title: t('Vaciar el historial'), message: t('Se borran todos los puntos de {name} y las copias que solo usaban ellos. El perfil no cambia.', { name: instance.name }), confirmLabel: t('Vaciar'), danger: true }))) return;
    await call('history.clear', instance.id).catch(app.showError);
  };

  const remove = async (p) => {
    if (!(await app.confirm({ title: t('Eliminar punto'), message: p.label || formatDateTime(p.at), confirmLabel: t('Eliminar'), danger: true }))) return;
    await call('history.remove', instance.id, p.id).catch(app.showError);
  };

  return (
    <div className="bench-tab history-tab">
      <section className="bench-card">
        <div className="bench-head">
          <h3>
            <Icon name="history" size={20} /> {t('Historial del perfil')}
          </h3>
          <Button icon="plus" loading={busy} disabled={busy} onClick={save}>
            {t('Guardar un punto')}
          </Button>
          {list && list.length ? <IconButton icon="trash" title={t('Vaciar el historial de este perfil')} onClick={clear} /> : null}
        </div>
        <p className="bench-text">{t('Havi Hub guarda cómo estaba el perfil antes de cada partida, de cada actualización y de cada prueba automática: sus mods, resource packs, shaders y ajustes. Si algo deja de funcionar, vuelve a un punto anterior. Los mundos no se guardan aquí.')}</p>
        {size ? <p className="bench-note">{t('El historial de todos los perfiles ocupa {size} (los archivos que comparten los perfiles no cuentan dos veces).', { size: formatSize(size.bytes) })}</p> : null}
        {running ? <p className="bench-note bench-warn">{t('Cierra el juego para volver a un punto.')}</p> : null}
        {list === null ? (
          <Spinner />
        ) : !list.length ? (
          <Empty icon="history" title={t('Todavía no hay puntos')} text={t('El primero se guarda la próxima vez que juegues.')} />
        ) : (
          <ul className="history-list">
            {list.map((p, i) => (
              <li key={p.id} className={open === p.id ? 'open' : ''}>
                <div className="history-row" onClick={() => show(p)}>
                  <Icon name={open === p.id ? 'chevronUp' : 'chevronDown'} size={18} />
                  <div className="history-main">
                    <b>{p.label || (REASON_LABEL[p.reason] ? REASON_LABEL[p.reason]() : p.reason)}</b>
                    <small>
                      {formatDateTime(p.at)} · {t('{n} mods', { n: p.counts.mods })}
                      {i < list.length - 1 ? ' · ' : ''}
                      {i < list.length - 1 ? <Changes c={p.changes} /> : null}
                    </small>
                  </div>
                  {i === 0 ? <span className="bench-tag">{t('El más reciente')}</span> : null}
                  <IconButton icon="edit" title={t('Renombrar')} onClick={(e) => (e.stopPropagation(), rename(p))} />
                  <IconButton icon="trash" title={t('Eliminar')} onClick={(e) => (e.stopPropagation(), remove(p))} />
                </div>
                {open === p.id ? (
                  <div className="history-detail">
                    {preview === null ? <Spinner /> : <ChangeList c={preview} />}
                    <div className="bench-actions">
                      <Button variant="primary" icon="history" disabled={busy || running} onClick={() => restore(p)}>
                        {t('Volver a este punto')}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
