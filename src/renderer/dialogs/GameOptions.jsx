// Opciones del perfil → Opciones del juego: the profile's options.txt by
// category, like Minecraft's own Options screen, its key bindings with the
// clashes marked (mods' keys too), and every line of it for the rest.
// Nothing is written until the dialog is saved.
import { useMemo, useState } from 'react';
import { Toggle, Slider, Select, Input, Field, Pills, Button } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import KeyCapture from '../components/KeyCapture.jsx';
import { t, getLanguage } from '../lib/i18n.js';
import { BINDS, CATEGORIES } from '../lib/mckeys.js';
import { UNBOUND, keyLabel } from '../lib/keys.js';
import { compareVersions } from '../lib/format.js';
import { defaultControls, withDefaultControls } from '../lib/defaultControls.js';
import { useApp } from '../lib/store.jsx';
import { MINECRAFT } from '../../shared/gamedefaults.js';
import { GROUPS, OPTIONS, editorOf, readValue, writeValue } from '../lib/gameoptions.js';

const BIND_BY_ID = new Map(BINDS.map((b) => [b.id, b]));
const MODIFIERS = { SHIFT: 'Shift', CONTROL: 'Ctrl', ALT: 'Alt' };
const SHOW_ALL = 300;

// "key.jei.showRecipe" -> "Jei · Show recipe": a mod's key has no name here
function modKeyLabel(id) {
  const parts = id.replace(/^key\./, '').split('.');
  const nice = (s) =>
    s
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim()
      .replace(/^./, (c) => c.toUpperCase());
  return parts.length > 1 ? `${nice(parts[0])} · ${nice(parts.slice(1).join(' '))}` : nice(parts[0]);
}

// the choices in the same style as the file's value ("true" or "\"true\"")
function choicesFor(ed, value) {
  const quoted = typeof value === 'string' && value.startsWith('"');
  const list = ed.options.filter(([v]) => v.startsWith('"') === quoted);
  return (list.length ? list : ed.options).map(([v, label]) => ({ value: v, label: label() }));
}

function OptionRow({ o, value, changed, onSet, onUndo }) {
  const ed = editorOf(o, value);
  if (!ed) return null;
  const v = readValue(ed, value);
  let control;
  if (ed.kind === 'bool') control = <Toggle checked={v} onChange={(x) => onSet(o.key, writeValue(ed, x))} />;
  else if (ed.kind === 'choice') control = <Select value={value} options={choicesFor(ed, value)} onChange={(x) => onSet(o.key, x)} />;
  else control = <Slider value={v} min={ed.min} max={ed.max} step={ed.step} format={ed.fmt || String} onChange={(x) => onSet(o.key, writeValue(ed, x))} />;
  return (
    <Field label={o.label()} className={`gopt-row ${changed ? 'changed' : ''}`}>
      {control}
      <button className="icon-btn gopt-undo" data-tip={t('Deshacer el cambio')} aria-label={t('Deshacer el cambio')} disabled={!changed} onClick={() => onUndo(o.key)}>
        <Icon name="undo" size={20} />
      </button>
    </Field>
  );
}

function KeyRows({ binds, conflicts, lang, onSet, onUndo, changedKey }) {
  return binds.map((b) => {
    const [key, ...mod] = b.value.split(':');
    const modifier = mod.join(':');
    const effective = key || UNBOUND;
    const others = (conflicts.get(`${effective}|${modifier}`) || []).filter((o) => o !== b.label);
    return (
      <Field
        key={b.id}
        className={`key-field gopt-key ${changedKey(b.id) ? 'changed' : ''}`}
        label={
          <>
            {b.label}
            {b.bind && b.bind.since ? <span className="key-since">{b.bind.since}+</span> : null}
          </>
        }
      >
        {MODIFIERS[modifier] ? <span className="gopt-mod">{MODIFIERS[modifier]} +</span> : null}
        <KeyCapture value={b.bind && effective === b.bind.def ? '' : effective} def={b.bind ? b.bind.def : effective} conflict={others.join(', ')} onChange={(v) => onSet(`key_${b.id}`, modifier ? `${v}:${modifier}` : v)} />
        <button
          className="icon-btn"
          data-tip={b.bind ? t('Volver a la tecla predeterminada') : t('Deshacer el cambio')}
          aria-label={t('Restablecer')}
          disabled={b.bind ? effective === b.bind.def && !changedKey(b.id) : !changedKey(b.id)}
          onClick={() => (b.bind && effective !== b.bind.def ? onSet(`key_${b.id}`, modifier ? `${b.bind.def}:${modifier}` : b.bind.def) : onUndo(`key_${b.id}`))}
        >
          <Icon name="history" size={22} />
        </button>
      </Field>
    );
  });
}

export default function GameOptions({ instance, data, patch, setPatch, running }) {
  const app = useApp();
  const [group, setGroup] = useState('video');
  const [query, setQuery] = useState('');
  const lang = getLanguage() === 'en' ? 'en' : 'es';
  const file = useMemo(() => new Map(data.options), [data]);
  const value = (k) => (k in patch ? patch[k] : file.get(k));
  const onSet = (k, v) => setPatch((p) => ({ ...p, [k]: v }));
  const onUndo = (k) =>
    setPatch((p) => {
      const n = { ...p };
      delete n[k];
      return n;
    });

  // the controls of Ajustes → Minecraft, whatever this profile has
  const useDefaults = () => {
    const changes = defaultControls(data, (app.config && app.config.inGameDefaults) || MINECRAFT, instance.mcVersion);
    const n = Object.keys(changes).length;
    setPatch((p) => withDefaultControls(p, changes));
    if (!n) app.toast(t('Este perfil ya tiene tus controles'), { type: 'info' });
    else app.toast(n === 1 ? t('1 control cambiado. Guarda para aplicarlo.') : t('{n} controles cambiados. Guarda para aplicarlos.', { n }), { type: 'info' });
  };

  // a profile never started: only what reads the same in every version, with the game's defaults
  const shown = (o) => file.has(o.key) || (!data.exists && o.core);
  const current = (o) => (o.key in patch ? patch[o.key] : file.has(o.key) ? file.get(o.key) : o.def);

  // the key bindings: those in the file (mods' too), or the game's own for its version
  const binds = useMemo(() => {
    const list = [];
    if (data.exists) {
      for (const [k] of data.options) {
        if (!k.startsWith('key_')) continue;
        const id = k.slice(4);
        const bind = BIND_BY_ID.get(id);
        list.push({ id, bind, label: bind ? bind[lang] : modKeyLabel(id), cat: bind ? bind.cat : 'mods', value: value(k) || '' });
      }
    } else {
      for (const bind of BINDS) {
        if (bind.cat === 'debug' || !bind.def || (bind.since && instance.mcVersion && compareVersions(instance.mcVersion, bind.since) < 0)) continue;
        list.push({ id: bind.id, bind, label: bind[lang], cat: bind.cat, value: value(`key_${bind.id}`) || bind.def });
      }
    }
    return list;
  }, [data, patch, lang]); // eslint-disable-line react-hooks/exhaustive-deps -- value() reads data and patch

  const conflicts = useMemo(() => {
    const m = new Map();
    for (const b of binds) {
      if (b.cat === 'debug') continue;
      const [key, ...mod] = b.value.split(':');
      if (!key || key === UNBOUND) continue;
      const id = `${key}|${mod.join(':')}`;
      if (!m.has(id)) m.set(id, []);
      m.get(id).push(b.label);
    }
    return m;
  }, [binds]);
  const clashes = [...conflicts.values()].filter((l) => l.length > 1).length;

  const q = query.trim().toLowerCase();
  const keyMatches = (b) => !q || b.label.toLowerCase().includes(q) || b.id.toLowerCase().includes(q) || keyLabel(b.value.split(':')[0]).toLowerCase().includes(q);
  const changedKey = (id) => `key_${id}` in patch;

  const counts = useMemo(() => {
    const c = {};
    for (const g of GROUPS) c[g.id] = OPTIONS.filter((o) => o.group === g.id && shown(o) && editorOf(o, current(o))).length;
    c.controls += binds.length;
    c.all = data.options.filter(([k]) => k !== 'version').length;
    return c;
  }, [data, patch, binds]); // eslint-disable-line react-hooks/exhaustive-deps -- current() and shown() read data and patch

  const allRows = useMemo(() => data.options.filter(([k]) => k !== 'version' && (!q || k.toLowerCase().includes(q) || String(value(k)).toLowerCase().includes(q))), [data, patch, q]); // eslint-disable-line react-hooks/exhaustive-deps -- value() reads data and patch

  return (
    <div className={`gopt ${running ? 'locked' : ''}`}>
      {running ? (
        <p className="gopt-note warn">
          <Icon name="alert" size={18} />
          {t('Cierra el juego para cambiar sus opciones.')}
        </p>
      ) : !data.exists ? (
        <p className="gopt-note">
          <Icon name="info" size={18} />
          {t('El resto de las opciones aparece después de jugar una vez.')}
        </p>
      ) : null}
      <Pills
        className="gopt-tabs"
        value={group}
        onChange={(g) => {
          setGroup(g);
          setQuery('');
        }}
        options={GROUPS.filter((g) => counts[g.id] > 0 || g.id === group).map((g) => ({ value: g.id, icon: g.icon, label: g.label() }))}
      />
      <fieldset className="gopt-body" disabled={running}>
        {group === 'controls' || group === 'all' ? (
          <div className="gopt-search">
            <Input icon="search" value={query} placeholder={group === 'all' ? t('Buscar una opción…') : t('Buscar una tecla o una acción…')} onChange={(e) => setQuery(e.target.value)} />
            {group === 'controls' ? (
              <Button variant="secondary" icon="keyboard" disabled={running} data-tip={t('Los de Ajustes → Minecraft. Las teclas de los mods no cambian.')} onClick={useDefaults}>
                {t('Usar mis controles')}
              </Button>
            ) : null}
          </div>
        ) : null}

        {group !== 'all'
          ? OPTIONS.filter((o) => o.group === group && shown(o) && (!q || o.label().toLowerCase().includes(q))).map((o) => <OptionRow key={o.key} o={o} value={current(o)} changed={o.key in patch} onSet={onSet} onUndo={onUndo} />)
          : null}

        {group === 'controls' && binds.length ? (
          <>
            <h4 className="gopt-sub">
              {t('Teclas')}
              {clashes ? (
                <span className="gopt-clashes">
                  <Icon name="alert" size={16} />
                  {clashes === 1 ? t('1 tecla repetida') : t('{n} teclas repetidas', { n: clashes })}
                </span>
              ) : null}
            </h4>
            {[...CATEGORIES, { id: 'mods', es: 'Mods', en: 'Mods' }].map((cat) => {
              const list = binds.filter((b) => b.cat === cat.id && keyMatches(b));
              if (!list.length) return null;
              return (
                <div key={cat.id} className="keys-cat">
                  <h5 className="keys-cat-title">{cat[lang]}</h5>
                  <KeyRows binds={list} conflicts={conflicts} lang={lang} onSet={onSet} onUndo={onUndo} changedKey={changedKey} />
                </div>
              );
            })}
          </>
        ) : null}

        {group === 'all' ? (
          <div className="gopt-all">
            {allRows.slice(0, SHOW_ALL).map(([k]) => (
              <div key={k} className={`gopt-line ${k in patch ? 'changed' : ''}`}>
                <span className="gopt-line-key mono selectable" title={k}>
                  {k}
                </span>
                <Input className="mono" maxLength={8192} value={value(k) ?? ''} onChange={(e) => onSet(k, e.target.value)} />
                <button className="icon-btn" data-tip={t('Deshacer el cambio')} aria-label={t('Deshacer el cambio')} disabled={!(k in patch)} onClick={() => onUndo(k)}>
                  <Icon name="undo" size={20} />
                </button>
              </div>
            ))}
            {allRows.length > SHOW_ALL ? <p className="muted small">{t('Se muestran {n} de {total}: busca para ver las demás.', { n: SHOW_ALL, total: allRows.length })}</p> : null}
            {!allRows.length ? <p className="muted small">{q ? t('Ninguna opción coincide con la búsqueda.') : t('El juego todavía no guardó opciones en este perfil.')}</p> : null}
          </div>
        ) : null}
      </fieldset>
    </div>
  );
}
