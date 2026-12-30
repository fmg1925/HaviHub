// Worlds of an instance (saves/) with quick play, restore points, backup,
// duplicate, delete.
import { useCallback, useEffect, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { Button, IconButton, Empty, Spinner } from '../../components/ui.jsx';
import { Popover, MenuItem, MenuSeparator, useContextMenu } from '../../components/Menu.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { toTrash } from '../../lib/trash.js';
import { t } from '../../lib/i18n.js';
import { formatDate, timeAgo } from '../../lib/format.js';
import RefreshButton from '../../components/RefreshButton.jsx';
import WorldPointsDialog from '../../dialogs/WorldPointsDialog.jsx';

export const MODE_LABEL = () => ({ survival: t('Supervivencia'), creative: t('Creativo'), adventure: t('Aventura'), spectator: t('Espectador') });

export default function WorldsTab({ instance, worlds, reload }) {
  const app = useApp();
  const menu = useContextMenu();
  const [busy, setBusy] = useState('');
  // restore points per world: { folder: { n, last } }
  const [points, setPoints] = useState({});
  const loadPoints = useCallback(() => call('worlds.pointCounts', instance.id).then(setPoints, () => setPoints({})), [instance.id]);
  useEffect(() => {
    loadPoints();
    return on('worldpoints:changed', (e) => e.id === instance.id && loadPoints());
  }, [loadPoints, instance.id, worlds]);
  // worlds that are gone and still have points: they can come back from here
  const gone = Object.keys(points)
    .filter((f) => worlds && !worlds.some((w) => w.folder === f))
    .sort((a, b) => points[b].last - points[a].last);
  const openPoints = async (w) => {
    const changed = await app.openDialog(WorldPointsDialog, { instance, world: w });
    loadPoints();
    if (changed) reload();
  };
  const savePoint = (w) =>
    act('point', async () => {
      await call('worlds.savePoint', instance.id, w.folder, '');
      app.toast(t('Punto guardado.'), { type: 'success', action: { label: t('Ver puntos'), onClick: () => openPoints(w) } });
      loadPoints();
    });

  const act = async (label, fn) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
      reload();
    }
  };

  const pointsButton = (w) => (
    <button
      type="button"
      className={`world-points${points[w.folder] ? ' has' : ''}`}
      title={!points[w.folder] ? t('Puntos de restauración') : points[w.folder].n === 1 ? t('1 punto de restauración · {when}', { when: timeAgo(points[w.folder].last) }) : t('{n} puntos de restauración · el último {when}', { n: points[w.folder].n, when: timeAgo(points[w.folder].last) })}
      aria-label={t('Puntos de restauración')}
      onClick={() => openPoints(w)}
    >
      <Icon name="history" size={18} />
      {points[w.folder] ? <span>{points[w.folder].n}</span> : null}
    </button>
  );

  if (!worlds)
    return (
      <div className="center-spinner">
        <Spinner />
      </div>
    );

  return (
    <div className="worlds-tab">
      <div className="content-toolbar">
        <Button variant="flat" icon="import" onClick={() => act('import', () => call('worlds.import', instance.id))}>
          {t('Importar mundo (.zip)')}
        </Button>
        <Button variant="flat" icon="compass" onClick={() => app.navigate({ page: 'browse', type: 'world', instanceId: instance.id })}>
          {t('Descargar mapas')}
        </Button>
        <span className="spacer" />
        <IconButton icon="folder" size={22} title={t('Abrir carpeta de mundos')} onClick={() => call('instances.openFolder', instance.id, 'saves').catch(app.showError)} />
        <RefreshButton size={22} onRefresh={reload} describe={() => t('Lista de mundos actualizada')} />
      </div>
      {worlds.length === 0 ? (
        <Empty icon="globe" title={t('Sin mundos')} text={t('Los mundos que crees en el juego aparecerán aquí.')} />
      ) : (
        <div className="world-list">
          {worlds.map((w) => (
            <div key={w.folder} className="world-row" onContextMenu={(e) => menu.show(e, w)} onDoubleClick={(e) => !e.target.closest('button') && app.launch(instance.id, { world: w.folder })}>
              {w.icon ? <img loading="lazy" decoding="async" src={w.icon} alt="" className="world-icon" /> : <span className="world-icon placeholder"><Icon name="globe" size={28} /></span>}
              <div className="world-main">
                <strong>{w.levelName}</strong>
                <span className="muted">
                  {MODE_LABEL()[w.gameMode] || w.gameMode}
                  {w.hardcore ? ` · ${t('Extremo')}` : ''}
                  {w.cheats ? ` · ${t('Trucos')}` : ''}
                  {w.version ? ` · ${w.version}` : ''}
                </span>
              </div>
              <span className="world-folder muted" title={w.folder}>
                {w.folder}
              </span>
              <span className="world-date muted" title={formatDate(w.lastPlayed)}>
                {timeAgo(w.lastPlayed)}
              </span>
              {busy ? <Spinner size={20} /> : null}
              {pointsButton(w)}
              <Button variant="primary" size="sm" icon="play" onClick={() => app.launch(instance.id, { world: w.folder })}>
                {t('Jugar')}
              </Button>
              <IconButton icon="more" size={22} onClick={(e) => menu.show(e, w)} title={t('Más')} />
            </div>
          ))}
        </div>
      )}
      {gone.length ? (
        <>
          <h3 className="worlds-gone">{t('Mundos que ya no están')}</h3>
          <div className="world-list">
            {gone.map((f) => (
              <div key={f} className="world-row">
                <span className="world-icon placeholder">
                  <Icon name="globe" size={28} />
                </span>
                <div className="world-main">
                  <strong>{f}</strong>
                  <span className="muted">{t('Puedes recuperarlo desde sus puntos.')}</span>
                </div>
                {pointsButton({ folder: f, levelName: f, gone: true })}
              </div>
            ))}
          </div>
        </>
      ) : null}
      {menu.data ? (
        <Popover point={menu.point} open={menu.open} onClose={menu.close} className="menu">
          <MenuItem icon="play" label={t('Jugar este mundo')} onClick={() => (menu.close(), app.launch(instance.id, { world: menu.data.folder }))} />
          <MenuItem icon="history" label={t('Puntos de restauración')} onClick={() => (menu.close(), openPoints(menu.data))} />
          <MenuItem icon="star" label={t('Guardar un punto')} onClick={() => (menu.close(), savePoint(menu.data))} />
          <MenuSeparator />
          <MenuItem icon="folder" label={t('Abrir carpeta')} external onClick={() => (menu.close(), call('app.openPath', menu.data.path).catch(app.showError))} />
          <MenuItem icon="download" label={t('Crear respaldo (.zip)')} onClick={() => (menu.close(), act('backup', () => call('worlds.backup', instance.id, menu.data.folder)))} />
          <MenuItem icon="clone" label={t('Duplicar')} onClick={() => (menu.close(), act('dup', () => call('worlds.duplicate', instance.id, menu.data.folder)))} />
          <MenuSeparator />
          <MenuItem
            icon="trash"
            danger
            label={t('Eliminar mundo')}
            onClick={async () => {
              const w = menu.data;
              menu.close();
              const ok = await app.confirm({ title: t('Eliminar mundo'), message: t('¿Eliminar "{name}"? Se moverá a la papelera.', { name: w.levelName }), confirmLabel: t('Eliminar'), danger: true });
              if (ok) act('del', () => toTrash(app, (opts) => call('worlds.remove', instance.id, w.folder, { ...opts, path: w.path })));
            }}
          />
        </Popover>
      ) : null}
    </div>
  );
}
