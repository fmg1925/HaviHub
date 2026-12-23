// The Help page (both layouts): answers to the common questions, grouped by
// topic and searchable, written by Havikun, with the ways to reach him (a bug
// report from the launcher or the Discord) always at hand.
import { useMemo, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Button, SearchInput, Pills } from '../components/ui.jsx';
import { Logo } from '../components/Shell.jsx';
import ReportBugDialog from '../dialogs/ReportBugDialog.jsx';
import ImportLaunchersDialog from '../dialogs/ImportLaunchersDialog.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { DISCORD_INVITE, DISCORD_CHANNEL } from '../../shared/bugreport.js';
import { SUPPORT } from '../../shared/socials.js';

// Topics and their questions. `go`: a button under the answer that takes the
// person where the answer points.
function topics(app) {
  const settings = (section) => () => app.navigate({ page: 'settings', section });
  return [
    {
      id: 'start',
      icon: 'zap',
      label: t('Primeros pasos'),
      items: [
        {
          q: t('¿Qué es Havi Hub?'),
          a: t('Un launcher de Minecraft que hice para jugar sin anuncios y con todo a mano. Tiene el diseño de CurseForge y el de Modrinth, y no necesitas instalar nada más.'),
          go: { label: t('Elegir el diseño'), icon: 'palette', run: settings('launcher') },
        },
        {
          q: t('¿Cómo traigo mis perfiles de otro launcher?'),
          a: t('Sí, con sus mundos y mods, desde CurseForge, Modrinth, Prism Launcher y otros.'),
          go: { label: t('Importar desde otro launcher'), icon: 'import', run: () => app.openDialog(ImportLaunchersDialog, {}) },
        },
        {
          q: t('¿Cómo agrego mi cuenta de Microsoft?'),
          a: t('Abre el menú de la cuenta, elige «Agregar cuenta» e inicia sesión en la página de Microsoft.'),
          go: { label: t('Ir a Cuentas'), icon: 'users', run: settings('accounts') },
        },
        {
          q: t('¿Cómo se actualiza Havi Hub?'),
          a: t('El motor se actualiza solo. Para actualizar el launcher, instala la versión nueva encima: no pierdes nada.'),
        },
      ],
    },
    {
      id: 'profiles',
      icon: 'puzzle',
      label: t('Perfiles y mods'),
      items: [
        {
          q: t('¿Por qué no puedo instalar un mod en mi perfil?'),
          a: t('El mod tiene que ser para la misma versión de Minecraft y el mismo cargador que tu perfil. Un perfil vanilla no admite mods ni shaders.'),
        },
        {
          q: t('Un mod de CurseForge no se descarga'),
          a: t('Algunos autores solo permiten bajar sus mods desde CurseForge. Se abre su página y la instalación termina sola.'),
        },
        {
          q: t('¿Por qué CurseForge pide una API key?'),
          a: t('CurseForge pide una API key. Es gratis: créala en console.curseforge.com y pégala en Ajustes → Addons. Sin ella puedes usar Modrinth.'),
          go: { label: t('Ir a Addons'), icon: 'puzzle', run: settings('addons') },
        },
        {
          q: t('¿Cómo cambio el ícono de un perfil?'),
          a: t('Clic derecho en el perfil → «Cambiar ícono». Elige un bloque, objeto o criatura de Minecraft, o una imagen tuya.'),
        },
        {
          q: t('¿Cómo configuro variables de entorno?'),
          a: t('Un perfil: Opciones del perfil → Avanzado. Todos: Ajustes → Minecraft → Variables de entorno.'),
          go: { label: t('Ir a Ajustes de Minecraft'), icon: 'cube', run: settings('minecraft') },
        },
      ],
    },
    {
      id: 'play',
      icon: 'gamepad',
      label: t('Juego, skins y servidores'),
      items: [
        {
          q: t('No puedo aplicar mi skin'),
          a: t('El permiso de Microsoft dura 24 horas. Juega una partida o renueva la sesión de tu cuenta y prueba otra vez.'),
        },
        {
          q: t('¿Dónde veo mis capturas?'),
          a: t('En Capturas están las de todos tus perfiles.'),
          go: { label: t('Ver mis capturas'), icon: 'image', run: () => app.navigate({ page: 'screenshots' }) },
        },
        {
          q: t('¿Cómo entro a un servidor conocido?'),
          a: t('En Servidores → Descubrir. Con «Agregar» lo guardas en el perfil que quieras.'),
          go: { label: t('Ir a Servidores'), icon: 'server', run: () => app.navigate({ page: 'servers' }) },
        },
        {
          q: t('¿De dónde salen las texturas y los sonidos de Minecraft?'),
          a: t('Del Minecraft instalado en tu PC. Si no tienes ninguno, se descargan una vez desde Mojang.'),
        },
      ],
    },
    {
      id: 'launcher',
      icon: 'settings',
      label: t('El launcher'),
      items: [
        {
          q: t('¿Qué pasa al cerrar con la X o al jugar?'),
          a: t('Puede esconderse junto al reloj y libera su memoria para el juego. Se elige en Ajustes → Launcher.'),
          go: { label: t('Ir a Ajustes del launcher'), icon: 'settings', run: settings('launcher') },
        },
        {
          q: t('¿Qué son los temas festivos?'),
          a: t('Se decora en Halloween, Navidad y Año Nuevo. Se apaga en Ajustes → Temas.'),
          go: { label: t('Ir a Temas'), icon: 'palette', run: settings('themes') },
        },
        {
          q: t('¿Cómo quito los sustos de Halloween?'),
          a: t('En Halloween puede salir un susto con sonido fuerte. Se apaga en Ajustes → Temas → Sustos ocultos.'),
        },
      ],
    },
    {
      id: 'community',
      icon: 'users',
      label: t('Contacto y comunidad'),
      items: [
        {
          q: t('¿Cómo reporto un error?'),
          a: t('Con el botón rojo de la barra lateral. Lo envías por GitHub o lo pegas en {channel}, en mi Discord. Los reviso todos.', { channel: DISCORD_CHANNEL }),
          go: { label: t('Reportar un error'), icon: 'bug', run: () => app.openDialog(ReportBugDialog), danger: true },
        },
        {
          q: t('¿Dónde encuentro tus redes?'),
          a: t('En Inicio, o en la columna derecha con el diseño de Modrinth. Haz clic en una red para ver lo último.'),
        },
        {
          q: t('¿Cómo puedo apoyar el proyecto?'),
          a: t('Havi Hub es gratis y sin anuncios. Si te gusta, puedes invitarme un café en {site}.', { site: SUPPORT.handle }),
          go: { label: t('Apoyar en {name}', { name: SUPPORT.name }), icon: 'heart', run: () => call('app.openExternal', SUPPORT.url) },
        },
      ],
    },
  ];
}

const norm = (s) =>
  String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function Answer({ item, open, onToggle }) {
  return (
    <div className={`help-q ${open ? 'open' : ''}`}>
      <button className="help-q-head" aria-expanded={open} onClick={onToggle}>
        <span className="help-q-text">{item.q}</span>
        <Icon name="chevronDown" size={20} className="help-q-chevron" />
      </button>
      <div className="help-q-body" role="region" aria-label={item.q}>
        <div className="help-q-inner">
          <p>{item.a}</p>
          {item.go ? (
            <button className={`help-go ${item.go.danger ? 'danger' : ''}`} onClick={item.go.run} tabIndex={open ? 0 : -1}>
              <Icon name={item.go.icon} size={17} />
              {item.go.label}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function Help() {
  const app = useApp();
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('all');
  const [opened, setOpened] = useState(() => new Set());
  const all = topics(app);

  const shown = useMemo(() => {
    const q = norm(query.trim());
    return all
      .filter((g) => q || topic === 'all' || g.id === topic)
      .map((g) => ({ ...g, items: q ? g.items.filter((i) => norm(`${i.q} ${i.a}`).includes(q)) : g.items }))
      .filter((g) => g.items.length);
    // `all` is rebuilt on every render; its texts only change with the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, topic, app.langVersion]);

  const searching = Boolean(query.trim());
  const toggle = (key) =>
    setOpened((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const report = () => app.openDialog(ReportBugDialog);

  return (
    <div className="page help">
      <header className="help-hero">
        <div className="help-hero-text">
          <h1>{t('Ayuda')}</h1>
          <p className="help-intro">{t('Lo que más me preguntan. Si no está aquí o algo falla, avísame.')}</p>
          <div className="help-sign">
            <Logo size={18} />
            <span>Havikun</span>
          </div>
        </div>
        <div className="help-reach">
          <button className="help-reach-card report" onClick={report}>
            <span className="help-reach-icon">
              <Icon name="bug" size={24} />
            </span>
            <span className="help-reach-text">
              <strong>{t('Reportar un error')}</strong>
              <span>{t('Por GitHub o por Discord, con tu log incluido')}</span>
            </span>
          </button>
          <button className="help-reach-card discord" onClick={() => call('app.openExternal', DISCORD_INVITE)}>
            <span className="help-reach-icon">
              <Icon name="users" size={24} />
            </span>
            <span className="help-reach-text">
              <strong>{t('Unirse al Discord')}</strong>
              <span>{t('Preguntas, novedades y {channel}', { channel: DISCORD_CHANNEL })}</span>
            </span>
            <Icon name="external" size={16} className="help-reach-out" />
          </button>
          <button className="help-reach-card tour" onClick={() => app.updateConfig({ tourPending: true }).catch(app.showError)}>
            <span className="help-reach-icon">
              <Icon name="compass" size={24} />
            </span>
            <span className="help-reach-text">
              <strong>{t('Ver el tutorial')}</strong>
              <span>{t('Un recorrido rápido por cada parte de Havi Hub')}</span>
            </span>
          </button>
        </div>
      </header>

      <div className="help-tools">
        <SearchInput value={query} onChange={setQuery} placeholder={t('Buscar en la ayuda')} className="help-search" />
        {!searching ? <Pills value={topic} onChange={setTopic} className="help-topics" options={[{ value: 'all', label: t('Todo') }, ...all.map((g) => ({ value: g.id, label: g.label, icon: g.icon }))]} /> : null}
      </div>

      {shown.length ? (
        <div className="help-groups">
          {shown.map((g) => (
            <section key={g.id} className="help-group" aria-labelledby={`help-${g.id}`}>
              <h2 id={`help-${g.id}`}>
                <Icon name={g.icon} size={20} />
                {g.label}
              </h2>
              <div className="help-qs">
                {g.items.map((item) => {
                  const key = `${g.id}:${item.q}`;
                  return <Answer key={key} item={item} open={searching || opened.has(key)} onToggle={() => toggle(key)} />;
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="help-empty">
          <Icon name="search" size={30} />
          <p>{t('No encontré nada sobre «{q}». Prueba con otras palabras o envíame un reporte.', { q: query.trim() })}</p>
          <Button icon="bug" className="report-bug-btn" onClick={report}>
            {t('Reportar un error')}
          </Button>
        </div>
      )}
    </div>
  );
}
