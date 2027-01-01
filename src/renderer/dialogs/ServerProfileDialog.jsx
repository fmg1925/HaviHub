// A profile made for a modded server from what the server tells of itself
// (src/main/serverprofile.js): its Minecraft, its loader and its mods, found
// on Modrinth or CurseForge. The person sees the list before it is made.
import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Checkbox, Input, Spinner, SourceBadge } from '../components/ui.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { formatCount } from '../lib/format.js';
import { showPackResult } from '../lib/actions.js';
import { cleanServerAddress } from '../../shared/serverAddress.js';

const WHY = {
  vanilla: () => t('Este servidor no usa mods: entra con un perfil normal de su versión.'),
  'no-list': () => t('El servidor tiene mods pero no dice cuáles. Pregunta en su web o Discord.'),
  'no-version': () => t('El servidor no dice qué versión de Minecraft usa.'),
};

export default function ServerProfileDialog({ address: initial = '', onResolve }) {
  const app = useApp();
  const [address, setAddress] = useState(initial);
  const [plan, setPlan] = useState(null);
  const [name, setName] = useState('');
  const [off, setOff] = useState(new Set());
  const [busy, setBusy] = useState(false);

  const look = async () => {
    setBusy(true);
    setPlan(null);
    try {
      const p = await call('servers.planProfile', cleanServerAddress(address));
      setPlan(p);
      setName(p.name || t('Servidor con mods'));
      // (found by a title only: anyone can name a project so; left out
      // unless the person chooses it)
      setOff(new Set((p.mods || []).filter((m) => m.found && m.found.byTitle).map((m) => m.id)));
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };

  const make = async () => {
    setBusy(true);
    try {
      const mods = plan.mods.filter((m) => m.found && !off.has(m.id)).map((m) => m.found);
      app.toast(mods.length === 1 ? t('Creando el perfil e instalando 1 mod…') : t('Creando el perfil e instalando {n} mods…', { n: mods.length }));
      const r = await call('servers.makeProfile', { ...plan, name, mods });
      await app.refreshInstances();
      onResolve(r);
      await showPackResult(app, r, t('Perfil creado: {name}', { name }));
      app.navigate({ page: 'instance', id: r.id, tab: 'content', sub: 'mods' });
    } catch (e) {
      app.showError(e);
      setBusy(false);
    }
  };

  const found = plan ? plan.mods.filter((m) => m.found) : [];
  const missing = plan ? plan.mods.filter((m) => !m.found && !m.unreachable) : [];
  // a site that didn't answer: they may well exist
  const unasked = plan ? plan.mods.filter((m) => !m.found && m.unreachable) : [];
  const ready = plan && !plan.why && plan.loader && plan.mcVersion;
  return (
    <Modal
      title={t('Perfil para un servidor con mods')}
      icon="server"
      width={640}
      closeOnBackdrop={false}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          {ready ? (
            <Button variant="primary" loading={busy} disabled={busy || !name.trim()} onClick={make}>
              {t('Crear el perfil')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="stack">
        <p className="muted">{t('Crea un perfil con la versión y los mods del servidor. Solo con servidores Forge hasta la 1.20 que muestran su lista.')}</p>
        <div className="row">
          <Input
            value={address}
            placeholder="play.example.net"
            autoFocus
            readOnly={busy}
            onChange={(e) => {
              setAddress(e.target.value);
              setPlan(null); // (it is of the address asked, not of another one)
            }}
            onKeyDown={(e) => e.key === 'Enter' && address.trim() && !busy && look()}
          />
          <Button loading={busy && !plan} disabled={!address.trim() || busy} onClick={look}>
            {t('Buscar mods')}
          </Button>
        </div>
        {busy && !plan ? (
          <p className="muted">
            <Spinner size={16} /> {t('Preguntando al servidor y buscando sus mods…')}
          </p>
        ) : null}
        {plan ? (
          plan.why ? (
            <p className="bench-note bench-warn">{WHY[plan.why] ? WHY[plan.why]() : plan.why}</p>
          ) : (
            <>
              <p>
                <b>Minecraft {plan.mcVersion}</b> · {plan.loader === 'neoforge' ? 'NeoForge' : 'Forge'} {plan.loaderVersion}
              </p>
              {plan.truncated ? <p className="bench-note bench-warn">{t('El servidor solo envió parte de su lista: puede que falten mods.')}</p> : null}
              {plan.capped ? <p className="bench-note bench-warn">{t('El servidor tiene más de {n} mods: solo se buscaron los primeros.', { n: plan.capped })}</p> : null}
              <label className="stack">
                <span className="label">{t('Nombre del perfil')}</span>
                <Input aria-label={t('Nombre del perfil')} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
              </label>
              <h4>{t('Encontrados ({n})', { n: found.length })}</h4>
              <div className="srvprof-list">
                {found.map((m) => (
                  <div key={m.id} className="srvprof-row">
                    <Checkbox name={m.found.title} checked={!off.has(m.id)} onChange={(v) => setOff((s) => { const n = new Set(s); if (v) n.delete(m.id); else n.add(m.id); return n; })} />
                    {m.found.icon ? <img src={m.found.icon} alt="" loading="lazy" /> : <span className="srvprof-icon" />}
                    <div>
                      <b>{m.found.title}</b>
                      <small className="muted">
                        {m.found.versionNumber}
                        {!m.found.exact && m.version ? ` · ${t('el servidor usa {v}', { v: m.version })}` : ''}
                        {m.found.author ? ` · ${t('por {author}', { author: m.found.author })}` : ''}
                        {m.found.downloads ? ` · ${m.found.downloads === 1 ? t('1 descarga') : t('{n} descargas', { n: formatCount(m.found.downloads) })}` : ''}
                      </small>
                      {m.found.byTitle ? <small className="bench-warn">{t('Encontrado solo por su nombre ({id}): revisa que sea el correcto.', { id: m.id })}</small> : null}
                    </div>
                    <SourceBadge source={m.found.source} small />
                  </div>
                ))}
              </div>
              {missing.length ? (
                <>
                  <h4>{t('No encontrados ({n})', { n: missing.length })}</h4>
                  <p className="muted">{t('Quizá son solo del servidor. Si no te deja entrar, búscalos a mano.')}</p>
                  <p className="srvprof-missing">{missing.map((m) => `${m.id}${m.version ? ` ${m.version}` : ''}`).join(', ')}</p>
                </>
              ) : null}
              {unasked.length ? (
                <>
                  <h4>{t('Sin respuesta ({n})', { n: unasked.length })}</h4>
                  <p className="muted">{t('Modrinth o CurseForge no respondieron por estos. Presiona "Buscar mods" para intentarlo otra vez.')}</p>
                  <p className="srvprof-missing">{unasked.map((m) => `${m.id}${m.version ? ` ${m.version}` : ''}`).join(', ')}</p>
                </>
              ) : null}
            </>
          )
        ) : null}
      </div>
    </Modal>
  );
}
