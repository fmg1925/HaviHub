// Moving a profile to another Minecraft (or loader): before anything
// changes, what happens to each mod (main/platforms/unified.js
// planVersionChange): the ones that move to their version for the new game,
// the ones that have none yet (turned off) and the ones no service knows
// (left as they are). The person moves it or not. Same dialog in both layouts.
import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Spinner } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';

const LOADER_NAME = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

function Group({ tone, icon, title, note, items, render, open: startOpen = false }) {
  const [open, setOpen] = useState(startOpen);
  if (!items.length && !title) return null;
  return (
    <section className={`vchange-group ${tone}`}>
      <button type="button" className="vchange-head" onClick={() => items.length && setOpen((o) => !o)} aria-expanded={open} disabled={!items.length}>
        <span className="vchange-ico">
          <Icon name={icon} size={17} />
        </span>
        <span className="vchange-title">{title}</span>
        {items.length ? <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} className="vchange-caret" /> : null}
      </button>
      {note ? <p className="vchange-note">{note}</p> : null}
      {open && items.length ? (
        <ul className="vchange-list">
          {items.map((m) => (
            <li key={m.fileName}>{render(m)}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default function VersionChangeDialog({ instance, mcVersion, loader, loaderVersion, onResolve }) {
  const app = useApp();
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const target = `${loader && LOADER_NAME[loader] ? LOADER_NAME[loader] + ' ' : 'Minecraft '}${mcVersion}`;

  useEffect(() => {
    let alive = true;
    call('instances.planVersion', instance.id, { mcVersion, loader })
      .then((p) => alive && setPlan(p))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [instance.id, mcVersion, loader]);

  const move = async () => {
    setBusy(true);
    try {
      const r = await call('instances.changeVersion', instance.id, { mcVersion, loader, loaderVersion, plan });
      onResolve(r || {});
    } catch (e) {
      app.showError(e);
      setBusy(false);
    }
  };

  const fits = plan ? plan.updates.length + plan.same : 0;
  const missingOn = plan ? plan.missing.filter((m) => m.enabled) : [];
  const offline = plan && Object.keys(plan.errors || {}).length > 0;
  const loading = !plan && !error;

  return (
    <Modal
      title={t('Pasar a {v}', { v: target })}
      icon="swap"
      width={600}
      className="vchange-dialog"
      onClose={() => !busy && onResolve(null)}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" loading={busy} disabled={loading} onClick={move}>
            {missingOn.length || error ? t('Cambiar igual') : t('Cambiar')}
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="vchange-loading">
          <Spinner size={26} />
          <span>{t('Revisando tus mods…')}</span>
        </div>
      ) : error ? (
        <div className="info-box warn">
          <Icon name="alert" size={18} />
          <span>{t('No se pudieron revisar los mods ({e}). Si sigues, quedan como están.', { e: error })}</span>
        </div>
      ) : (
        <div className="stack vchange">
          {fits ? (
            <Group
              tone="ok"
              icon="checkCircle"
              title={fits === 1 ? t('1 mod funciona en {v}', { v: mcVersion }) : t('{n} mods funcionan en {v}', { n: fits, v: mcVersion })}
              note={plan.updates.length === 1 ? t('1 pasa a su versión para {v}.', { v: mcVersion }) : plan.updates.length ? t('{n} pasan a su versión para {v}.', { n: plan.updates.length, v: mcVersion }) : ''}
              items={plan.updates}
              render={(m) => (
                <>
                  <b>{m.name}</b>
                  <span className="vchange-ver">
                    {m.version || '?'} <Icon name="arrowRight" size={13} /> {m.to}
                  </span>
                </>
              )}
            />
          ) : null}
          {plan.missing.length ? (
            <Group
              tone="warn"
              icon="alert"
              title={plan.missing.length === 1 ? t('1 todavía no tiene versión para {v}', { v: mcVersion }) : t('{n} todavía no tienen versión para {v}', { n: plan.missing.length, v: mcVersion })}
              note={t('Se desactivan hasta que salga su versión.')}
              items={plan.missing}
              open
              render={(m) => (
                <>
                  <b>{m.name}</b>
                  {m.enabled ? null : <span className="vchange-ver">{t('ya desactivado')}</span>}
                </>
              )}
            />
          ) : null}
          {plan.unknown.length ? (
            <Group
              tone="quiet"
              icon="help"
              title={plan.unknown.length === 1 ? t('1 no se pudo revisar') : t('{n} no se pudieron revisar', { n: plan.unknown.length })}
              note={offline ? t('Sin conexión con Modrinth o CurseForge: quedan como están.') : t('No están en Modrinth ni en CurseForge: quedan como están.')}
              items={plan.unknown}
              render={(m) => <b>{m.name}</b>}
            />
          ) : null}
          {!fits && !plan.missing.length && !plan.unknown.length ? <p className="muted">{t('Este perfil no tiene mods.')}</p> : null}
          <p className="vchange-foot muted small">
            <Icon name="history" size={15} />
            {t('Puedes deshacerlo en el historial del perfil.')}
          </p>
        </div>
      )}
    </Modal>
  );
}
