// With no profile yet: the three ways to start, in both layouts' library and
// Home. The first one is a click away from the game: the newest Minecraft in
// a profile of its own, started (it asks to sign in first, when nobody has).
import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import BrandLogo from './BrandLogo.jsx';
import { Spinner } from './ui.jsx';
import ImportLaunchersDialog from '../dialogs/ImportLaunchersDialog.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { playNewest } from '../lib/actions.js';

export default function StartPanel({ onCreate }) {
  const app = useApp();
  const [newest, setNewest] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    call('meta.minecraft')
      .then((list) => alive && setNewest((list.find((v) => v.type === 'release') || {}).version || ''))
      .catch(() => {}); // no internet: said when it is clicked
    return () => {
      alive = false;
    };
  }, []);
  const play = async () => {
    setBusy(true);
    await playNewest(app);
    setBusy(false);
  };
  return (
    <section className="start" aria-labelledby="start-title">
      <h2 id="start-title">{t('¿Cómo quieres empezar?')}</h2>
      <div className="start-ways">
        <button className="start-way main" onClick={play} disabled={busy}>
          <span className="start-pic">{busy ? <Spinner size={30} /> : <BrandLogo brand="minecraft" size={44} />}</span>
          <strong>{newest ? t('Jugar Minecraft {v}', { v: newest }) : t('Jugar Minecraft')}</strong>
          <span>{t('La última versión, sin mods.')}</span>
        </button>
        <button className="start-way" onClick={() => app.navigate({ page: 'discover' })}>
          <span className="start-pic">
            <Icon name="compass" size={34} />
          </span>
          <strong>{t('Jugar un modpack')}</strong>
          <span>{t('Un paquete de mods listo para jugar.')}</span>
        </button>
        <button className="start-way" onClick={() => app.openDialog(ImportLaunchersDialog, {})}>
          <span className="start-pic">
            <Icon name="import" size={34} />
          </span>
          <strong>{t('Traer mis perfiles')}</strong>
          <span>{t('Desde CurseForge, Modrinth, Prism u otro launcher.')}</span>
        </button>
      </div>
      <p className="start-more">
        <button className="link-btn" onClick={onCreate}>
          {t('Elegir otra versión o agregar mods')}
        </button>
        <button className="link-btn" onClick={() => app.updateConfig({ tourPending: true })}>
          {t('Ver el tutorial')}
        </button>
      </p>
    </section>
  );
}
