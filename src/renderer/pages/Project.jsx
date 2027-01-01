// Project page (mod / modpack / pack): description, versions, gallery.
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderBody, openLinks } from '../lib/richText.js';
import TrustMark from '../components/TrustMark.jsx';
import Icon from '../components/Icon.jsx';
import ModNotes, { ModpackModsNotesDialog, ProposeModNoteDialog } from '../components/ModNotes.jsx';
import ModpackContents, { usePackContents, PackModsNotes } from '../components/ModpackContents.jsx';
import { Button, Tabs, Spinner, Empty, SourceBadge, Select, EnvBadge } from '../components/ui.jsx';
import { compareVersions } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useDialogFocus } from '../lib/focus.js';
import { formatCount, formatDate, timeAgo, formatSize } from '../lib/format.js';
import { projectCategory } from '../lib/project-categories.js';
import { useInstalled, isInstalled, useInstaller, useHiddenProjects, useFavorites, packProfile } from './browseShared.jsx';
import { projectKey } from '../../shared/hiddenProjects.js';
import BrandLogo from '../components/BrandLogo.jsx';
import { typeAllowed, modLoadersFor, loadersRun, versionCompatible } from '../../shared/compat.js';
import { SafeImg } from '../lib/images.jsx';
import { ProjectRow } from './Browse.jsx';

export default function Project() {
  const app = useApp();
  const { route } = app;
  const instance = route.instanceId ? app.instances.find((i) => i.id === route.instanceId) : null;
  const [p, setP] = useState(null);
  const hidden = useHiddenProjects();
  const favs = useFavorites();
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [tab, setTab] = useState('description');
  const [versions, setVersions] = useState(null);
  const [allVersions, setAllVersions] = useState(null);
  // Filters for the Versions tab (start with the instance's version/loader)
  const [fGame, setFGame] = useState(instance ? instance.mcVersion || '' : '');
  const [fLoader, setFLoader] = useState(instance && instance.loader ? instance.loader.id : '');
  const [fType, setFType] = useState('');
  const [going, setGoing] = useState(''); // the version being installed
  const [lightbox, setLightbox] = useState(-1);
  const viewer = useRef(null);
  useDialogFocus(viewer, Boolean(lightbox >= 0 && p && p.gallery && p.gallery[lightbox]));
  // heard on the window: at the last picture the arrow is turned off and loses the focus
  const pictures = p && p.gallery ? p.gallery.length : 0;
  useEffect(() => {
    if (lightbox < 0) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightbox(-1);
      else if (e.key === 'ArrowRight' && !e.altKey) setLightbox((v) => Math.min(pictures - 1, v + 1));
      else if (e.key === 'ArrowLeft' && !e.altKey) setLightbox((v) => Math.max(0, v - 1));
      else return;
      e.preventDefault(); // used here: the page below stays
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, pictures]);
  const { installed } = useInstalled(instance ? instance.id : null, p ? p.type : null, route.world);
  const { install, busy } = useInstaller();

  useEffect(() => {
    let alive = true;
    setP(null);
    setError('');
    setTab('description');
    setAllVersions(null); // (the filters offer this project's, not the last one's)
    call('platforms.project', route.source, route.id)
      .then((x) => alive && setP(x))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [route.source, route.id, again]);

  // Inside a profile: is there a version of this project that works there?
  const [compat, setCompat] = useState({ ok: true, reason: '' });
  useEffect(() => {
    if (!instance || !p || p.type === 'modpack') return setCompat({ ok: true, reason: '' });
    if (!typeAllowed(instance, p.type)) {
      return setCompat({
        ok: false,
        reason: p.type === 'mod' ? t('Este perfil es vanilla: para usar mods, ponle Fabric, Forge, NeoForge o Quilt.') : t('Este perfil es vanilla: los shaders necesitan un cargador de mods con Iris u OptiFine.'),
      });
    }
    if (p.type === 'resourcepack' || p.type === 'shader') return setCompat({ ok: true, reason: '' });
    let alive = true;
    setCompat({ ok: null, reason: '' });
    const filters = p.type === 'world' ? {} : { gameVersion: instance.mcVersion, loaders: p.type === 'mod' ? modLoadersFor(instance) : undefined };
    call('platforms.versions', p.source, p.id, filters)
      .then((list) => {
        if (!alive) return;
        const ok = list.some((v) => versionCompatible(v, instance, p.type));
        const loader = instance.loader ? { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt' }[instance.loader.id] || instance.loader.id : '';
        setCompat({ ok, reason: ok ? '' : p.type === 'world' ? t('Este mapa es de una versión más nueva que {v}.', { v: instance.mcVersion }) : p.type === 'mod' ? t('No tiene una versión para {v} con {l}.', { v: instance.mcVersion, l: loader }) : t('No tiene una versión para {v}.', { v: instance.mcVersion }) });
      })
      .catch(() => alive && setCompat({ ok: true, reason: '' }));
    return () => {
      alive = false;
    };
  }, [p, instance && instance.id, instance && instance.mcVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- not every time the profile's data is read again

  const isMod = p && (p.type === 'mod' || p.type === 'modpack');
  useEffect(() => {
    if (tab !== 'versions' || !p) return undefined;
    let alive = true; // (another filter chosen meanwhile: its list, not this one)
    setVersions(null);
    const filters = {};
    if (fGame) filters.gameVersion = fGame;
    if (fLoader && isMod) filters.loaders = p.type === 'mod' ? loadersRun(fLoader) : [fLoader];
    call('platforms.versions', p.source, p.id, filters)
      .then((list) => {
        if (!alive) return;
        setVersions(list);
        if (!fGame && !fLoader) setAllVersions(list);
      })
      .catch((e) => {
        if (!alive) return;
        app.showError(e);
        setVersions([]);
      });
    return () => {
      alive = false;
    };
  }, [tab, p, fGame, fLoader]); // eslint-disable-line react-hooks/exhaustive-deps -- app changes with everything: only these ask again

  // Options: everything the project supports (plus what the loaded versions show)
  const gameOptions = useMemo(() => {
    const set = new Set([...((p && p.gameVersions) || []), ...((allVersions || []).flatMap((v) => v.gameVersions))]);
    if (fGame) set.add(fGame);
    return [...set].filter((v) => /^\d/.test(v)).sort((a, b) => compareVersions(b, a));
  }, [p, allVersions, fGame]);
  const loaderOptions = useMemo(() => {
    const set = new Set([...((p && p.loaders) || []), ...((allVersions || []).flatMap((v) => v.loaders))]);
    if (fLoader) set.add(fLoader);
    return [...set].filter((l) => l && !['minecraft', 'datapack'].includes(l)).sort();
  }, [p, allVersions, fLoader]);
  const shownVersions = useMemo(() => (versions || []).filter((v) => !fType || v.type === fType), [versions, fType]);
  const loaderLabel = (l) => ({ neoforge: 'NeoForge', fabric: 'Fabric', forge: 'Forge', quilt: 'Quilt', liteloader: 'LiteLoader', iris: 'Iris', optifine: 'OptiFine', canvas: 'Canvas', vanilla: 'Vanilla' })[l] || l.charAt(0).toUpperCase() + l.slice(1);

  const body = useMemo(() => (p ? renderBody(p.body, p.bodyFormat) : ''), [p]);
  // a modpack's mods, with their notes (a quick look from the server)
  const contents = usePackContents(p && p.type === 'modpack' ? p : null);
  // the same project on the other site: from the list it was opened from, or looked up
  const [found, setFound] = useState(null);
  const pSource = p ? p.source : '';
  const pId = p ? p.id : '';
  const alsoOn = Boolean(route.alsoOn);
  useEffect(() => {
    setFound(null);
    if (!pId || alsoOn) return undefined;
    let alive = true;
    call('platforms.counterpart', pSource, pId)
      .then((o) => alive && setFound(o))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pSource, pId, alsoOn]);
  const other = route.alsoOn || found;

  if (error)
    return (
      <div className="page">
        <Empty icon="alert" title={t('No se pudo cargar el proyecto')} text={error}>
          <div className="row">
            <Button onClick={app.back}>{t('Volver')}</Button>
            <Button onClick={() => setAgain((n) => n + 1)}>{t('Reintentar')}</Button>
          </div>
        </Empty>
      </div>
    );
  if (!p)
    return (
      <div className="page">
        <div className="center-spinner">
          <Spinner />
        </div>
      </div>
    );

  const inst = instance && isInstalled(installed, p);
  const key = `${p.source}:${p.id}`;
  const installVersion = async (v) => {
    setGoing(v.id);
    await install(p, { instanceId: instance ? instance.id : undefined, versionId: v.id, version: v, world: route.world });
    setGoing('');
  };
  // a modpack already installed (not when adding to a profile)
  const profile = instance ? null : packProfile(app.instances, { ...p, alsoOn: p.alsoOn || route.alsoOn });

  return (
    <div className="page project-page">
      <button className="back-link" onClick={app.back}>
        <Icon name="arrowLeft" size={18} />
        {t('Volver')}
      </button>
      <div className="project-head">
        <SafeImg className="project-icon" src={p.icon} fallback={<span className="project-icon placeholder"><Icon name="box" size={48} /></span>} />
        <div className="project-titles">
          <h1>{p.title}</h1>
          <div className="row wrap muted">
            {p.author ? <span>{t('por {a}', { a: p.author })}</span> : null}
            <span>
              <Icon name="download" size={16} /> {formatCount(p.downloads)}
            </span>
            <span>
              <Icon name="history" size={16} /> {t('Actualizado {when}', { when: timeAgo(p.updated).toLowerCase() })}
            </span>
            {p.license ? <span>{p.license}</span> : null}
            <TrustMark p={p} label />
          </div>
          <p className="project-summary">{p.description}</p>
          <ModNotes item={p} />
          {p.type === 'modpack' ? <PackModsNotes project={p} contents={contents} /> : null}
          <div className="row wrap project-notes-actions">
            {p.type === 'modpack' && contents.state === 'ready' ? (
              <button className="link-btn" onClick={() => setTab('contents')}>
                {t('Ver sus mods ({n})', { n: contents.entries.filter((e) => e.folder === 'mods').length })}
              </button>
            ) : p.type === 'modpack' && contents.state !== 'loading' ? (
              <button className="link-btn" onClick={() => app.openDialog(ModpackModsNotesDialog, { project: p })}>
                {t('Ver los avisos de sus mods')}
              </button>
            ) : null}
            <button className="link-btn" onClick={() => app.openDialog(ProposeModNoteDialog, { item: { name: p.title, source: p.source, id: p.id, slug: p.slug }, pack: p.type === 'modpack' })}>
              {t('Proponer un aviso')}
            </button>
          </div>
          <div className="row wrap">
            <SourceBadge source={p.source} />
            {other ? <SourceBadge source={other.source} onClick={() => app.navigate({ ...route, source: other.source, id: other.id, alsoOn: { source: p.source, id: p.id } })} /> : null}
            {p.type === 'mod' ? <EnvBadge env={p.env} /> : null}
            {(p.categories || []).slice(0, 5).map((c) => (
              <span key={c} className="chip">
                {projectCategory(c)}
              </span>
            ))}
          </div>
        </div>
        <div className="project-actions">
          {inst ? (
            <Button variant="secondary" size="lg" icon="check" disabled>
              {t('Instalado')}
            </Button>
          ) : profile ? (
            // a modpack already installed: its profile
            <Button variant="primary" size="lg" icon="arrowRight" data-tip={profile.name} onClick={() => app.navigate({ page: 'instance', id: profile.id })}>
              {t('Ver perfil')}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="lg"
              icon={compat.ok === false ? 'lock' : 'download'}
              loading={busy.has(key) || compat.ok === null}
              disabled={compat.ok === false}
              data-tip={compat.reason || undefined}
              onClick={() => install(p, { instanceId: instance ? instance.id : undefined, world: route.world })}
            >
              {p.type === 'modpack' ? t('Instalar modpack') : compat.ok === false ? t('No compatible') : instance ? t('Instalar en {name}', { name: instance.name }) : t('Instalar…')}
            </Button>
          )}
          {p.type === 'modpack' && !inst && !profile ? (
            <Button variant="secondary" size="lg" icon="listOptions" disabled={busy.has(key)} data-tip={t('Elige qué mods, resource packs y shaders instalar')} onClick={() => install(p, { customize: true })}>
              {t('Elegir contenido…')}
            </Button>
          ) : null}
          {/* ★: at hand from any profile (Explorar / Agregar contenido → Favoritos) */}
          {favs.isFavorite({ ...p, alsoOn: p.alsoOn || route.alsoOn }) ? (
            <Button variant="ghost" icon="star" className="fav-btn on" data-tip={t('Quitar de favoritos')} onClick={() => favs.toggle({ ...p, alsoOn: p.alsoOn || route.alsoOn })}>
              {t('En favoritos')}
            </Button>
          ) : (
            <Button variant="ghost" icon="star" className="fav-btn" onClick={() => favs.toggle({ ...p, alsoOn: p.alsoOn || route.alsoOn })}>
              {t('Agregar a favoritos')}
            </Button>
          )}
          <Button variant="ghost" className="with-logo" onClick={() => call('app.openExternal', p.url).catch(app.showError)}>
            <BrandLogo brand={p.source} size={18} title="" />
            {t('Abrir en {site}', { site: p.source === 'curseforge' ? 'CurseForge' : 'Modrinth' })}
          </Button>
          {p.links && p.links.source ? (
            <Button variant="ghost" icon="link" onClick={() => call('app.openExternal', p.links.source).catch(app.showError)}>
              {t('Código fuente')}
            </Button>
          ) : null}
          {p.links && p.links.issues ? (
            <Button variant="ghost" icon="alert" onClick={() => call('app.openExternal', p.links.issues).catch(app.showError)}>
              {t('Reportar problemas')}
            </Button>
          ) : null}
          {/* "No mostrar más": out of every list from now on (Ajustes → Addons → Proyectos ocultos) */}
          {hidden.isHidden({ ...p, alsoOn: p.alsoOn || route.alsoOn }) ? (
            <Button
              variant="ghost"
              icon="eye"
              onClick={() =>
                call('projects.unhide', projectKey(p))
                  .then(() => (route.alsoOn ? call('projects.unhide', `${route.alsoOn.source}:${route.alsoOn.id}`) : null))
                  .then(() => app.refreshState())
                  .catch(app.showError)
              }
            >
              {t('Mostrar de nuevo en las listas')}
            </Button>
          ) : (
            <Button variant="ghost" icon="eyeOff" onClick={() => hidden.hide({ ...p, alsoOn: p.alsoOn || route.alsoOn })}>
              {t('No mostrar más')}
            </Button>
          )}
        </div>
        {compat.ok === false && !inst ? (
          <p className="compat-note">
            <Icon name="lock" size={16} />
            {compat.reason}
          </p>
        ) : null}
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'description', label: t('Descripción') },
          ...(p.type === 'modpack' ? [{ value: 'contents', label: t('Contenido'), count: contents.entries ? contents.entries.length : 0 }] : []),
          // which modpacks bring it (Modrinth says what each modpack carries)
          ...(['mod', 'resourcepack', 'shader'].includes(p.type) ? [{ value: 'packs', label: t('En modpacks') }] : []),
          { value: 'versions', label: t('Versiones') },
          { value: 'gallery', label: t('Galería'), count: p.gallery ? p.gallery.length : 0 },
        ]}
      />
      <div className="project-body">
        {tab === 'description' ? (
          <div
            className="markdown selectable"
            dangerouslySetInnerHTML={{ __html: body }}
            onClick={openLinks((url) => call('app.openExternal', url))}
          />
        ) : null}
        {tab === 'versions' ? (
          <div className="versions">
            <div className="version-filters">
              <Select
                value={fGame}
                onChange={setFGame}
                maxHeight={360}
                options={[{ value: '', label: t('Todas las versiones') }, ...gameOptions.map((v) => ({ value: v, label: v }))]}
              />
              {isMod && loaderOptions.length ? (
                <Select value={fLoader} onChange={setFLoader} options={[{ value: '', label: t('Todos los cargadores') }, ...loaderOptions.map((l) => ({ value: l, label: loaderLabel(l) }))]} />
              ) : null}
              <Select
                value={fType}
                onChange={setFType}
                options={[
                  { value: '', label: t('Todos los tipos') },
                  { value: 'release', label: t('Estable') },
                  { value: 'beta', label: 'Beta' },
                  { value: 'alpha', label: 'Alpha' },
                ]}
              />
              {fGame || fLoader || fType ? (
                <Button variant="ghost" size="sm" icon="x" onClick={() => (setFGame(''), setFLoader(''), setFType(''))}>
                  {t('Quitar filtros')}
                </Button>
              ) : null}
              {instance ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="cube"
                  onClick={() => {
                    setFGame(instance.mcVersion || '');
                    setFLoader(instance.loader ? instance.loader.id : '');
                  }}
                >
                  {t('Compatibles con {name}', { name: instance.name })}
                </Button>
              ) : null}
            </div>
            {versions === null ? (
              <div className="center-spinner">
                <Spinner />
              </div>
            ) : shownVersions.length === 0 ? (
              <Empty icon="box" title={t('No hay versiones con esos filtros')} />
            ) : (
              <div className="version-table">
                {shownVersions.slice(0, 150).map((v) => {
                  const f = v.files.find((x) => x.primary) || v.files[0];
                  return (
                    <div key={v.id} className="version-item">
                      <span className={`vtype vt-${v.type}`}>{v.type === 'release' ? 'R' : v.type === 'beta' ? 'B' : 'A'}</span>
                      <div className="version-main">
                        <strong>{v.name}</strong>
                        <small className="muted">
                          {v.gameVersions.slice(0, 6).join(', ')}
                          {v.gameVersions.length > 6 ? '…' : ''} · {v.loaders.map(loaderLabel).join(', ')}
                        </small>
                      </div>
                      {p.type === 'mod' ? <EnvBadge env={v.env || p.env} compact className="version-env" /> : null}
                      <span className="muted">{formatDate(Date.parse(v.date))}</span>
                      <span className="muted">{f ? formatSize(f.size) : ''}</span>
                      <Button size="sm" variant="secondary" icon="download" loading={going === v.id} disabled={busy.has(key) || !f || !f.url || (instance && p.type !== 'modpack' && !versionCompatible(v, instance, p.type))} title={f && !f.url ? t('El autor no permite descargas desde otras apps') : instance && p.type !== 'modpack' && !versionCompatible(v, instance, p.type) ? t('No funciona en {name}', { name: instance.name }) : ''} onClick={() => installVersion(v)}>
                        {t('Instalar')}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
        {tab === 'contents' && p.type === 'modpack' ? <ModpackContents project={p} contents={contents} /> : null}
        {tab === 'packs' ? <InModpacks p={p} /> : null}
        {tab === 'gallery' ? (
          p.gallery && p.gallery.length ? (
            <div className="gallery">
              {p.gallery.map((g, i) => (
                <button key={i} className="gallery-item" onClick={() => setLightbox(i)}>
                  <img src={g.thumb || g.url} alt={g.title} loading="lazy" />
                  {g.title ? <span>{g.title}</span> : null}
                </button>
              ))}
            </div>
          ) : (
            <Empty icon="image" title={t('Sin imágenes')} />
          )
        ) : null}
      </div>
      {lightbox >= 0 && p.gallery[lightbox] ? (
        <div
          ref={viewer}
          tabIndex={-1}
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={p.gallery[lightbox].title || p.title}
          onMouseDown={(e) => e.target === e.currentTarget && e.detail < 2 && setLightbox(-1)}
        >
          <div className="lightbox-top">
            <span className="lightbox-name">{p.gallery[lightbox].title}</span>
            <span className="spacer" />
            <button className="icon-btn" aria-label={t('Cerrar')} onClick={() => setLightbox(-1)}>
              <Icon name="x" size={22} />
            </button>
          </div>
          <img className="lightbox-img" src={p.gallery[lightbox].url} alt="" />
          <button className="lb-nav prev" aria-label={t('Anterior')} disabled={lightbox === 0} onClick={() => setLightbox((v) => v - 1)}>
            <Icon name="chevronLeft" size={34} />
          </button>
          <button className="lb-nav next" aria-label={t('Siguiente')} disabled={lightbox === p.gallery.length - 1} onClick={() => setLightbox((v) => v + 1)}>
            <Icon name="chevronRight" size={34} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

// The modpacks that bring this project, among the most downloaded and most
// followed of Modrinth (and those whose name matches): it is said how many were
// looked at, so nobody takes it for every modpack there is
function InModpacks({ p }) {
  const app = useApp();
  const { install, busy } = useInstaller();
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [shown, setShown] = useState(12);
  useEffect(() => {
    let alive = true;
    setR(null);
    setErr('');
    setShown(12);
    call('platforms.modpacksWith', p.source, p.id, { title: p.title, loaders: p.loaders || [] })
      .then((x) => alive && setR(x))
      .catch((e) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [p.source, p.id, p.title, p.loaders]);
  if (err) return <Empty icon="alert" title={t('No se pudo buscar')} text={err} />;
  if (!r)
    return (
      <div className="center-spinner">
        <Spinner />
      </div>
    );
  if (!r.searched) return <Empty icon="layers" title={t('Solo está en CurseForge')} text={t('Solo se sabe qué modpacks lo traen si está en Modrinth.')} />;
  if (!r.packs.length) return <Empty icon="layers" title={t('Ningún modpack popular lo trae')} text={t('Se revisaron los {n} más populares de Modrinth.', { n: r.checked })} />;
  return (
    <div className="in-packs">
      <p className="in-packs-note">
        <Icon name="layers" size={18} />
        {t('Lo traen {n} de los {m} modpacks más populares de Modrinth.', { n: r.packs.length, m: r.checked })}
      </p>
      <div className="proj-list">
        {r.packs.slice(0, shown).map((m) => (
          <ProjectRow
            key={`${m.source}:${m.id}`}
            p={m}
            installed={false}
            busy={busy.has(`${m.source}:${m.id}`)}
            actionLabel={t('Instalar')}
            profile={packProfile(app.instances, m)}
            onProfile={() => app.navigate({ page: 'instance', id: packProfile(app.instances, m).id })}
            onInstall={() => install(m, {})}
            onOpen={() => app.navigate({ page: 'project', source: m.source, id: m.id })}
          />
        ))}
      </div>
      {r.packs.length > shown ? (
        <div className="load-more">
          <Button variant="secondary" onClick={() => setShown((n) => n + 24)}>
            {t('Ver más')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
