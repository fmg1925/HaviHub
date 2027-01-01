// "Por qué se cerró": after a crash, what happened in plain words (the main
// process reads the crash file: main/crashdoctor.js) and the fix in one
// click when there is one. The report stays open behind it, in the profile's
// Consola tab. Same dialog in both layouts.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import SwitchVersionDialog from './SwitchVersionDialog.jsx';

const KIND_ICON = { missing: 'puzzle', wrongGame: 'swap', wrongDep: 'swap', clash: 'xCircle', duplicate: 'clone', java: 'java', memory: 'memory', tooMuchMemory: 'memory', noDriver: 'monitor', driver: 'monitor', mixin: 'puzzle', config: 'file', world: 'globe', suspect: 'search', suspects: 'search', lowMemory: 'memory', metaspace: 'memory', videoMemory: 'monitor', oldGpu: 'monitor', disk: 'folder', worldOpen: 'globe', manual: 'keyboard', overlay: 'alert', sound: 'volume', javaCrash: 'java', wrongLoader: 'swap', damaged: 'puzzle' };
// (the program that got into the game can be a text of its own)
export const doctorVars = (d) => (d.vars && d.vars.app ? { ...d.vars, app: t(d.vars.app) } : d.vars);
const gb = (mb) => Math.round((mb / 1024) * 10) / 10;

function actionLabel(a) {
  if (a.kind === 'disable') return t('Desactivar {name}', { name: a.name });
  if (a.kind === 'install') return t('Buscar {name}', { name: a.name });
  if (a.kind === 'versions') return t('Otra versión de {name}', { name: a.name });
  if (a.kind === 'memory') return t('Darle {gb} GB', { gb: gb(a.mb) });
  if (a.kind === 'trashConfig') return t('Quitar el archivo');
  if (a.kind === 'java') return t('Buscar la mejor Java');
  return '';
}
const ACTION_ICON = { disable: 'eyeOff', install: 'search', versions: 'swap', memory: 'memory', trashConfig: 'trash', java: 'java' };

export default function CrashDoctorDialog({ instance, diagnosis: d, onResolve }) {
  const app = useApp();
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState([]);
  const modded = Boolean(instance.loader);

  const run = async (a, i) => {
    if (a.kind === 'install') {
      onResolve(null);
      app.navigate({ page: 'browse', type: 'mod', instanceId: instance.id, query: a.query });
      return;
    }
    if (a.kind === 'java') {
      onResolve(null);
      app.navigate({ page: 'instance', id: instance.id, tab: 'bench', lab: 'javaTune' });
      return;
    }
    if (a.kind === 'versions') {
      const items = ((await call('content.list', instance.id, 'mods').catch(() => null)) || {}).items || [];
      const item = items.find((x) => x.fileName === a.fileName);
      if (!item) return app.toast(t('Ese mod ya no está en el perfil.'), { type: 'error' });
      const changed = await app.openDialog(SwitchVersionDialog, { instance, kind: 'mods', item, icon: item.icon });
      if (changed) setDone((l) => [...l, i]);
      return;
    }
    setBusy(String(i));
    try {
      await call('crash.fix', instance.id, a);
      setDone((l) => [...l, i]);
      app.toast(
        a.kind === 'disable' ? t('{name} quedó desactivado. Vuelve a jugar para probar.', { name: a.name }) : a.kind === 'memory' ? t('El perfil ahora usa {gb} GB. Vuelve a jugar para probar.', { gb: gb(a.mb) }) : t('Archivo en la papelera. Vuelve a jugar para probar.'),
        { type: 'success' },
      );
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal
      className="doctor-dialog"
      icon="wrench"
      width={660}
      title={t('Por qué se cerró {name}', { name: instance.name })}
      onClose={() => onResolve(null)}
      footer={
        <>
          {modded ? (
            <Button
              variant="ghost"
              icon="search"
              onClick={() => {
                onResolve(null);
                app.navigate({ page: 'instance', id: instance.id, tab: 'bench', lab: 'bisect' });
              }}
            >
              {t('Buscar el mod culpable')}
            </Button>
          ) : null}
          <span className="spacer" />
          <Button variant="secondary" icon="file" onClick={() => onResolve(null)}>
            {t('Ver el informe')}
          </Button>
          {/* something was fixed: what comes next is trying it */}
          {done.length ? (
            <Button
              variant="primary"
              icon="play"
              onClick={() => {
                onResolve(null);
                app.launch(instance.id);
              }}
            >
              {t('Jugar')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className={`doctor ${d.kind}`}>
        <span className="doctor-ico">
          <Icon name={KIND_ICON[d.kind] || 'alert'} size={26} />
        </span>
        <div className="doctor-text">
          <h3>{t(d.title, d.vars)}</h3>
          <p>{t(d.detail, doctorVars(d))}</p>
        </div>
      </div>
      {d.actions.length ? (
        <div className="doctor-actions">
          {d.actions.map((a, i) => (
            <Button key={i} variant={i === 0 && !done.length ? 'primary' : 'secondary'} icon={done.includes(i) ? 'check' : ACTION_ICON[a.kind]} disabled={done.includes(i) || Boolean(busy)} loading={busy === String(i)} onClick={() => run(a, i)}>
              {actionLabel(a)}
            </Button>
          ))}
        </div>
      ) : null}
    </Modal>
  );
}
