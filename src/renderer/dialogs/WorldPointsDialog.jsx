// Restore points of one world (main/prism/worldpoints.js): the world as it
// was, to go back to, or to open as a world of its own next to it. Going back
// keeps what the world has now as another point first, so it can be undone.
// Same dialog in both layouts.
import { useCallback, useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, IconButton, Empty, Spinner, Toggle } from '../components/ui.jsx';
import { Popover, MenuItem, MenuSeparator, useContextMenu } from '../components/Menu.jsx';
import Icon from '../components/Icon.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatDateTime, formatSize, timeAgo } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import { toTrash } from '../lib/trash.js';

const KIND = {
  auto: { icon: 'history', label: () => t('Al cerrar el juego') },
  mine: { icon: 'star', label: () => t('Guardado por ti') },
  undo: { icon: 'shield', label: () => t('Antes de volver a un punto') },
};

export default function WorldPointsDialog({ instance, world, onResolve }) {
  const app = useApp();
  const menu = useContextMenu();
  const [points, setPoints] = useState(null);
  const [used, setUsed] = useState(0);
  const [busy, setBusy] = useState('');
  const [changed, setChanged] = useState(false);
  const auto = app.config.worldPoints !== false;
  // a world that isn't there (and hasn't come back yet): nothing to keep of it
  const [gone, setGone] = useState(Boolean(world.gone));

  const load = useCallback(
    () =>
      call('worlds.points', instance.id, world.folder)
        .then((l) => {
          setPoints(l);
          call('worlds.pointsSize', instance.id, world.folder).then(setUsed, () => {});
        })
        .catch(() => setPoints([])),
    [instance.id, world.folder],
  );
  useEffect(() => {
    load();
    return on('worldpoints:changed', (e) => e.id === instance.id && load());
  }, [load, instance.id]);

  const run = async (key, fn) => {
    setBusy(key);
    try {
      return await fn();
    } catch (e) {
      app.showError(e);
      return null;
    } finally {
      setBusy('');
      load();
    }
  };

  const saveNow = async () => {
    const name = await app.prompt({ title: t('Guardar un punto'), label: t('Nombre (opcional)'), placeholder: t('Antes de la base nueva'), confirmLabel: t('Guardar'), maxLength: 60, optional: true });
    if (name === null || name === undefined) return;
    const p = await run('save', () => call('worlds.savePoint', instance.id, world.folder, name));
    if (p) {
      setChanged(true);
      app.toast(t('Punto guardado.'), { type: 'success' });
    }
  };

  const goBack = async (p) => {
    const when = formatDateTime(p.at);
    const ok = await app.confirm({
      title: t('Volver a este punto'),
      message: gone ? t('"{world}" vuelve como estaba el {when}.', { world: world.levelName, when }) : t('"{world}" queda como estaba el {when}. Lo de ahora se guarda como otro punto.', { world: world.levelName, when }),
      confirmLabel: t('Volver a este punto'),
    });
    if (!ok) return;
    const r = await run(p.id, () => call('worlds.restorePoint', instance.id, world.folder, p.id));
    if (!r) return;
    setChanged(true);
    setGone(false);
    app.toast(t('"{world}" volvió al {when}.', { world: world.levelName, when }), {
      type: 'success',
      duration: 10000,
      action: r.undo
        ? {
            label: t('Deshacer'),
            onClick: () =>
              call('worlds.restorePoint', instance.id, world.folder, r.undo)
                .then(() => app.toast(t('Listo: el mundo quedó como antes.'), { type: 'success' }))
                .catch(app.showError),
          }
        : undefined,
    });
  };

  const openApart = async (p) => {
    const dest = await run(p.id, () => call('worlds.openPoint', instance.id, world.folder, p.id, formatDateTime(p.at).replace(/[/:]/g, '-')));
    if (dest) {
      setChanged(true);
      app.toast(t('Abierto como "{name}", junto a tus otros mundos.', { name: dest }), { type: 'success' });
    }
  };

  const rename = async (p) => {
    const name = await app.prompt({ title: t('Ponerle nombre'), label: t('Nombre'), value: p.name || '', confirmLabel: t('Guardar'), maxLength: 60, optional: true });
    if (name === null || name === undefined) return;
    await run(p.id, () => call('worlds.renamePoint', instance.id, world.folder, p.id, name));
  };

  const remove = async (p) => {
    const ok = await app.confirm({ title: t('Eliminar punto'), message: t('¿Eliminar el punto del {when}? Se moverá a la papelera.', { when: formatDateTime(p.at) }), confirmLabel: t('Eliminar'), danger: true });
    if (ok) await run(p.id, () => toTrash(app, (opts) => call('worlds.removePoint', instance.id, world.folder, p.id, opts)));
  };

  return (
    <Modal
      className="wp-dialog"
      icon="history"
      width={620}
      title={t('Puntos de "{world}"', { world: world.levelName })}
      onClose={() => onResolve(changed)}
      footer={
        <>
          <label className="wp-auto">
            <Toggle label={t('Guardar un punto al cerrar el juego')} checked={auto} onChange={(v) => app.updateConfig({ worldPoints: v }).catch(app.showError)} />
            <span>{t('Guardar un punto al cerrar el juego')}</span>
          </label>
          <span className="spacer" />
          <Button variant="secondary" onClick={() => onResolve(changed)}>
            {t('Cerrar')}
          </Button>
        </>
      }
    >
      <div className="wp-head">
        <p>
          {t('Cada punto guarda el mundo como estaba. Si algo sale mal, vuelve a uno.')}
          {used && points && points.length ? (
            <>
              <br />
              <span className="muted">{t('Ocupan {size} en total: lo que no cambió se guarda una sola vez.', { size: formatSize(used) })}</span>
            </>
          ) : null}
        </p>
        {gone ? null : (
          <Button variant="primary" icon="plus" loading={busy === 'save'} disabled={Boolean(busy)} onClick={saveNow}>
            {t('Guardar un punto')}
          </Button>
        )}
      </div>
      {!points ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : points.length === 0 ? (
        <Empty icon="history" title={t('Todavía no hay puntos')} text={auto ? t('Se guarda uno cada vez que juegas este mundo.') : t('Guarda uno antes de algo arriesgado.')} />
      ) : (
        <div className="wp-list">
          {points.map((p) => {
            const k = KIND[p.kind] || KIND.auto;
            return (
              <div key={p.id} className={`wp-row ${p.kind}`} onContextMenu={(e) => menu.show(e, p)}>
                <span className="wp-ico">
                  <Icon name={k.icon} size={18} />
                </span>
                <div className="wp-main">
                  <strong title={p.name || k.label()}>{p.name || k.label()}</strong>
                  <span className="muted">
                    <span title={formatDateTime(p.at)}>{timeAgo(p.at)}</span> · {formatSize(p.size)}
                  </span>
                </div>
                {busy === p.id ? <Spinner size={18} /> : null}
                <Button size="sm" variant="secondary" icon="undo" disabled={Boolean(busy)} onClick={() => goBack(p)}>
                  {t('Volver a este punto')}
                </Button>
                <IconButton icon="more" size={20} title={t('Más')} onClick={(e) => menu.show(e, p)} />
              </div>
            );
          })}
        </div>
      )}
      {menu.data ? (
        <Popover point={menu.point} open={menu.open} onClose={menu.close} className="menu">
          <MenuItem icon="clone" label={t('Abrir como mundo aparte')} onClick={() => (menu.close(), openApart(menu.data))} />
          <MenuItem icon="edit" label={t('Ponerle nombre')} onClick={() => (menu.close(), rename(menu.data))} />
          <MenuSeparator />
          <MenuItem icon="trash" danger label={t('Eliminar punto')} onClick={() => (menu.close(), remove(menu.data))} />
        </Popover>
      ) : null}
    </Modal>
  );
}
