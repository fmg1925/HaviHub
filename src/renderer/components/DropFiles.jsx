// Files dropped on the window, wherever it is: on a profile's page (or while
// looking for something for one) they are added to it; anywhere else a modpack
// is offered to import, and for the rest it says where they go.
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { useApp } from '../lib/store.jsx';
import { call, pathForFile } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { addFiles } from '../lib/contentActions.js';
import { offerPack } from '../lib/actions.js';
import { dropList } from '../lib/dropList.js';

export default function DropFiles() {
  const app = useApp();
  const ref = useRef(app);
  ref.current = app;
  const [over, setOver] = useState(false);

  useEffect(() => {
    // the profile on screen
    const profile = () => {
      const { route, instances } = ref.current;
      const id = route.page === 'instance' ? route.id : route.instanceId;
      return (id && instances.find((i) => i.id === id)) || null;
    };
    const take = async (paths) => {
      const a = ref.current;
      const inst = profile();
      if (!paths.length) {
        a.toast(t('No se pudo saber dónde están esos archivos. Agrégalos con el botón de la lista del perfil.'), { type: 'error' });
        return;
      }
      if (inst) {
        const list = dropList() || {};
        if ((await addFiles(a, inst, list.kind || null, { world: list.world, paths })).length) ref.current.bumpContent();
        return;
      }
      const packs = await call('content.packs', paths).catch(() => []);
      for (const info of packs) await offerPack(ref.current, info).catch(a.showError);
      if (packs.length) return;
      a.toast(t('Abre el perfil donde los quieres y suéltalos ahí.'), { type: 'info', action: a.route.page === 'library' ? undefined : { label: t('Ver mis perfiles'), onClick: () => a.navigate({ page: 'library' }) } });
    };

    // (a picture of the page itself being dragged says it is a file too)
    let own = false;
    // a drag that is called off outside the window may say nothing
    let timer = 0;
    const show = (on) => {
      clearTimeout(timer);
      if (on) timer = setTimeout(() => setOver(false), 3000);
      setOver(on);
    };
    const files = (e) => !own && e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const onStart = () => (own = true);
    const onEnd = () => (own = false); // (no mouse moves during a drag: one means it is over, if its row went away meanwhile)
    const onOver = (e) => {
      if (!files(e)) return;
      // a dialog is open: its own place for files (a picture) or none
      if (e.defaultPrevented || document.querySelector('.modal-backdrop')) return show(false);
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      show(true);
    };
    const onLeave = (e) => !e.relatedTarget && show(false);
    const onDrop = (e) => {
      show(false);
      const mine = files(e) && !e.defaultPrevented && !document.querySelector('.modal-backdrop');
      own = false;
      if (!mine) return;
      e.preventDefault();
      take([...e.dataTransfer.files].map(pathForFile).filter(Boolean)).catch(ref.current.showError);
    };
    const all = { dragstart: onStart, dragend: onEnd, mousemove: onEnd, dragover: onOver, dragleave: onLeave, drop: onDrop };
    for (const [k, f] of Object.entries(all)) window.addEventListener(k, f);
    return () => {
      clearTimeout(timer);
      for (const [k, f] of Object.entries(all)) window.removeEventListener(k, f);
    };
  }, []);

  if (!over) return null;
  const here = app.route.page === 'instance' || app.route.instanceId;
  return (
    <div className="drop-overlay window">
      <Icon name="import" size={44} />
      {here ? t('Suelta los archivos para agregarlos') : t('Suelta un modpack para importarlo. Para agregar mods, abre primero un perfil.')}
    </div>
  );
}
