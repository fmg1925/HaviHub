// Report a bug from Havi Hub (the red button of the sidebar): the user says
// what happened and, if it was with a profile, its log goes along as a
// mclo.gs link. Havi Hub adds its version, how it was installed, the system
// and the layout. Then the report goes to GitHub (the repository's bug form,
// filled in, opens in the browser) or, without a GitHub account, it is copied
// for the #havihub-reports channel of the Discord, which opens too.
import { useMemo, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Input, TextArea, Select, Checkbox } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { call } from '../lib/api.js';
import { t, getLanguage } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';
import { loaderDisplayName } from '../lib/compatText.js';
import { exportDiagnostics } from '../lib/actions.js';
import { issueUrl, discordText, installLabel, layoutLabel, DISCORD_INVITE, DISCORD_CHANNEL, LIMITS } from '../../shared/bugreport.js';

function profileText(inst) {
  if (!inst) return '';
  const v = inst.mcVersion || '?';
  const loader = inst.loader && inst.loader.id && inst.loader.id !== 'vanilla' ? loaderDisplayName(inst.loader.id) : '';
  return `${inst.name} (${loader ? t('{v} con {l}', { v, l: loader }) : v})`;
}

export default function ReportBugDialog({ onResolve }) {
  const app = useApp();
  const { appState, config, instances } = app;
  const [title, setTitle] = useState('');
  const [what, setWhat] = useState('');
  const [steps, setSteps] = useState('');
  const [profileId, setProfileId] = useState('');
  const [withLog, setWithLog] = useState(true);
  const [busy, setBusy] = useState('');
  // the mclo.gs link of the log already sent, so both buttons share it
  const uploaded = useRef({ id: '', url: '' });

  const lang = getLanguage();
  const layout = (config && config.layout) || 'curseforge';
  const inst = instances.find((i) => i.id === profileId) || null;

  // the most recently played first
  const profileOptions = useMemo(
    () => [
      { value: '', label: t('Ninguno: no es de un perfil') },
      ...[...instances].sort((a, b) => (b.lastLaunch || 0) - (a.lastLaunch || 0) || a.name.localeCompare(b.name)).map((i) => ({ value: i.id, label: profileText(i) })),
    ],
    [instances],
  );

  const auto = [appState && appState.version ? `Havi Hub ${appState.version}` : '', appState ? installLabel(appState.installChannel, lang) : '', appState ? appState.osLabel : '', `${t('Diseño')} ${layoutLabel(layout)}`].filter(Boolean);

  // The newest log of the profile (a crash report when the game closed with
  // one), sent to mclo.gs once
  const logLink = async () => {
    if (!inst || !withLog) return '';
    if (uploaded.current.id === inst.id) return uploaded.current.url;
    const files = (await call('logs.list', inst.id)) || [];
    const newest = [...files].sort((a, b) => b.mtime - a.mtime)[0];
    if (!newest) return '';
    const { text } = await call('logs.read', inst.id, newest.rel);
    if (!text || !text.trim()) return '';
    const url = await call('logs.upload', text);
    uploaded.current = { id: inst.id, url };
    return url;
  };

  const report = async () => ({
    title,
    what,
    steps,
    version: appState ? appState.version : '',
    install: appState ? appState.installChannel : '',
    os: appState ? appState.osLabel : '',
    layout,
    profile: profileText(inst),
    log: await logLink(),
  });

  const run = async (kind, fn) => {
    setBusy(kind);
    try {
      await fn(await report());
      onResolve(kind);
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
    }
  };

  const toGitHub = () =>
    run('github', async (r) => {
      await call('app.openExternal', issueUrl(r, lang));
      app.toast(t('Se abrió GitHub con tu reporte. Revísalo y presiona «Create» para enviarlo.'), { type: 'success', duration: 8000 });
    });

  const toDiscord = () =>
    run('discord', async (r) => {
      await call('app.copyText', discordText(r, lang));
      await call('app.openExternal', DISCORD_INVITE);
      app.toast(t('Reporte copiado. Pégalo en el canal {channel} del Discord de Havi Hub.', { channel: DISCORD_CHANNEL }), { type: 'success', duration: 10000 });
    });

  const saveDiagnostics = async () => {
    setBusy('diag');
    try {
      await exportDiagnostics(app);
    } finally {
      setBusy('');
    }
  };

  const ready = title.trim() && what.trim();

  return (
    <Modal
      title={t('Reportar errores / bugs')}
      icon="bug"
      className="report-bug"
      onClose={() => onResolve(null)}
      closeOnBackdrop={false}
      width={680}
      footer={
        <>
          <Button variant="ghost" className="report-cancel" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button icon="copy" loading={busy === 'discord'} disabled={!ready || Boolean(busy)} onClick={toDiscord}>
            {t('Copiar y abrir Discord')}
          </Button>
          <Button variant="primary" icon="external" loading={busy === 'github'} disabled={!ready || Boolean(busy)} onClick={toGitHub}>
            {t('Enviar en GitHub')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <label className="stack report-field">
          <span className="label">{t('Título')}</span>
          <Input value={title} maxLength={LIMITS.title} autoFocus placeholder={t('Por ejemplo: el juego se cierra al abrir un mundo')} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="stack report-field">
          <span className="label">{t('Qué pasó')}</span>
          <TextArea value={what} maxLength={LIMITS.what} placeholder={t('Qué estabas haciendo, qué pasó y qué esperabas que pasara. Si apareció un mensaje de error, cópialo tal cual.')} onChange={(e) => setWhat(e.target.value)} />
        </label>
        <label className="stack report-field">
          <span className="label">
            {t('Cómo hacer que vuelva a pasar')} <span className="muted">{t('(opcional)')}</span>
          </span>
          <TextArea value={steps} maxLength={LIMITS.steps} className="short" placeholder={t('Por ejemplo: abrir el perfil, presionar Jugar y entrar a un mundo')} onChange={(e) => setSteps(e.target.value)} />
        </label>
        <div className="stack report-field">
          <span className="label">{t('Perfil')}</span>
          <Select value={profileId} options={profileOptions} onChange={setProfileId} icon="gamepad" />
          {inst ? <Checkbox checked={withLog} onChange={setWithLog} label={t('Adjuntar su último log (se sube a mclo.gs al enviar)')} /> : null}
        </div>
        <div className="report-diag">
          <div className="report-diag-text">
            <strong>{t('Información de diagnóstico')}</strong>
            <span className="muted small">{t('Un ZIP con los logs de Havi Hub, del motor y de tus perfiles, sin contraseñas, tokens, cuentas, correos ni IPs. Guárdalo y arrástralo al reporte en GitHub (o adjúntalo en Discord).')}</span>
          </div>
          <Button size="sm" variant="secondary" icon="download" loading={busy === 'diag'} disabled={Boolean(busy)} onClick={saveDiagnostics}>
            {t('Exportar diagnóstico (.zip)')}
          </Button>
        </div>
        <div className="report-auto">
          <Icon name="info" size={18} />
          <span>
            {t('Se agrega solo:')} {auto.join(' · ')}
          </span>
        </div>
        <p className="muted small report-note">
          {t('¿No tienes cuenta de GitHub? «Copiar y abrir Discord» copia el reporte para que lo pegues en el canal {channel}.', { channel: DISCORD_CHANNEL })} {t('No escribas contraseñas ni datos que prefieras no compartir: el reporte es público.')}
        </p>
      </div>
    </Modal>
  );
}
