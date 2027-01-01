// "Compartir perfil" → "Archivo": the launcher it is for, and what of
// the profile goes in the file (every launcher gets the same choices).
import { useState } from 'react';
import { Checkbox } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import BrandLogo, { BRAND_NAMES } from '../components/BrandLogo.jsx';
import { t } from '../lib/i18n.js';

// each launcher, the file it opens, and how to open it there
export const SHARE_LAUNCHERS = [
  { id: 'havihub', ext: '.zip', how: () => t('En Havi Hub: Importar → Desde un archivo, y elige el .zip. Lleva también las opciones del perfil.'), fields: ['name'], personal: true },
  { id: 'curseforge', ext: '.zip', how: () => t('En CurseForge: Importar, junto a Crear perfil, y elige el .zip.'), fields: ['name', 'version', 'author'] },
  { id: 'modrinth', ext: '.mrpack', how: () => t('En la app de Modrinth: Crear instancia → Desde archivo, y elige el .mrpack.'), fields: ['name', 'version', 'summary'], noDisabled: true },
  { id: 'prism', ext: '.zip', how: () => t('En Prism Launcher: Agregar instancia → Importar, y elige el .zip.'), fields: ['name'], personal: true },
  { id: 'atlauncher', ext: '.mrpack', how: () => t('En ATLauncher: Instancias → Importar, y elige el .mrpack.'), fields: ['name', 'version', 'summary'], noDisabled: true },
  { id: 'ftb', ext: '.zip', how: () => t('En la app de FTB: Importar, y elige el .zip.'), fields: ['name', 'version', 'author'] },
  {
    id: 'technic',
    ext: '.zip',
    how: () => t('Sube el .zip a la nube (Drive, Dropbox…) y publícalo en technicpack.net con Crear modpack. Tus amigos lo buscan por su nombre.'),
    fields: [],
    noDisabled: true,
  },
  { id: 'minecraft', ext: '.zip', how: () => t('En el launcher de Minecraft: descomprime el .zip y abre instalar-windows.bat (en Linux o macOS: sh instalar.sh). El perfil aparece en Instalaciones.'), fields: ['name'], noDisabled: true },
];

// the texts of the .zip for the Minecraft Launcher (its scripts and its
// instructions), in the person's language; {name}, {installer} and {folder}
// are filled in when it is made
export function plainTexts(loaderId) {
  const forge = loaderId === 'forge' || loaderId === 'neoforge';
  const steps = [
    t('Abre el launcher de Minecraft al menos una vez y ciérralo.'),
    ...(forge ? [t('Abre {installer}, elige «Install client» y presiona OK. Si no se abre, instala Java desde adoptium.net y vuelve a intentarlo.')] : []),
    t('Descomprime este .zip. En Windows abre instalar-windows.bat. En Linux o macOS abre una terminal en esta carpeta y escribe: sh instalar.sh'),
    t('Abre el launcher de Minecraft: el perfil aparece en Instalaciones como «{name}».'),
  ];
  return {
    needLauncher: t('Abre el launcher de Minecraft una vez, ciérralo y vuelve a ejecutar este archivo.'),
    needInstaller: t('Primero abre {installer} y elige «Install client». Después vuelve a ejecutar este archivo.'),
    notFound: t('No se pudo agregar el perfil al launcher. No se cambió nada.'),
    done: t('Listo: abre el launcher de Minecraft y elige «{name}» en Instalaciones.'),
    already: t('El perfil ya estaba en el launcher: sus archivos quedaron al día.'),
    readmeName: t('LEEME.txt'),
    readme: [
      t('{name}: un perfil para el launcher de Minecraft'),
      '',
      ...steps.map((s, i) => `${i + 1}. ${s}`),
      '',
      t('Los mods, la configuración y los mundos del perfil van a la carpeta .minecraft/{folder}. El resto de tu carpeta .minecraft no cambia, y queda una copia de launcher_profiles.json como launcher_profiles.json.bak.'),
    ].join('\n'),
  };
}

export function LauncherPicker({ value, onChange }) {
  return (
    <div className="share-launchers" role="radiogroup" aria-label={t('Launcher')}>
      {SHARE_LAUNCHERS.map((l) => (
        <button key={l.id} type="button" role="radio" aria-checked={value === l.id} className={`share-launcher ${value === l.id ? 'active' : ''}`} onClick={() => onChange(l.id)}>
          <BrandLogo brand={l.id} size={30} title="" />
          <span className="share-launcher-name">{BRAND_NAMES[l.id]}</span>
          <small>{l.ext}</small>
        </button>
      ))}
    </div>
  );
}

// the choice as it starts: everything but the worlds
export const startChoice = () => ({ mods: true, resourcepacks: true, shaderpacks: true, options: true, servers: true, other: true, without: { mods: [], resourcepacks: [], shaderpacks: [] }, worlds: [] });

// one part of the profile: on or off, how much of it, and its list
function Part({ icon, label, hint, on, onToggle, count, total, list, open, onOpen, children }) {
  const some = on && total > 0 && count < total;
  return (
    <div className={`share-part ${on ? 'on' : ''} ${open ? 'open' : ''}`}>
      <div className="share-part-row" onClick={() => onToggle(some ? true : !on)}>
        <Checkbox name={label} checked={on && count !== 0 && !some} indeterminate={some} onChange={onToggle} />
        <Icon name={icon} size={18} className="share-part-icon" />
        <span className="share-part-text">
          <strong>{label}</strong>
          {hint ? <small className="muted">{hint}</small> : null}
        </span>
        {total ? <span className="share-part-count">{on ? (count === total ? t('Todos ({n})', { n: total }) : t('{n} de {total}', { n: count, total })) : t('Ninguno')}</span> : null}
        {list ? (
          <button
            type="button"
            className="link-btn share-part-pick"
            aria-expanded={open}
            onClick={(e) => {
              e.stopPropagation();
              onOpen(!open);
            }}
          >
            {t('Elegir')}
            <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
          </button>
        ) : null}
      </div>
      {open && list ? <div className="share-part-list">{children}</div> : null}
    </div>
  );
}

// The checklist of one part's files or worlds
function Items({ items, isOn, onSet, onAll, offNote }) {
  return (
    <>
      <div className="share-part-all">
        <button type="button" className="link-btn" onClick={() => onAll(true)}>
          {t('Todos')}
        </button>
        <button type="button" className="link-btn" onClick={() => onAll(false)}>
          {t('Ninguno')}
        </button>
      </div>
      {items.map((it) => {
        const blocked = Boolean(offNote && it.enabled === false);
        const on = !blocked && isOn(it);
        return (
          <div key={it.key} className={`share-item ${on ? 'on' : ''} ${blocked ? 'blocked' : ''}`} data-tip={blocked ? offNote : undefined} onClick={() => !blocked && onSet(it, !on)}>
            <Checkbox name={it.name} checked={on} disabled={blocked} onChange={(v) => onSet(it, v)} />
            <span className="share-item-name" title={it.title}>
              {it.name}
            </span>
            {it.enabled === false ? <small className="muted">{t('desactivado')}</small> : null}
          </div>
        );
      })}
    </>
  );
}

// contents: from instances.shareContents; choice / onChange: what goes
export function ShareChoice({ contents, choice, onChange, launcher, personal, sharePersonal, onSharePersonal }) {
  // personal: the names of this PC's own settings the profile has (Prism .zip)
  const [open, setOpen] = useState('');
  const spec = SHARE_LAUNCHERS.find((l) => l.id === launcher) || SHARE_LAUNCHERS[0];
  const offNote = spec.noDisabled ? t('Los mods desactivados no van en este formato') : '';
  const set = (patch) => onChange({ ...choice, ...patch });
  const fileKind = (kind, icon, label, hint) => {
    const all = contents[kind] || [];
    if (!all.length) return null;
    const usable = all.filter((it) => !(offNote && it.enabled === false));
    const out = new Set(choice.without[kind]);
    const count = choice[kind] ? usable.filter((it) => !out.has(it.fileName)).length : 0;
    const setOut = (next) => onChange({ ...choice, [kind]: usable.some((it) => !next.has(it.fileName)) || usable.length === 0, without: { ...choice.without, [kind]: [...next] } });
    return (
      <Part
        icon={icon}
        label={label}
        hint={hint}
        on={choice[kind]}
        onToggle={(v) => onChange({ ...choice, [kind]: v, without: { ...choice.without, [kind]: v ? [] : choice.without[kind] } })}
        count={count}
        total={usable.length}
        list
        open={open === kind}
        onOpen={(v) => setOpen(v ? kind : '')}
      >
        <Items
          items={all.map((it) => ({ key: it.fileName, name: it.name, title: it.fileName, enabled: it.enabled, fileName: it.fileName }))}
          isOn={(it) => choice[kind] && !out.has(it.fileName)}
          offNote={offNote}
          onSet={(it, v) => {
            const next = new Set(choice[kind] ? out : usable.map((u) => u.fileName));
            if (v) next.delete(it.fileName);
            else next.add(it.fileName);
            setOut(next);
          }}
          onAll={(v) => onChange({ ...choice, [kind]: v, without: { ...choice.without, [kind]: [] } })}
        />
      </Part>
    );
  };
  const worlds = contents.worlds || [];
  const chosenWorlds = new Set(choice.worlds);
  const setWorlds = (list) => set({ worlds: list });
  return (
    <div className="share-parts">
      {fileKind('mods', 'puzzle', t('Mods'))}
      {fileKind('resourcepacks', 'palette', t('Resource packs'))}
      {fileKind('shaderpacks', 'sun', t('Shaders'))}
      {contents.options ? <Part icon="sliders" label={t('Ajustes del juego')} hint={t('Controles, gráficos, sonido e idioma')} on={choice.options} onToggle={(v) => set({ options: v })} /> : null}
      {contents.other ? <Part icon="settings" label={t('Configuración de los mods')} hint={t('La carpeta config y los demás archivos del perfil')} on={choice.other} onToggle={(v) => set({ other: v })} /> : null}
      {contents.servers ? <Part icon="server" label={t('Servidores guardados')} on={choice.servers} onToggle={(v) => set({ servers: v })} /> : null}
      {worlds.length ? (
        <Part
          icon="globe"
          label={t('Mundos')}
          hint={t('Pueden pesar bastante')}
          on={chosenWorlds.size > 0}
          onToggle={(v) => setWorlds(v ? worlds.map((w) => w.folder) : [])}
          count={chosenWorlds.size}
          total={worlds.length}
          list
          open={open === 'worlds'}
          onOpen={(v) => setOpen(v ? 'worlds' : '')}
        >
          <Items
            items={worlds.map((w) => ({ key: w.folder, name: w.name, title: w.folder, folder: w.folder }))}
            isOn={(it) => chosenWorlds.has(it.folder)}
            onSet={(it, v) => setWorlds(v ? [...chosenWorlds, it.folder] : [...chosenWorlds].filter((f) => f !== it.folder))}
            onAll={(v) => setWorlds(v ? worlds.map((w) => w.folder) : [])}
          />
        </Part>
      ) : null}
      {spec.personal && personal.length ? (
        <Part icon="terminal" label={t('Mis comandos y variables de entorno')} hint={t('Pueden llevar datos tuyos, como contraseñas o carpetas: {list}', { list: personal.join(', ') })} on={sharePersonal} onToggle={onSharePersonal} />
      ) : null}
    </div>
  );
}

// the choice as the main process takes it
export function choiceForExport(choice, contents, launcher) {
  const spec = SHARE_LAUNCHERS.find((l) => l.id === launcher) || SHARE_LAUNCHERS[0];
  const out = { ...choice, without: { ...choice.without } };
  // a part whose every file is left out is a part left out
  for (const kind of ['mods', 'resourcepacks', 'shaderpacks']) {
    const usable = (contents[kind] || []).filter((it) => !(spec.noDisabled && it.enabled === false));
    if (usable.length && usable.every((it) => choice.without[kind].includes(it.fileName))) out[kind] = false;
  }
  return out;
}
