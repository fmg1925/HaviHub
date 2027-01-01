// Instance page: header (image, name, play + dropdown, ⋮ menu), tabs
// Content / Logs / Screenshots and content sub-tabs.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Button, Tabs, SubTabs, Spinner, Empty } from '../components/ui.jsx';
import { Popover, MenuItem, MenuSeparator, useMenu } from '../components/Menu.jsx';
import InstanceImage from '../components/InstanceImage.jsx';
import ContentTab, { DataPacksTab } from './instance/ContentTab.jsx';
import WorldsTab from './instance/WorldsTab.jsx';
import LogsTab from './instance/LogsTab.jsx';
import ScreenshotsTab from './instance/ScreenshotsTab.jsx';
import AdvancedTab, { ADVANCED } from './instance/AdvancedTab.jsx';
import PlayDropdown from '../components/PlayDropdown.jsx';
import PackUpdateButton from '../components/PackUpdateButton.jsx';
import { InviteButton } from '../components/PlayTogether.jsx';
import NoLoader, { NO_LOADER } from '../components/NoLoader.jsx';
import PackBackupNotice from '../components/PackBackupNotice.jsx';
import ContentNotices from '../components/ContentNotices.jsx';
import { instanceSubtitle } from './Library.jsx';
import { useApp } from '../lib/store.jsx';
import { call, on } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatDate, formatPlaytime } from '../lib/format.js';
import * as actions from '../lib/actions.js';
import ModNotes, { ModsNotesSummary, ProposeModNoteDialog } from '../components/ModNotes.jsx';

// the modpack a profile was installed from, as a project of its platform
const packOf = (instance) => (instance.managed && instance.managed.id && instance.managed.type !== 'packwiz' ? { name: instance.managed.name || instance.name, source: instance.managed.type === 'flame' ? 'curseforge' : 'modrinth', id: instance.managed.id } : null);

// Havi Hub's notes about the profile: its modpack's own, and its mods' (by
// kind); in both layouts' profile header (MrInstance.jsx too)
export function ProfileNotes({ instance }) {
  const app = useApp();
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      call('content.list', instance.id, 'mods')
        .then((r) => alive && setItems((r.items || []).filter((i) => !i.isDir && i.enabled !== false)))
        .catch(() => alive && setItems([]));
    load();
    const off = on('modreview:changed', load);
    return () => {
      alive = false;
      off();
    };
  }, [instance.id, app.contentVersion]);
  const pack = packOf(instance);
  return (
    <div className="inst-header-notes">
      {pack ? <ModNotes item={pack} title={pack.name} /> : null}
      {items ? <ModsNotesSummary items={items} title={t('Avisos de los mods de {name}', { name: instance.name })} /> : null}
    </div>
  );
}

const SUB_TYPE = { [NO_LOADER]: NO_LOADER, mods: 'mod', datapacks: 'datapack', resourcepacks: 'resourcepack', shaderpacks: 'shader', worlds: 'world' };

export function InstanceKebab({ instance, anchor, open, onClose }) {
  const app = useApp();
  const go = (fn) => () => {
    onClose();
    fn();
  };
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} align="right" className="menu kebab-menu">
      <MenuItem icon="puzzle" label={t('Agregar contenido')} onClick={go(() => app.navigate({ page: 'browse', type: 'mod', instanceId: instance.id }))} />
      {instance.managed && instance.managed.id ? <MenuItem icon="download" label={t('Actualizar modpack…')} onClick={go(() => actions.updateModpack(app, instance))} /> : null}
      {packOf(instance) ? (
        <MenuItem
          icon="compass"
          label={packOf(instance).source === 'curseforge' ? t('Ver el modpack en CurseForge') : t('Ver el modpack en Modrinth')}
          onClick={go(() => app.navigate({ page: 'project', source: packOf(instance).source, id: packOf(instance).id }))}
        />
      ) : null}
      {packOf(instance) ? <MenuItem icon="tag" label={t('Proponer un aviso para el modpack…')} onClick={go(() => app.openDialog(ProposeModNoteDialog, { item: packOf(instance), pack: true }))} /> : null}
      <MenuItem icon="shareBox" label={t('Crear acceso directo')} onClick={go(() => actions.createShortcut(app, instance))} />
      <MenuSeparator />
      <MenuItem icon="folder" label={t('Abrir carpeta')} external onClick={go(() => call('instances.openFolder', instance.id).catch(app.showError))} />
      <MenuItem icon="folder" label={t('Crear logs.zip')} external onClick={go(() => actions.createLogsZip(app, instance))} />
      <MenuItem icon="image" label={t('Cambiar ícono…')} onClick={go(() => actions.editIcon(app, instance))} />
      <MenuItem icon="listOptions" label={t('Opciones del perfil')} onClick={go(() => actions.profileOptions(app, instance))} />
      <MenuItem icon="clone" label={t('Duplicar como…')} onClick={go(() => actions.cloneInstance(app, instance))} />
      <MenuSeparator />
      <MenuItem icon="share" label={t('Compartir perfil')} onClick={go(() => actions.shareInstance(app, instance))} />
      <MenuItem icon="wrench" label={t('Reparar perfil')} onClick={go(() => actions.repairInstance(app, instance))} />
      <MenuItem icon="trash" label={t('Eliminar perfil')} onClick={go(() => actions.deleteInstance(app, instance))} />
    </Popover>
  );
}

export default function InstancePage() {
  const app = useApp();
  const { route, instances, instancesLoaded } = app;
  const instance = instances.find((i) => i.id === route.id);
  const tab = route.tab || 'content';
  const modded = Boolean(instance && instance.loader);
  const [counts, setCounts] = useState(null);
  // (a profile with no loader has no list of mods, unless there are some already)
  const noMods = Boolean(instance) && !modded && !(counts && counts.mods);
  const asked = route.sub === NO_LOADER && !noMods ? 'mods' : route.sub;
  const sub = asked === 'mods' && noMods ? 'resourcepacks' : asked || (modded ? 'mods' : 'resourcepacks');
  const [worlds, setWorlds] = useState(null);
  const [servers, setServers] = useState(null);
  const kebab = useMenu();
  const play = useMenu();
  const running = instance && app.running.has(instance.id);
  const launching = Boolean(app.launching && instance && app.launching.has(instance.id));

  // the profile on screen: what is read for another one, and comes late, is not shown
  const shown = useRef(route.id);
  shown.current = route.id;

  const loadCounts = useCallback(() => {
    const id = route.id;
    if (!id) return;
    call('instances.counts', id).then((c) => shown.current === id && setCounts(c)).catch(() => {});
  }, [route.id]);

  const loadWorlds = useCallback(() => {
    const id = route.id;
    if (!id) return;
    const read = (method, set) => call(method, id).catch(() => []).then((l) => shown.current === id && set(l));
    return Promise.all([read('worlds.list', setWorlds), read('servers.list', setServers)]);
  }, [route.id]);

  useEffect(() => {
    setCounts(null);
    setWorlds(null);
    setServers(null);
    loadCounts();
    loadWorlds();
  }, [route.id]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another profile

  useEffect(() => {
    loadCounts();
    if (worlds) loadWorlds();
  }, [app.contentVersion, instance && instance.lastLaunch]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the files change or the game was played

  const setCount = useCallback((key) => (n) => setCounts((c) => (c ? { ...c, [key]: n } : c)), []);
  const countHandlers = useMemo(() => ({ mods: setCount('mods'), resourcepacks: setCount('resourcepacks'), shaderpacks: setCount('shaderpacks'), datapacks: setCount('datapacks') }), [setCount]);

  if (!instance) {
    return (
      <div className="page">
        {instancesLoaded ? (
          <Empty icon="alert" title={t('No se encontró el perfil')} text={route.id}>
            <Button onClick={() => app.navigate({ page: 'library' })}>{t('Volver')}</Button>
          </Empty>
        ) : (
          <div className="center-spinner">
            <Spinner />
          </div>
        )}
      </div>
    );
  }

  const totalContent = counts ? counts.mods + counts.resourcepacks + counts.shaderpacks + counts.datapacks + counts.worlds : null;

  return (
    <div className="page instance-page">
      <div className="inst-header">
        <InstanceImage instance={instance} className="inst-header-img" />
        <div className="inst-header-main">
          <div className="inst-header-top">
            <div className="inst-header-titles">
              <h1 title={instance.name}>{instance.name}</h1>
              <span className="inst-header-sub">{instanceSubtitle(instance)}</span>
              <ProfileNotes instance={instance} />
            </div>
            <button ref={kebab.anchor} className={`icon-btn kebab ${kebab.open ? 'active' : ''}`} onClick={kebab.toggle} data-tip={t('Más opciones')} aria-label={t('Más opciones')}>
              <Icon name="more" size={32} />
            </button>
            <InviteButton instance={instance} />
            <PackUpdateButton instance={instance} />
            <div className="play-split">
              <button
                className={`play-btn ${running && !launching ? 'running' : ''} ${launching ? 'launching' : ''}`}
                title={launching && running ? t('Cancelar el inicio') : undefined}
                onClick={() => (running ? actions.stopGame(app, instance.id) : app.launch(instance.id))}
              >
                {launching ? (
                  <>
                    <Spinner size={18} />
                    {t('Iniciando…')}
                  </>
                ) : running ? (
                  t('Detener')
                ) : (
                  t('Jugar')
                )}
              </button>
              <button ref={play.anchor} className="play-drop" onClick={play.toggle} data-tip={t('Elegir mundo o servidor')} aria-label={t('Elegir mundo o servidor')}>
                <Icon name={play.open ? 'chevronUp' : 'chevronDown'} size={30} />
              </button>
            </div>
          </div>
          <div className="inst-header-meta">
            <span data-tip={t('Última vez jugado')}>
              <Icon name="play" size={30} className="meta-play" />
              {instance.lastLaunch ? formatDate(instance.lastLaunch) : t('Nunca')}
            </span>
            <span data-tip={t('Tiempo jugado')}>
              <Icon name="timer" size={23} />
              {formatPlaytime(instance.totalPlayed)}
            </span>
            <span className="meta-sep" />
            <span data-tip={t('Versión de Minecraft')}>
              <Icon name="gamepad" size={26} />
              {instance.mcVersion || '?'}
            </span>
            <span data-tip={t('Cargador')}>
              <Icon name="loader" size={25} />
              {instance.loader ? `${instance.loader.name} - ${instance.loader.version}` : 'Vanilla'}
            </span>
          </div>
        </div>
      </div>
      <InstanceKebab instance={instance} anchor={kebab.anchor} open={kebab.open} onClose={kebab.close} />
      <Popover anchor={play.anchor} open={play.open} onClose={play.close} align="right" className="menu play-pop">
        <PlayDropdown instance={instance} worlds={worlds} servers={servers} onClose={play.close} />
      </Popover>
      <PackBackupNotice instance={instance} />

      <div className="inst-tabs-row">
        <Tabs
          tour="instance-tabs"
          value={tab === 'logs' ? 'console' : ADVANCED.includes(tab) ? 'advanced' : tab}
          onChange={(v) => app.patchRoute({ tab: v === 'advanced' ? 'bench' : v })}
          tabs={[
            { value: 'content', label: t('Contenido'), count: totalContent === null ? undefined : totalContent },
            { value: 'screenshots', label: t('Capturas') },
            { value: 'console', label: t('Consola') },
            { value: 'advanced', label: t('Avanzado') },
          ]}
        />
        <Button variant="secondary" size="lg" icon="plus" iconSize={28} className="add-content" onClick={() => app.navigate({ page: 'browse', type: SUB_TYPE[sub] || 'mod', instanceId: instance.id })}>
          {t('Agregar contenido')}
        </Button>
      </div>

      {tab === 'content' ? (
        <>
          <SubTabs
            value={sub}
            onChange={(v) => app.patchRoute({ sub: v })}
            tabs={[
              // vanilla profiles can't load mods or shaders: Mods says how to
              // have them, and Shaders only shows up if there are files already
              noMods ? { value: NO_LOADER, label: t('Mods') } : { value: 'mods', label: t('Mods'), count: counts ? counts.mods : undefined },
              { value: 'datapacks', label: t('Data packs'), count: counts ? counts.datapacks : undefined },
              { value: 'resourcepacks', label: t('Resource packs'), count: counts ? counts.resourcepacks : undefined },
              ...(modded || (counts && counts.shaderpacks) ? [{ value: 'shaderpacks', label: t('Shaders'), count: counts ? counts.shaderpacks : undefined }] : []),
              { value: 'worlds', label: t('Mundos'), count: counts ? counts.worlds : undefined },
            ]}
          />
          {sub === 'worlds' || sub === NO_LOADER ? null : <ContentNotices instance={instance} />}
          <div className="sub-content">
            {sub === NO_LOADER ? (
              <NoLoader instance={instance} />
            ) : sub === 'worlds' ? (
              <WorldsTab key={instance.id} instance={instance} worlds={worlds} reload={() => Promise.all([loadWorlds(), loadCounts()])} />
            ) : sub === 'datapacks' ? (
              worlds ? <DataPacksTab instance={instance} worlds={worlds} onCount={countHandlers.datapacks} /> : <Spinner />
            ) : (
              <ContentTab key={sub} instance={instance} kind={sub} onCount={countHandlers[sub]} />
            )}
          </div>
        </>
      ) : null}
      {/* the live console and the saved logs: one tab, two views ('logs' is the saved one) */}
      {tab === 'console' || tab === 'logs' ? <LogsTab key={instance.id} instance={instance} view={tab === 'logs' ? 'logs' : 'console'} file={route.logFile} onView={(v) => app.patchRoute({ tab: v === 'logs' ? 'logs' : 'console' })} /> : null}
      {tab === 'screenshots' ? <ScreenshotsTab key={instance.id} instance={instance} /> : null}
      {ADVANCED.includes(tab) ? <AdvancedTab key={instance.id} instance={instance} tab={tab} lab={route.lab} onTab={(v) => app.patchRoute({ tab: v })} /> : null}
    </div>
  );
}
