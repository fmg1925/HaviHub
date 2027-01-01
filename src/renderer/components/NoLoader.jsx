// What "Mods" shows in a profile with no loader, in its page and in "Agregar
// contenido", in both layouts: why there are none, and the way to have them.
import { Button, Empty } from './ui.jsx';
import AddLoaderDialog from '../dialogs/AddLoaderDialog.jsx';
import { useApp } from '../lib/store.jsx';
import { t } from '../lib/i18n.js';

// the value of its tab: 'mods' and 'mod' are the real lists
export const NO_LOADER = 'noloader';

export default function NoLoader({ instance }) {
  const app = useApp();
  const add = async () => {
    if (await app.openDialog(AddLoaderDialog, { instance })) app.navigate({ page: 'browse', type: 'mod', instanceId: instance.id }, { replace: app.route.page === 'browse' });
  };
  return (
    <Empty icon="puzzle" title={t('Este perfil todavía no usa mods')} text={t('Es Minecraft tal como viene. Ponle un cargador y podrás agregar mods.')}>
      <Button variant="primary" icon="plus" onClick={add}>
        {t('Poner mods')}
      </Button>
    </Empty>
  );
}
