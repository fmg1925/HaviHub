// Smaller instance dialogs: clone, share/export, move to group, install results.
import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Input, Checkbox, Select, Pills, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import InstanceImage from '../components/InstanceImage.jsx';
import { call } from '../lib/api.js';
import { t, tm } from '../lib/i18n.js';
import { copyName } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import { LIMITS } from '../../shared/limits.js';
import { compatIssue, cmpVersion } from '../../shared/compat.js';
import { compatText } from '../lib/compatText.js';
import CreateInstanceDialog from './CreateInstanceDialog.jsx';
import { useLanShare } from './LanDialogs.jsx';
import { SHARE_LAUNCHERS, LauncherPicker, ShareChoice, startChoice, choiceForExport, plainTexts } from './ShareParts.jsx';

export function CloneDialog({ instance, onResolve }) {
  const app = useApp();
  const [name, setName] = useState(() => copyName(instance.name));
  const [copyWorlds, setCopyWorlds] = useState(true);
  const [copyScreenshots, setCopyScreenshots] = useState(false);
  const [keepPlaytime, setKeepPlaytime] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={t('Duplicar como…')}
      icon="clone"
      closeOnBackdrop={false}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const id = await call('instances.clone', instance.id, { name, copyWorlds, copyScreenshots, keepPlaytime });
                app.toast(t('Perfil duplicado'), { type: 'success' });
                onResolve(id);
              } catch (e) {
                app.showError(e);
                setBusy(false);
              }
            }}
          >
            {t('Duplicar')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <label className="label">{t('Nombre de la copia')}</label>
        <Input aria-label={t('Nombre de la copia')} value={name} autoFocus maxLength={LIMITS.instanceName} counter onChange={(e) => setName(e.target.value)} />
        <Checkbox checked={copyWorlds} onChange={setCopyWorlds} label={t('Copiar mundos')} />
        <Checkbox checked={copyScreenshots} onChange={setCopyScreenshots} label={t('Copiar capturas de pantalla')} />
        <Checkbox checked={keepPlaytime} onChange={setKeepPlaytime} label={t('Conservar el tiempo jugado')} />
      </div>
    </Modal>
  );
}

// The name a setting has in Opciones del perfil (keys from launchsettings.js)
function settingLabel(key) {
  if (key.startsWith('Env ')) return t('variable {name}', { name: key.slice(4) });
  const names = { PreLoadCommand: t('Antes de cargar el perfil'), PreLaunchCommand: t('Antes de iniciar'), WrapperCommand: t('Comando que abre el juego (wrapper)'), PostExitCommand: t('Después de cerrar'), JavaPath: t('Instalación de Java'), JvmArgs: t('Argumentos de Java'), CustomGLFWPath: t('Dónde está GLFW'), CustomOpenALPath: t('Dónde está OpenAL') };
  return names[key] || key;
}

// Why a mod goes to the server or stays out (source from serverpack.js classifyMod)
function serverReason(m) {
  if (m.source === 'jar') return m.server ? t('El propio mod dice que es de servidor') : t('El propio mod dice que el servidor no lo necesita');
  if (m.source === 'modrinth') return m.server ? t('Modrinth: funciona en servidores') : t('Modrinth: el servidor no lo necesita');
  if (m.source === 'curseforge') return m.server ? t('CurseForge: funciona en servidores') : t('CurseForge: el servidor no lo necesita');
  if (m.source === 'metadata') return m.server ? t('Datos de la instalación: funciona en servidores') : t('Datos de la instalación: el servidor no lo necesita');
  if (m.source === 'list') return t('Se sabe que el servidor no necesita este mod');
  return t('Nada dice dónde funciona: se incluye por si acaso');
}

// "Servidor (.zip)": the mods a dedicated server needs, already chosen; the
// person can change any of them before exporting.
function ServerExport({ preview, chosen, onToggle, onReset }) {
  if (preview && preview.error) return <div className="banner warn"><Icon name="alert" size={20} /><span>{preview.error.message}</span></div>;
  if (!preview) {
    return (
      <div className="row server-loading">
        <Spinner size={18} />
        <span className="muted">{t('Buscando qué mods van en el servidor…')}</span>
      </div>
    );
  }
  const changed = preview.mods.some((m) => m.server !== chosen.has(m.fileName));
  const loader = preview.loader ? `${preview.loader.name} ${preview.loader.version}` : 'Vanilla';
  return (
    <>
      {preview.mods.length ? (
        <>
          <div className="import-list-head">
            <strong>{t('{n} de {total} mods van al servidor', { n: chosen.size, total: preview.mods.length })}</strong>
            <span className="muted small">
              {t('Se marcan solos según el propio mod, Modrinth y CurseForge. Puedes cambiar cualquiera.')}
              {changed ? (
                <>
                  {' '}
                  <button className="link-btn" onClick={onReset}>
                    {t('Volver a lo recomendado')}
                  </button>
                </>
              ) : null}
            </span>
          </div>
          <div className="import-list share-list server-list">
            {preview.mods.map((m) => {
              const on = chosen.has(m.fileName);
              return (
                <div key={m.fileName} className={`import-row ${on ? 'on' : ''}`} onClick={() => onToggle(m.fileName, !on)}>
                  <Checkbox name={m.name} checked={on} onChange={(v) => onToggle(m.fileName, v)} />
                  <span className="import-row-main">
                    <strong title={m.fileName}>{m.name}</strong>
                    <small className="muted">
                      {m.version ? `${m.version} · ` : ''}
                      {serverReason(m)}
                    </small>
                  </span>
                  <span className={`server-side ${m.server ? (m.sure ? 'server' : 'unsure') : 'client'}`}>{m.server ? (m.sure ? t('Servidor') : t('Sin confirmar')) : t('Solo en tu juego')}</span>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <p className="muted">{t('Este perfil no tiene mods activados.')}</p>
      )}
      {preview.offline ? (
        <div className="banner warn">
          <Icon name="alert" size={20} />
          <span>{t('Modrinth no respondió: revisa la lista antes de exportar.')}</span>
        </div>
      ) : null}
      <p className="muted small">{preview.folders.length ? t('También va la configuración: {list}. No van los mundos, resource packs, shaders ni tus opciones.', { list: preview.folders.map((f) => `${f}/`).join(', ') }) : t('No van los mundos, resource packs, shaders ni tus opciones.')}</p>
      <div className="info-box">
        <Icon name="info" size={18} />
        <span>{t('Instala {loader} para Minecraft {mc} en el servidor y copia ahí lo del .zip. Los pasos están en LEEME-SERVIDOR.txt.', { loader, mc: preview.mcVersion || '?' })}</span>
      </div>
    </>
  );
}

// "Compartir perfil": a CurseForge modpack (.zip, what the CurseForge app
// imports), a Modrinth modpack (.mrpack), a Prism instance (.zip) or the mods
// and configuration a server of this profile needs (.zip); or, with "Red
// local", straight to another computer on the same network with a code.
export function ShareDialog({ instance, onResolve }) {
  const app = useApp();
  // "launcher" (a file for another launcher), "server" or "lan"
  const [tab, setTab] = useState('launcher');
  const [launcher, setLauncher] = useState('curseforge');
  const spec = SHARE_LAUNCHERS.find((l) => l.id === launcher);
  const lan = useLanShare(instance, () => onResolve(null));
  // already being shared nearby: open on it, with its code in sight
  useEffect(() => {
    if (lan.sharing) setTab('lan');
  }, [lan.sharing]);
  const [name, setName] = useState(instance.name);
  const [version, setVersion] = useState('1.0.0');
  const [author, setAuthor] = useState(app.activeAccount && !app.config.privacy.streamerMode ? app.activeAccount.name : '');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  // what of the profile goes
  const [contents, setContents] = useState(null);
  const [choice, setChoice] = useState(startChoice);
  useEffect(() => {
    let alive = true;
    call('instances.shareContents', instance.id).then(
      (c) => alive && setContents(c),
      () => alive && setContents({ mods: [], resourcepacks: [], shaderpacks: [], worlds: [], options: true, servers: true, other: 1 }),
    );
    return () => {
      alive = false;
    };
  }, [instance.id]);
  // this PC's commands, Java and variables: left out of a Prism .zip unless checked
  const [personal, setPersonal] = useState([]);
  const [sharePersonal, setSharePersonal] = useState(false);
  useEffect(() => {
    let alive = true;
    call('instances.exportSettings', instance.id).then((list) => alive && setPersonal(list || []), () => {});
    return () => {
      alive = false;
    };
  }, [instance.id]);
  // server: what goes to the server (asked once, when its tab opens)
  const [serverPv, setServerPv] = useState(null);
  const [serverMods, setServerMods] = useState(() => new Set());
  const recommended = (pv) => new Set(pv.mods.filter((m) => m.server).map((m) => m.fileName));
  useEffect(() => {
    if (tab !== 'server' || serverPv) return undefined;
    let alive = true;
    call('instances.serverPreview', instance.id).then(
      (pv) => {
        if (!alive) return;
        setServerPv(pv);
        setServerMods(recommended(pv));
      },
      (e) => alive && setServerPv({ error: e }),
    );
    return () => {
      alive = false;
    };
  }, [tab, instance.id, serverPv]);
  const toggleServerMod = (fileName, on) =>
    setServerMods((prev) => {
      const next = new Set(prev);
      if (on) next.add(fileName);
      else next.delete(fileName);
      return next;
    });
  const exportFile = async () => {
    setBusy(true);
    try {
      const opts =
        tab === 'server'
          ? { format: 'server', mods: [...serverMods] }
          : { launcher, name, version, author, summary, choice: choiceForExport(choice, contents, launcher), personalSettings: sharePersonal ? 'keep' : 'drop', ...(launcher === 'minecraft' ? { texts: plainTexts(instance.loader && instance.loader.id) } : {}) };
      const dest = await call('instances.export', instance.id, opts);
      if (dest) {
        app.toast(t('Exportado en {p}', { p: dest }), { type: 'success' });
        onResolve(dest);
      } else setBusy(false);
    } catch (e) {
      app.showError(e);
      setBusy(false);
    }
  };
  const has = (f) => spec.fields.includes(f);
  return (
    <Modal
      title={t('Compartir perfil')}
      icon="share"
      className="share-dialog"
      closeOnBackdrop={false}
      onClose={() => onResolve(null)}
      width={820}
      footer={
        tab === 'lan' ? (
          lan.footer
        ) : (
          <>
            <Button variant="ghost" onClick={() => onResolve(null)}>
              {t('Cancelar')}
            </Button>
            <Button variant="primary" icon="shareBox" loading={busy} disabled={tab === 'server' ? !serverPv || Boolean(serverPv.error) : !contents} onClick={exportFile}>
              {t('Exportar')}
            </Button>
          </>
        )
      }
    >
      <div className="stack">
        <Pills
          value={tab}
          onChange={setTab}
          options={[
            { value: 'launcher', label: t('Archivo'), icon: 'shareBox', title: t('Un archivo para Havi Hub, CurseForge, Modrinth, Prism, ATLauncher, FTB, Technic o el launcher oficial') },
            { value: 'server', label: t('Servidor'), icon: 'server', title: t('Solo los mods y la configuración que necesita un servidor') },
            { value: 'lan', label: t('Red local'), icon: 'monitor', title: t('A otro PC de tu red, con un código') },
          ]}
        />
        {tab === 'lan' ? (
          lan.body
        ) : tab === 'server' ? (
          <>
            <p className="muted">{t('Un .zip con lo que necesita un servidor: sus mods y su configuración. No van los que solo sirven en tu juego (minimapas, menús…).')}</p>
            <ServerExport preview={serverPv} chosen={serverMods} onToggle={toggleServerMod} onReset={() => serverPv && serverPv.mods && setServerMods(recommended(serverPv))} />
          </>
        ) : (
          <>
            <LauncherPicker value={launcher} onChange={setLauncher} />
            <div className="share-how">
              <Icon name="info" size={18} />
              <span>{spec.how()}</span>
            </div>
            {spec.fields.length ? (
              <div className="share-fields">
                <span className="share-field grow2">
                  <label className="label">{t('Nombre')}</label>
                  <Input aria-label={t('Nombre')} value={name} maxLength={LIMITS.instanceName} onChange={(e) => setName(e.target.value)} />
                </span>
                {has('version') ? (
                  <span className="share-field">
                    <label className="label">{t('Versión')}</label>
                    <Input aria-label={t('Versión')} value={version} maxLength={LIMITS.version} onChange={(e) => setVersion(e.target.value)} />
                  </span>
                ) : null}
                {has('author') ? (
                  <span className="share-field">
                    <label className="label">{t('Autor')}</label>
                    <Input aria-label={t('Autor')} value={author} maxLength={64} onChange={(e) => setAuthor(e.target.value)} />
                  </span>
                ) : null}
                {has('summary') ? (
                  <span className="share-field grow2">
                    <label className="label">{t('Descripción (opcional)')}</label>
                    <Input aria-label={t('Descripción (opcional)')} value={summary} maxLength={LIMITS.summary} onChange={(e) => setSummary(e.target.value)} />
                  </span>
                ) : null}
              </div>
            ) : null}
            <label className="label share-parts-label">{t('Qué incluir')}</label>
            {contents ? (
              <ShareChoice contents={contents} choice={choice} onChange={setChoice} launcher={launcher} personal={personal.map((x) => settingLabel(x.key))} sharePersonal={sharePersonal} onSharePersonal={setSharePersonal} />
            ) : (
              <div className="row server-loading">
                <Spinner size={18} />
                <span className="muted">{t('Revisando el perfil…')}</span>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export function MoveGroupDialog({ instance, instances, onResolve }) {
  const app = useApp();
  const list = instances || [instance];
  const [group, setGroup] = useState(list.length === 1 ? list[0].group || '' : '');
  const [newGroup, setNewGroup] = useState('');
  const options = [{ value: '', label: t('Sin grupo') }, ...app.groups.map((g) => ({ value: g, label: g })), { value: '__new', label: t('+ Nuevo grupo…') }];
  return (
    <Modal
      title={t('Mover a grupo')}
      icon="groupGrid"
      onClose={() => onResolve(null)}
      width={440}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button
            variant="primary"
            disabled={group === '__new' && !newGroup.trim()}
            onClick={async () => {
              const g = group === '__new' ? newGroup.trim() : group;
              try {
                // one at a time: every change rewrites the groups file
                for (const i of list) await call('instances.setGroup', i.id, g);
                onResolve(g);
              } catch (e) {
                app.showError(e);
              }
            }}
          >
            {t('Mover')}
          </Button>
        </>
      }
    >
      <div className="stack">
        {list.length === 1 ? (
          <div className="row">
            <InstanceImage instance={list[0]} size={44} className="rounded" />
            <strong>{list[0].name}</strong>
          </div>
        ) : (
          <strong>{t('{n} perfiles seleccionados', { n: list.length })}</strong>
        )}
        <Select value={group} options={options} onChange={setGroup} />
        {group === '__new' ? <Input value={newGroup} autoFocus maxLength={LIMITS.groupName} counter placeholder={t('Nombre del grupo')} onChange={(e) => setNewGroup(e.target.value)} /> : null}
      </div>
    </Modal>
  );
}

// Summary after installing content/modpacks, including CurseForge files whose
// authors don't allow third-party downloads.
export function InstallResultDialog({ result, title, updated = false, onResolve }) {
  const app = useApp();
  const { installed = [], skipped = [], blocked = [], failed = [], retry } = result || {};
  return (
    <Modal
      title={title || t('Resultado de la instalación')}
      icon={blocked.length || failed.length ? 'alert' : 'checkCircle'}
      onClose={() => onResolve(true)}
      width={620}
      footer={
        <>
          {retry && failed.length ? (
            <Button variant="secondary" icon="refresh" onClick={() => onResolve('retry')}>
              {t('Reintentar')}
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => onResolve(true)}>
            {t('Listo')}
          </Button>
        </>
      }
    >
      <div className="stack result-list">
        {installed.length ? (
          <div>
            <h4>{updated ? t('Actualizados') : t('Instalado')}</h4>
            {installed.map((i) => (
              <div key={i.fileName} className="result-row ok">
                <Icon name="check" size={16} />
                {i.title} <span className="muted">{i.version}</span> {i.isDep ? <span className="chip">{t('dependencia')}</span> : null}
              </div>
            ))}
          </div>
        ) : null}
        {skipped.length ? (
          <div>
            <h4>{t('No se instaló')}</h4>
            {skipped.map((i, n) => (
              <div key={n} className="result-row">
                <Icon name="info" size={16} />
                {i.title} <span className="muted">— {tm(i.reason)}</span>
              </div>
            ))}
          </div>
        ) : null}
        {blocked.length ? (
          <div>
            <h4>{t('Hay que descargarlos a mano')}</h4>
            <p className="muted small">{t('Sus autores solo permiten bajarlos desde su página. Descárgalos y ponlos en la carpeta indicada.')}</p>
            {blocked.map((b) => (
              <div key={b.fileName} className="result-row warn">
                <Icon name="alert" size={16} />
                <span className="grow">
                  {b.title} <span className="muted">({b.fileName})</span>
                </span>
                {b.url ? (
                  <Button size="sm" variant="secondary" icon="external" onClick={() => call('app.openExternal', b.url)}>
                    {t('Abrir página')}
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" icon="folder" onClick={() => call('app.openPath', b.folder).catch(app.showError)}>
                  {t('Carpeta')}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
        {failed.length ? (
          <div>
            <h4>{t('Con errores')}</h4>
            {failed.map((f, n) => (
              <div key={n} className="result-row err">
                <Icon name="xCircle" size={16} />
                {tm(f.title)} <span className="muted">— {tm(f.reason)}</span>
              </div>
            ))}
          </div>
        ) : null}
        {!installed.length && !skipped.length && !blocked.length && !failed.length ? <p className="muted">{t('No hubo cambios.')}</p> : null}
      </div>
    </Modal>
  );
}

// Choose which instance receives a mod/resource pack when browsing globally
// Which profile something from Discover goes into: only the profiles that
// can use it can be picked (no mods or shaders on vanilla, the right game
// version and loader for mods); the others are listed apart with the reason.
// "Crear un perfil compatible" makes one with a version and loader it supports.
function suggestProfile(subject, type) {
  const versions = (subject.gameVersions || []).filter((v) => /^\d+(\.\d+)+$/.test(v)).sort((a, b) => cmpVersion(b, a));
  const loaders = (subject.loaders || []).map((l) => String(l).toLowerCase());
  let loader = 'vanilla';
  if (type === 'mod') loader = ['fabric', 'neoforge', 'forge', 'quilt'].find((l) => loaders.includes(l)) || 'fabric';
  else if (type === 'shader') loader = 'fabric';
  return { mc: versions[0] || '', loader };
}

export function InstallTargetDialog({ project, version, onResolve }) {
  const app = useApp();
  const subject = version || project; // a chosen version says exactly where it runs
  const type = project.type;
  const rows = app.instances.filter((i) => !i.broken).map((i) => ({ inst: i, issue: compatIssue(subject, i, type) }));
  const ok = rows.filter((r) => !r.issue);
  const no = rows.filter((r) => r.issue);
  const [selected, setSelected] = useState(ok[0] ? ok[0].inst.id : '');
  const [showNo, setShowNo] = useState(!ok.length);
  const createCompatible = async () => {
    const id = await app.openDialog(CreateInstanceDialog, { preset: suggestProfile(subject, type) });
    if (!id) return;
    await app.refreshInstances();
    onResolve(id);
  };
  return (
    <Modal
      title={t('¿En qué perfil lo instalo?')}
      icon="download"
      onClose={() => onResolve(null)}
      width={660}
      footer={
        <>
          <Button variant={ok.length ? 'ghost' : 'primary'} icon="plus" onClick={createCompatible}>
            {t('Crear un perfil compatible')}
          </Button>
          <span className="spacer" />
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          {ok.length ? (
            <Button variant="primary" disabled={!selected} onClick={() => onResolve(selected)}>
              {t('Instalar')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="stack">
        <p className="muted">
          {t('Instalar')} <strong>{project.title}</strong>
        </p>
        {ok.length ? (
          <div className="target-list">
            {ok.map(({ inst: i }) => (
              <button key={i.id} className={`target-row ${selected === i.id ? 'active' : ''}`} onClick={() => setSelected(i.id)} onDoubleClick={() => onResolve(i.id)}>
                <InstanceImage instance={i} size={40} />
                <span className="grow">
                  <strong>{i.name}</strong>
                  <small className="muted">
                    {i.mcVersion} · {i.loader ? i.loader.name : 'Vanilla'}
                  </small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="target-none">
            <Icon name="info" size={20} />
            <span>{t('Ninguno de tus perfiles es compatible con {name}. Crea uno y se instala ahí.', { name: project.title })}</span>
          </div>
        )}
        {no.length ? (
          <>
            <button className="link-btn target-toggle" onClick={() => setShowNo((v) => !v)}>
              <Icon name={showNo ? 'chevronUp' : 'chevronDown'} size={16} />
              {t('No compatibles ({n})', { n: no.length })}
            </button>
            {showNo ? (
              <div className="target-list">
                {no.map(({ inst: i, issue }) => (
                  <div key={i.id} className="target-row disabled" aria-disabled="true">
                    <InstanceImage instance={i} size={40} />
                    <span className="grow">
                      <strong>{i.name}</strong>
                      <small className="muted">{compatText(issue)}</small>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
