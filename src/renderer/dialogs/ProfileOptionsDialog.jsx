// "Profile Options": every per-instance setting Prism Launcher supports
// (instance.cfg), grouped like the settings page.
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Input, TextArea, Toggle, Select, Spinner, Field } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { LoaderIcon } from '../components/InstanceImage.jsx';
import { call, platform } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { shownName } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import { sandboxOn, confirmSandboxOff, PERM_ORDER, permInfo, confirmPermOn, NET_HINTS, globalNetMode, profileNetMode } from '../lib/sandbox.js';
import NetworkSelect from '../components/NetworkSelect.jsx';
import { LIMITS, inRange } from '../../shared/limits.js';
import BrandLogo from '../components/BrandLogo.jsx';
import Experts from '../components/Experts.jsx';
import LibraryPath from '../components/LibraryPath.jsx';
import GameOptions from './GameOptions.jsx';
import VersionChangeDialog from './VersionChangeDialog.jsx';
import { OverrideBlock, JavaFields, EnvFields, settingsHelpers } from '../components/LaunchSettings.jsx';

const OLD_LOADERS = { 'legacy-fabric': 'Legacy Fabric', cleanroom: 'Cleanroom' };

const truthy = (v) => v === true || v === 'true';

const SECTIONS = [
  { id: 'general', icon: 'listOptions', label: () => t('General') },
  { id: 'version', icon: 'cube', label: () => t('Versión y cargador') },
  { id: 'java', icon: 'java', label: () => t('Java y memoria') },
  { id: 'window', icon: 'window', label: () => t('Ventana del juego') },
  { id: 'game', icon: 'gamepad', label: () => t('Opciones del juego') },
  { id: 'sandbox', icon: 'shield', label: () => t('Aislamiento') },
  { id: 'console', icon: 'terminal', label: () => t('Consola') },
  { id: 'advanced', icon: 'sliders', label: () => t('Avanzado') },
];

// The game sandbox for this profile (Ajustes → Privacidad): on for every
// profile, or this one left out of it (kept in Havi Hub's settings, which
// the game can't reach, not in the profile's own files). While on, what
// the game may use besides (micrófono, cámara, USB…), one by one
// "Mismos ajustes en todos los perfiles" (Ajustes → Minecraft), for this profile
function SharedHere({ app, id, running }) {
  const on = Boolean(((app.config || {}).sharedGameSettings || {}).enabled);
  const [st, setSt] = useState(null);
  useEffect(() => {
    if (on) call('sharedSettings.status', id).then(setSt).catch(() => {});
  }, [on, id]);
  if (!on || !st) return null;
  const restore = async () => {
    const ok = await app.confirm({ title: t('Volver a los ajustes que tenía'), message: t('Recupera las opciones, teclas y servidores que tenía antes de compartirlos.'), confirmLabel: t('Recuperar') });
    if (!ok) return;
    try {
      await call('sharedSettings.restoreOwn', id);
      setSt(await call('sharedSettings.status', id));
      app.toast(t('Listo: el perfil volvió a sus ajustes'), { type: 'success' });
    } catch (e) {
      app.showError(e);
    }
  };
  return (
    <div className="shared-here">
      <Field label={t('Usar los mismos ajustes que los demás perfiles')} hint={st.own ? t('Este perfil usa los suyos: no recibe ni comparte cambios.') : t('Lo que cambies pasa a tus otros perfiles.')}>
        <Toggle checked={!st.own} onChange={async (v) => setSt(await call('sharedSettings.setOwn', id, !v).catch((e) => (app.showError(e), st)))} />
      </Field>
      {st.canRestore ? (
        <Button variant="outline" size="sm" icon="undo" disabled={running} onClick={restore}>
          {t('Volver a los ajustes que tenía')}
        </Button>
      ) : null}
    </div>
  );
}

// whether the sandbox applies on this computer and is not turned off for all
function sandboxApplies(app) {
  return sandboxOn((app.config && app.config.sandbox) || {}) && (platform === 'linux' || platform === 'win32');
}

function ProfileSandbox({ app, id, name }) {
  const sb = (app.config && app.config.sandbox) || {};
  const shown = sandboxApplies(app);
  const isolated = !(sb.off || []).includes(id);
  const [perms, setPerms] = useState(null);
  const [busy, setBusy] = useState('');
  const allowKey = JSON.stringify((sb.allow && sb.allow[id]) || {});

  useEffect(() => {
    if (!shown || !isolated) return undefined;
    let live = true;
    call('sandbox.profilePerms', id)
      .then((r) => live && setPerms((r && r.perms) || []))
      .catch(() => live && setPerms([]));
    return () => {
      live = false;
    };
  }, [id, shown, isolated, allowKey]);

  if (!shown) return null;

  const setPerm = async (p, on) => {
    if (on && !(await confirmPermOn(app, p.id, { name, mods: p.mods.filter((m) => !m.verified).map((m) => m.name) }))) return;
    setBusy(p.id);
    try {
      await call('sandbox.setPerm', id, p.id, on);
      setPerms((list) => (list || []).map((x) => (x.id === p.id ? { ...x, allowed: on, auto: !on && x.mods.some((m) => m.verified) } : x)));
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
    }
  };

  const ordered = perms ? PERM_ORDER.map((pid) => perms.find((p) => p.id === pid)).filter(Boolean) : null;

  return (
    <div className="override on">
      <div className="override-head">
        <div>
          <h4>{t('Aislar el juego del resto del PC')}</h4>
          <p className="muted small">{isolated ? t('Sus mods solo ven esta carpeta y lo que permitas en Ajustes → Privacidad.') : t('Sin aislamiento, los mods de este perfil tienen acceso a todo tu PC. Úsalo solo si confías en todos.')}</p>
        </div>
        <Toggle
          label={t('Aislar el juego del resto del PC')}
          checked={isolated}
          onChange={async (v) => {
            if (!v && !(await confirmSandboxOff(app, name))) return;
            call('sandbox.setProfile', id, v).catch(app.showError);
          }}
        />
      </div>
      {isolated ? (
        <div className="override-body sandbox-perms">
          <ProfileNetwork app={app} id={id} sb={sb} />
          <p className="muted small">{t('Activa solo lo que un mod de confianza necesite. Antes verás los riesgos.')}</p>
          {!ordered ? (
            <div className="center-spinner">
              <Spinner />
            </div>
          ) : (
            ordered.map((p) => {
              const info = permInfo(p.id);
              const verified = p.mods.filter((m) => m.verified);
              const others = p.mods.filter((m) => !m.verified);
              return (
                <div key={p.id} className={`sandbox-perm ${p.allowed || p.auto ? 'on' : ''}`}>
                  <Icon name={info.icon} size={18} />
                  <div className="sandbox-perm-text">
                    <div className="sandbox-perm-title">
                      <strong>{info.label}</strong>
                      {p.auto ? <span className="perm-tag ok">{t('Permitido para mods verificados')}</span> : null}
                      {p.allowed ? <span className="perm-tag warn">{t('Permitido')}</span> : null}
                    </div>
                    <p className="muted small">{info.desc}</p>
                    {verified.length ? <p className="muted small">{t('Verificados (siempre lo tienen): {mods}', { mods: verified.map((m) => m.name).join(', ') })}</p> : null}
                    {others.length ? <p className={`small ${p.allowed ? 'muted' : 'warn-text'}`}>{p.allowed ? t('Lo usan: {mods}', { mods: others.map((m) => m.name).join(', ') }) : t('No funcionará hasta que lo permitas: {mods}', { mods: others.map((m) => m.name).join(', ') })}</p> : null}
                  </div>
                  {busy === p.id ? <Spinner /> : <Toggle label={info.label} checked={Boolean(p.allowed)} onChange={(v) => setPerm(p, v)} />}
                </div>
              );
            })
          )}
          {platform === 'win32' ? <p className="muted small">{t('En Windows, un mod todavía podría leer o cambiar lo que copias (el portapapeles).')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

// The network of this profile's game: the general one (Ajustes → Privacidad)
// or its own. Applies from the next game started.
function ProfileNetwork({ id, sb }) {
  const shown = profileNetMode(sb, id) || globalNetMode(sb);
  return (
    <div className="sandbox-net">
      <Field label={t('Red')} hint={`${NET_HINTS[shown] ? NET_HINTS[shown]() : ''} ${t('Se aplica la próxima vez que juegues.')}`}>
        <NetworkSelect id={id} sb={sb} />
      </Field>
    </div>
  );
}

export default function ProfileOptionsDialog({ instance, onResolve, initialSection = 'general' }) {
  const app = useApp();
  const [section, setSection] = useState(initialSection);
  const [orig, setOrig] = useState(null);
  const [patch, setPatch] = useState({});
  const [global, setGlobal] = useState({});
  const [busy, setBusy] = useState(false);
  // version section
  const [mc, setMc] = useState(instance.mcVersion);
  const [loader, setLoader] = useState(instance.loader ? instance.loader.id : 'vanilla');
  const [loaderVersion, setLoaderVersion] = useState(instance.loader ? instance.loader.version : '');
  const [versions, setVersions] = useState([]);
  const [versionsFailed, setVersionsFailed] = useState(false);
  const [versionsAgain, setVersionsAgain] = useState(0);
  const [loaderVersions, setLoaderVersions] = useState([]);
  const [loaderState, setLoaderState] = useState(''); // '', 'loading', 'failed' or 'none' (no version for this Minecraft)
  const [again, setAgain] = useState(0);
  const versionFor = useRef(`${loader}|${mc}`); // which loader and Minecraft loaderVersion was chosen for
  // Legacy Fabric and Cleanroom: only for the old versions they run on
  const [oldLoaders, setOldLoaders] = useState([]);
  // the game's own options (options.txt): read when first opened, written on Guardar
  const [gameData, setGameData] = useState(null);
  const [gamePatch, setGamePatch] = useState({});

  const { showError } = app;
  useEffect(() => {
    call('instances.getSettings', instance.id)
      .then(setOrig)
      .catch((e) => {
        showError(e);
        onResolve(false); // nothing to show
      });
    call('prism.getSettings').then(setGlobal).catch(() => {});
  }, [instance.id, showError]); // eslint-disable-line react-hooks/exhaustive-deps -- once: onResolve is a new function each time

  useEffect(() => {
    if (section !== 'game' || gameData) return;
    call('instances.gameOptions', instance.id)
      .then(setGameData)
      .catch((e) => {
        app.showError(e);
        setGameData({ exists: false, options: [], failed: true });
      });
  }, [section]); // eslint-disable-line react-hooks/exhaustive-deps -- read when the section is opened

  useEffect(() => {
    if (section !== 'version' || versions.length) return;
    setVersionsFailed(false);
    call('meta.minecraft').then((v) => setVersions(v.filter((x) => x.type === 'release' || x.version === instance.mcVersion))).catch(() => setVersionsFailed(true));
  }, [section, versionsAgain]); // eslint-disable-line react-hooks/exhaustive-deps -- read when the section is opened

  useEffect(() => {
    if (section !== 'version' || !mc) return undefined;
    let alive = true;
    call('meta.loadersFor', mc)
      .then((l) => alive && setOldLoaders(l.filter((id) => OLD_LOADERS[id])))
      .catch(() => alive && setOldLoaders([]));
    return () => {
      alive = false;
    };
  }, [section, mc]);

  useEffect(() => {
    if (section !== 'version' || loader === 'vanilla') return undefined;
    let alive = true;
    const own = instance.loader && instance.loader.id === loader ? instance.loader.version : '';
    // the profile as it is: its version stays, in the list or not, with internet or not
    const same = Boolean(own) && mc === instance.mcVersion;
    const chosen = versionFor.current === `${loader}|${mc}` ? loaderVersion : '';
    versionFor.current = `${loader}|${mc}`;
    setLoaderVersion(same ? chosen || own : '');
    setLoaderVersions([]);
    setLoaderState('loading');
    call('meta.loaderVersions', loader, mc)
      .then((list) => {
        if (!alive) return;
        const has = (v) => v && list.some((x) => x.version === v);
        const rec = list.find((v) => v.recommended) || list.find((v) => v.type === 'release') || list[0];
        const pick = has(chosen) ? chosen : has(own) || same ? own : rec ? rec.version : '';
        setLoaderVersions(has(pick) || !pick ? list : [{ version: pick }, ...list]);
        setLoaderVersion(pick);
        setLoaderState(pick ? '' : 'none');
      })
      .catch(() => {
        if (!alive) return;
        if (same) setLoaderVersions([{ version: chosen || own }]);
        setLoaderState('failed');
      });
    return () => {
      alive = false;
    };
  }, [section, loader, mc, again]); // eslint-disable-line react-hooks/exhaustive-deps -- choosing a loader version must not ask for the list again

  const helpers = settingsHelpers(orig, global, patch, setPatch);
  const { val, gval, set, bool } = helpers;

  const versionChanged = mc !== instance.mcVersion || loader !== (instance.loader ? instance.loader.id : 'vanilla') || (loader !== 'vanilla' && loaderVersion !== (instance.loader ? instance.loader.version : ''));
  const gameDirty = Object.keys(gamePatch).length > 0;
  const dirty = Object.keys(patch).length > 0 || versionChanged || gameDirty;

  // another Minecraft or loader with mods: first what happens to each mod
  const gameMoved = mc !== instance.mcVersion || loader !== (instance.loader ? instance.loader.id : 'vanilla');
  // turned on here with nothing beside it: it would do nothing at the next start
  const [toFill, setToFill] = useState(false); // (said once Guardar is pressed)
  const noServer = ('JoinServerOnLaunch' in patch || 'JoinServerOnLaunchAddress' in patch) && bool('JoinServerOnLaunch') && !val('JoinServerOnLaunchAddress').trim();
  const noAccount = ('UseAccountForInstance' in patch || 'InstanceAccountId' in patch) && bool('UseAccountForInstance') && !val('InstanceAccountId');
  const save = async () => {
    if (noServer || noAccount) {
      setToFill(true);
      setSection('advanced');
      return;
    }
    setBusy(true);
    try {
      let moved = null;
      if (versionChanged && gameMoved && loader !== 'vanilla' && instance.loader) {
        moved = await app.openDialog(VersionChangeDialog, { instance, mcVersion: mc, loader, loaderVersion });
        if (!moved) {
          setBusy(false);
          return;
        }
      }
      if (gameDirty) await call('instances.setGameOptions', instance.id, gamePatch);
      if (Object.keys(patch).length) await call('instances.setSettings', instance.id, patch);
      if (versionChanged && !moved) await call('instances.setVersion', instance.id, { mcVersion: mc, loader, loaderVersion });
      if (moved) {
        const n = (moved.installed || []).length;
        const off = (moved.disabled || []).length;
        const list = [n === 1 ? t('1 mod actualizado') : t('{n} mods actualizados', { n }), off === 1 ? t('1 desactivado') : off ? t('{n} desactivados', { n: off }) : ''].filter(Boolean).join(', ');
        app.toast(t('Listo: {list}', { list }), { type: off ? 'warning' : 'success' });
      } else app.toast(t('Opciones guardadas'), { type: 'success' });
      onResolve(true);
    } catch (e) {
      app.showError(e);
      setBusy(false);
    }
  };


  return (
    <Modal
      title={t('Opciones del perfil')}
      icon="listOptions"
      onClose={() => onResolve(false)}
      width={980}
      closeOnBackdrop={false}
      className="profile-options"
      footer={
        <>
          <span className="grow" />
          <Button variant="ghost" onClick={() => onResolve(false)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" disabled={!dirty || (gameMoved && loader !== 'vanilla' && !loaderVersion)} loading={busy} onClick={save}>
            {t('Guardar')}
          </Button>
        </>
      }
    >
      {!orig ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : (
        <div className="options-layout">
          <div className="options-nav">
            {SECTIONS.filter((s) => s.id !== 'sandbox' || sandboxApplies(app)).map((s) => (
              <button key={s.id} aria-current={section === s.id ? 'page' : undefined} className={`options-nav-item ${section === s.id ? 'active' : ''}`} onClick={() => setSection(s.id)}>
                <Icon name={s.icon} size={20} />
                {s.label()}
              </button>
            ))}
          </div>
          <div className="options-content">
            {section === 'general' ? (
              <>
                <label className="label">{t('Nombre')}</label>
                <Input aria-label={t('Nombre')} value={val('name')} maxLength={LIMITS.instanceName} counter onChange={(e) => set('name', e.target.value)} />
                <label className="label">{t('Notas')}</label>
                <TextArea aria-label={t('Notas')} value={val('notes')} onChange={(e) => set('notes', e.target.value)} placeholder={t('Escribe lo que quieras recordar de este perfil…')} />
                <Field label={t('Registrar el tiempo jugado')}>
                  <Toggle checked={bool('OverrideGameTime') ? bool('RecordGameTime', true) : truthy(gval('RecordGameTime', 'true'))} onChange={(v) => (set('OverrideGameTime', true), set('RecordGameTime', v))} />
                </Field>
                {instance.managed ? (
                  <div className="info-box">
                    <BrandLogo brand={instance.managed.type === 'flame' ? 'curseforge' : 'modrinth'} size={20} />
                    <span>
                      {t('Viene del modpack')}: <strong>{instance.managed.name}</strong> ({instance.managed.type === 'flame' ? 'CurseForge' : instance.managed.type === 'packwiz' ? 'packwiz' : 'Modrinth'}) — {t('versión')} {instance.managed.versionName || '?'}
                    </span>
                  </div>
                ) : null}
              </>
            ) : null}

            {section === 'version' ? (
              <>
                <p className="muted">{t('Antes de cambiar, ves qué pasa con cada mod.')}</p>
                <Field label={t('Versión de Minecraft')}>
                  <Select value={mc} options={(versions.length ? versions : [{ version: mc }]).map((v) => ({ value: v.version, label: v.version }))} onChange={setMc} maxHeight={360} />
                </Field>
                {versionsFailed ? (
                  <div className="banner err">
                    <Icon name="xCircle" size={20} />
                    <span>{t('No se pudo cargar ahora.')}</span>
                    <Button size="sm" variant="secondary" onClick={() => setVersionsAgain((n) => n + 1)}>
                      {t('Reintentar')}
                    </Button>
                  </div>
                ) : null}
                <Field label={t('Cargador de mods')}>
                  <div className="loader-picker small">
                    {['vanilla', 'fabric', 'quilt', 'forge', 'neoforge', ...Object.keys(OLD_LOADERS).filter((l) => oldLoaders.includes(l) || loader === l)].map((l) => (
                      <button key={l} className={`loader-opt ${loader === l ? 'active' : ''}`} onClick={() => setLoader(l)}>
                        <LoaderIcon loader={l} size={18} />
                        {l === 'vanilla' ? 'Vanilla' : l === 'neoforge' ? 'NeoForge' : OLD_LOADERS[l] || l[0].toUpperCase() + l.slice(1)}
                      </button>
                    ))}
                  </div>
                </Field>
                {loader !== 'vanilla' ? (
                  <Field label={t('Versión del cargador')}>
                    <Select value={loaderVersion} options={loaderVersions.slice(0, 200).map((v) => ({ value: v.version, label: v.version, hint: v.recommended ? t('Recomendada') : undefined }))} onChange={setLoaderVersion} />
                  </Field>
                ) : null}
                {loader !== 'vanilla' && loaderState === 'failed' ? (
                  <div className="banner err">
                    <Icon name="xCircle" size={20} />
                    <span>{t('No se pudieron cargar las versiones del cargador.')}</span>
                    <Button size="sm" variant="secondary" onClick={() => setAgain((n) => n + 1)}>
                      {t('Reintentar')}
                    </Button>
                  </div>
                ) : null}
                {loader !== 'vanilla' && loaderState === 'none' ? <p className="field-error">{t('Este cargador no tiene una versión para Minecraft {mc}.', { mc })}</p> : null}
              </>
            ) : null}

            {section === 'java' ? <JavaFields s={helpers} /> : null}

            {section === 'window' ? (
              <OverrideBlock title={t('Tamaño de la ventana')} enabled={bool('OverrideWindow')} onToggle={(v) => set('OverrideWindow', v)}>
                <Field label={t('Iniciar maximizada')}>
                  <Toggle checked={bool('LaunchMaximized')} onChange={(v) => set('LaunchMaximized', v)} disabled={!bool('OverrideWindow')} />
                </Field>
                <div className="row">
                  <label className="label">{t('Ancho')}</label>
                  <Input aria-label={t('Ancho')} type="number" value={val('MinecraftWinWidth', gval('MinecraftWinWidth', '854'))} onChange={(e) => set('MinecraftWinWidth', e.target.value)} onBlur={(e) => set('MinecraftWinWidth', inRange('MinecraftWinWidth', e.target.value) || 854)} disabled={!bool('OverrideWindow') || bool('LaunchMaximized')} />
                  <label className="label">{t('Alto')}</label>
                  <Input aria-label={t('Alto')} type="number" value={val('MinecraftWinHeight', gval('MinecraftWinHeight', '480'))} onChange={(e) => set('MinecraftWinHeight', e.target.value)} onBlur={(e) => set('MinecraftWinHeight', inRange('MinecraftWinHeight', e.target.value) || 480)} disabled={!bool('OverrideWindow') || bool('LaunchMaximized')} />
                </div>
              </OverrideBlock>
            ) : null}

            {section === 'game' ? (
              gameData ? (
                <>
                  <SharedHere app={app} id={instance.id} running={app.running.has(instance.id)} />
                  <GameOptions instance={instance} data={gameData} patch={gamePatch} setPatch={setGamePatch} running={app.running.has(instance.id)} />
                </>
              ) : (
                <div className="center-spinner">
                  <Spinner />
                </div>
              )
            ) : null}

            {section === 'sandbox' ? <ProfileSandbox app={app} id={instance.id} name={instance.name} /> : null}

            {section === 'console' ? (
              <OverrideBlock title={t('Consola del juego')} enabled={bool('OverrideConsole')} onToggle={(v) => set('OverrideConsole', v)}>
                <Field label={t('Abrir la consola al iniciar el juego')}>
                  <Toggle checked={bool('ShowConsole')} onChange={(v) => set('ShowConsole', v)} disabled={!bool('OverrideConsole')} />
                </Field>
                <Field label={t('Cerrar la consola al terminar de jugar')}>
                  <Toggle checked={bool('AutoCloseConsole')} onChange={(v) => set('AutoCloseConsole', v)} disabled={!bool('OverrideConsole')} />
                </Field>
              </OverrideBlock>
            ) : null}

            {section === 'advanced' ? (
              <>
                <div className="override on">
                  <div className="override-head">
                    <h4>{t('Entrar directo a un servidor')}</h4>
                    <Toggle label={t('Entrar directo a un servidor')} checked={bool('JoinServerOnLaunch')} onChange={(v) => set('JoinServerOnLaunch', v)} />
                  </div>
                  <div className="override-body">
                    <Input value={val('JoinServerOnLaunchAddress')} maxLength={LIMITS.serverAddress} placeholder="play.ejemplo.net" disabled={!bool('JoinServerOnLaunch')} onChange={(e) => set('JoinServerOnLaunchAddress', e.target.value)} aria-invalid={toFill && noServer ? true : undefined} />
                    {toFill && noServer ? <p className="field-error" role="alert">{t('Escribe la dirección del servidor.')}</p> : null}
                  </div>
                </div>
                <div className="override on">
                  <div className="override-head">
                    <h4>{t('Usar una cuenta específica para este perfil')}</h4>
                    <Toggle label={t('Usar una cuenta específica para este perfil')} checked={bool('UseAccountForInstance')} onChange={(v) => set('UseAccountForInstance', v)} />
                  </div>
                  <div className="override-body">
                    <Select label={t('Usar una cuenta específica para este perfil')} value={val('InstanceAccountId')} disabled={!bool('UseAccountForInstance')} onChange={(v) => set('InstanceAccountId', v)} options={app.accounts.map((a) => ({ value: a.id, label: shownName(a, app.config) }))} />
                    {toFill && noAccount ? <p className="field-error" role="alert">{t('Elige una cuenta.')}</p> : null}
                  </div>
                </div>
                {platform === 'linux' ? (
                  <OverrideBlock title={t('Rendimiento (Linux)')} enabled={bool('OverridePerformance')} onToggle={(v) => set('OverridePerformance', v)}>
                    <Field label="Feral GameMode">
                      <Toggle checked={bool('EnableFeralGamemode')} onChange={(v) => set('EnableFeralGamemode', v)} disabled={!bool('OverridePerformance')} />
                    </Field>
                    <Field label="MangoHud">
                      <Toggle checked={bool('EnableMangoHud')} onChange={(v) => set('EnableMangoHud', v)} disabled={!bool('OverridePerformance')} />
                    </Field>
                    <Field label={t('Usar la tarjeta de video dedicada')}>
                      <Toggle checked={bool('UseDiscreteGpu')} onChange={(v) => set('UseDiscreteGpu', v)} disabled={!bool('OverridePerformance')} />
                    </Field>
                    <Field label="Zink (OpenGL → Vulkan)">
                      <Toggle checked={bool('UseZink')} onChange={(v) => set('UseZink', v)} disabled={!bool('OverridePerformance')} />
                    </Field>
                  </OverrideBlock>
                ) : null}
                <div className="override on">
                  <div className="override-head">
                    <div>
                      <h4>{t('Data packs globales')}</h4>
                      <p className="muted small">{t('Data packs para todos los mundos. Necesita un mod como Global Packs o Paxi.')}</p>
                    </div>
                    <Toggle label={t('Data packs globales')} checked={bool('GlobalDataPacksEnabled')} onChange={(v) => set('GlobalDataPacksEnabled', v)} />
                  </div>
                  <div className="override-body">
                    <Input value={val('GlobalDataPacksPath')} placeholder="datapacks" disabled={!bool('GlobalDataPacksEnabled')} onChange={(e) => set('GlobalDataPacksPath', e.target.value)} />
                  </div>
                </div>
                <Experts what={t('Comandos, variables de entorno y librerías.')} inUse={['OverrideCommands', 'OverrideEnv', 'OverrideNativeWorkarounds'].some((k) => truthy(orig[k]))}>
                  <OverrideBlock title={t('Comandos personalizados')} enabled={bool('OverrideCommands')} onToggle={(v) => set('OverrideCommands', v)} hint={t('Variables: $INST_NAME, $INST_ID, $INST_DIR, $INST_MC_DIR, $INST_JAVA, $INST_JAVA_ARGS')}>
                    <label className="label">{t('Antes de iniciar')}</label>
                    <Input aria-label={t('Antes de iniciar')} className="mono" maxLength={LIMITS.path} value={val('PreLaunchCommand', gval('PreLaunchCommand'))} onChange={(e) => set('PreLaunchCommand', e.target.value)} disabled={!bool('OverrideCommands')} />
                    <label className="label">{t('Comando que abre el juego (wrapper)')}</label>
                    <Input aria-label={t('Comando que abre el juego (wrapper)')} className="mono" maxLength={LIMITS.path} value={val('WrapperCommand', gval('WrapperCommand'))} onChange={(e) => set('WrapperCommand', e.target.value)} disabled={!bool('OverrideCommands')} />
                    <label className="label">{t('Después de cerrar')}</label>
                    <Input aria-label={t('Después de cerrar')} className="mono" maxLength={LIMITS.path} value={val('PostExitCommand', gval('PostExitCommand'))} onChange={(e) => set('PostExitCommand', e.target.value)} disabled={!bool('OverrideCommands')} />
                  </OverrideBlock>
                  <EnvFields s={helpers} />
                  <OverrideBlock title={t('Ventana y sonido (GLFW y OpenAL)')} enabled={bool('OverrideNativeWorkarounds')} onToggle={(v) => set('OverrideNativeWorkarounds', v)}>
                    <Field label={t('Usar el GLFW de tu sistema (ventana)')}>
                      <Toggle checked={bool('UseNativeGLFW')} onChange={(v) => set('UseNativeGLFW', v)} disabled={!bool('OverrideNativeWorkarounds')} />
                    </Field>
                    <LibraryPath label={t('Dónde está GLFW')} value={val('CustomGLFWPath', gval('CustomGLFWPath', ''))} disabled={!bool('OverrideNativeWorkarounds') || !bool('UseNativeGLFW')} onChange={(v) => set('CustomGLFWPath', v)} />
                    <Field label={t('Usar el OpenAL de tu sistema (sonido)')}>
                      <Toggle checked={bool('UseNativeOpenAL')} onChange={(v) => set('UseNativeOpenAL', v)} disabled={!bool('OverrideNativeWorkarounds')} />
                    </Field>
                    <LibraryPath label={t('Dónde está OpenAL')} value={val('CustomOpenALPath', gval('CustomOpenALPath', ''))} disabled={!bool('OverrideNativeWorkarounds') || !bool('UseNativeOpenAL')} onChange={(v) => set('CustomOpenALPath', v)} />
                  </OverrideBlock>
                </Experts>
              </>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
