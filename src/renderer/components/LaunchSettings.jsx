// A profile's Java, memory, JVM arguments and environment variables
// (instance.cfg): the same fields in Opciones del perfil and in the
// Performance tab, where they are changed between measurements.
import { useEffect, useMemo, useState } from 'react';
import { Button, Input, TextArea, Toggle, Select, Spinner, Field } from './ui.jsx';
import { call, platform } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { LIMITS } from '../../shared/limits.js';
import EnvVarsEditor from './EnvVarsEditor.jsx';
import MemoryFields from './MemoryFields.jsx';
import JavaArgsWarning from './JavaArgsWarning.jsx';

const truthy = (v) => v === true || v === 'true';

// The settings of one profile and the global ones, with the changes not saved
// yet: s.val (the profile's, changed or not), s.gval (global), s.set, s.bool
export function settingsHelpers(orig, global, patch, setPatch) {
  const val = (k, def = '') => (k in patch ? patch[k] : orig && k in orig ? orig[k] : def);
  const gval = (k, def = '') => (k in global ? global[k] : def);
  const set = (k, v) => setPatch((p) => ({ ...p, [k]: v }));
  const bool = (k, def = false) => (val(k, def) === '' ? def : truthy(val(k, def)));
  return { val, gval, set, bool, setPatch };
}

export function OverrideBlock({ title, enabled, onToggle, children, hint }) {
  return (
    <div className={`override ${enabled ? 'on' : ''}`}>
      <div className="override-head">
        <div>
          <h4>{title}</h4>
          {hint ? <p className="muted small">{hint}</p> : null}
        </div>
        <label className="override-toggle">
          <span>{enabled ? t('Personalizado') : t('Usar ajustes globales')}</span>
          <Toggle checked={enabled} onChange={onToggle} />
        </label>
      </div>
      <div className="override-body">{children}</div>
    </div>
  );
}

// Memory, which Java and its arguments
export function JavaFields({ s }) {
  const app = useApp();
  const [javas, setJavas] = useState(null);
  const { val, gval, set, bool, setPatch } = s;
  const maxMem = Math.max(1024, Math.floor((app.appState ? app.appState.totalMemoryMb : 8192) / 512) * 512);
  const javaOptions = useMemo(() => [{ value: '', label: t('Elegir automáticamente') }, ...(javas || []).map((j) => ({ value: j.path, label: `Java ${j.major || '?'} — ${j.vendor || j.home}`, hint: j.path }))], [javas]);
  return (
    <>
      <OverrideBlock title={t('Memoria')} enabled={bool('OverrideMemory')} onToggle={(v) => set('OverrideMemory', v)} hint={t('Global: {min} MB – {max} MB', { min: gval('MinMemAlloc', '512'), max: gval('MaxMemAlloc', '4096') })}>
        <MemoryFields
          max={Number(val('MaxMemAlloc', gval('MaxMemAlloc', '4096')))}
          min={Number(val('MinMemAlloc', gval('MinMemAlloc', '512')))}
          limit={maxMem}
          disabled={!bool('OverrideMemory')}
          onCommit={(m) => setPatch((p) => ({ ...p, MaxMemAlloc: m.max, MinMemAlloc: m.min }))}
        />
      </OverrideBlock>
      <OverrideBlock title={t('Instalación de Java')} enabled={bool('OverrideJavaLocation')} onToggle={(v) => set('OverrideJavaLocation', v)}>
        <Field label={t('Elegir Java automáticamente')} hint={t('Havi Hub elige (y descarga si hace falta) la versión de Java correcta para cada versión de Minecraft')}>
          <Toggle checked={bool('AutomaticJava')} onChange={(v) => set('AutomaticJava', v)} disabled={!bool('OverrideJavaLocation')} />
        </Field>
        <div className="row">
          <Input className="grow mono" maxLength={LIMITS.path} value={val('JavaPath', '')} placeholder={t('Ruta a java / javaw.exe')} onChange={(e) => set('JavaPath', e.target.value)} disabled={!bool('OverrideJavaLocation') || bool('AutomaticJava')} />
          <Button icon="search" disabled={!bool('OverrideJavaLocation')} onClick={async () => setJavas(await call('prism.findJava'))}>
            {t('Detectar')}
          </Button>
          <Button
            icon="folderOpen"
            disabled={!bool('OverrideJavaLocation')}
            onClick={async () => {
              const f = await call('app.pickFiles', { filters: platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : undefined });
              if (f[0]) set('JavaPath', f[0]);
            }}
          />
        </div>
        {javas ? <Select value={val('JavaPath', '')} options={javaOptions} onChange={(v) => set('JavaPath', v)} /> : null}
        <Field label={t('Ignorar comprobación de compatibilidad de Java')}>
          <Toggle checked={bool('IgnoreJavaCompatibility')} onChange={(v) => set('IgnoreJavaCompatibility', v)} disabled={!bool('OverrideJavaLocation')} />
        </Field>
      </OverrideBlock>
      <OverrideBlock title={t('Argumentos de la JVM')} enabled={bool('OverrideJavaArgs')} onToggle={(v) => set('OverrideJavaArgs', v)}>
        <TextArea className="mono" maxLength={LIMITS.javaArgs} value={val('JvmArgs', gval('JvmArgs', ''))} onChange={(e) => set('JvmArgs', e.target.value)} disabled={!bool('OverrideJavaArgs')} placeholder="-XX:+UseG1GC" />
        <JavaArgsWarning args={bool('OverrideJavaArgs') ? val('JvmArgs', '') : gval('JvmArgs', '')} />
      </OverrideBlock>
    </>
  );
}

export function EnvFields({ s }) {
  const { val, gval, set, bool } = s;
  return (
    <OverrideBlock title={t('Variables de entorno')} enabled={bool('OverrideEnv')} onToggle={(v) => set('OverrideEnv', v)} hint={t('Se pasan al juego al iniciar este perfil. Con "Personalizado", el perfil usa las de aquí en lugar de las globales.')}>
      <EnvVarsEditor value={val('Env', gval('Env', '{}'))} onChange={(text) => set('Env', text)} disabled={!bool('OverrideEnv')} />
    </OverrideBlock>
  );
}

// The Performance tab's card: the same fields, saved here, for the next measurement
export function LaunchSettingsCard({ instance, disabled }) {
  const app = useApp();
  const [orig, setOrig] = useState(null);
  const [global, setGlobal] = useState({});
  const [patch, setPatch] = useState({});
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = () => {
    call('instances.getSettings', instance.id).then(setOrig).catch(app.showError);
    call('prism.getSettings').then(setGlobal).catch(() => {});
  };
  useEffect(() => {
    setOrig(null);
    setPatch({});
    load();
  }, [instance.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = settingsHelpers(orig, global, patch, setPatch);
  const dirty = Object.keys(patch).length > 0;
  const save = async () => {
    setBusy(true);
    try {
      await call('instances.setSettings', instance.id, patch);
      setPatch({});
      load();
      app.toast(t('Guardado: la próxima medición usa estos ajustes.'), { type: 'success' });
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };

  // what is in use now, in one line, while the card is closed
  const summary = orig
    ? [
        !s.bool('OverrideJavaLocation') ? t('Java de los ajustes globales') : s.bool('AutomaticJava') || !s.val('JavaPath') ? t('Java automática') : s.val('JavaPath'),
        `${s.bool('OverrideMemory') ? s.val('MaxMemAlloc', '4096') : s.gval('MaxMemAlloc', '4096')} MB`,
        s.bool('OverrideJavaArgs') ? t('argumentos propios') : null,
        s.bool('OverrideEnv') ? t('variables propias') : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <section className="bench-card launch-settings">
      <button className="bench-head launch-settings-head" onClick={() => setOpen((o) => !o)}>
        <h3>{t('Java, memoria, argumentos y variables')}</h3>
        <span className="muted small launch-settings-summary">{open ? '' : summary}</span>
        <span className="spacer" />
        <span className="muted small">{open ? t('Ocultar') : t('Cambiar')}</span>
      </button>
      {open ? (
        !orig ? (
          <Spinner />
        ) : (
          <>
            <p className="bench-text">{t('Cámbialos aquí entre una medición y otra para comparar: otra Java, más o menos memoria, otros argumentos o variables. Son los mismos ajustes que en Opciones del perfil.')}</p>
            <fieldset className="launch-settings-fields" disabled={disabled}>
              <JavaFields s={s} />
              <EnvFields s={s} />
            </fieldset>
            <div className="bench-actions">
              <Button variant="primary" disabled={!dirty || disabled} loading={busy} onClick={save}>
                {t('Guardar')}
              </Button>
              <Button variant="ghost" disabled={!dirty || busy} onClick={() => setPatch({})}>
                {t('Deshacer cambios')}
              </Button>
              {disabled ? <span className="bench-note">{t('Espera a que termine la medición para cambiarlos.')}</span> : null}
            </div>
          </>
        )
      ) : null}
    </section>
  );
}
