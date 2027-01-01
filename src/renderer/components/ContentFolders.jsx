// Folders to sort a profile's mods, resource packs and shaders, the same in
// both layouts: a row of chips (all, each folder, without a folder) that
// filters the list and takes the rows dropped on it, and the "Mover a
// carpeta" dialog. Only a way to see them: the files stay where they are.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Button, Input } from './ui.jsx';
import Icon from './Icon.jsx';
import { Popover, MenuItem, useContextMenu } from './Menu.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { useApp } from '../lib/store.jsx';

export const FOLDER_KINDS = ['mods', 'resourcepacks', 'shaderpacks'];
const DRAG_TYPE = 'application/x-havihub-items';

// The folders of one kind of a profile, and what can be done with them
export function useFolders(instance, kind, onChanged) {
  const app = useApp();
  const [folders, setFolders] = useState([]);
  const asked = useRef(0);
  const on = Boolean(instance && FOLDER_KINDS.includes(kind));
  const reload = useCallback(() => {
    const my = ++asked.current; // (the folders of the kind on screen, not of the one before)
    if (!on) return Promise.resolve(setFolders([]));
    const show = (l) => my === asked.current && setFolders(l);
    return call('content.folders', instance.id, kind).then(show, () => show([]));
  }, [on, instance && instance.id, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    reload();
  }, [reload]);
  const done = async () => {
    await reload();
    if (onChanged) onChanged();
  };
  // (k: the kind, for a list showing every kind at once)
  const create = async (name, k = kind) => {
    try {
      const f = await call('content.folderCreate', instance.id, k, name);
      await done();
      return f;
    } catch (e) {
      app.showError(e);
      return null;
    }
  };
  const rename = async (folder) => {
    const name = await app.prompt({ title: t('Renombrar carpeta'), value: folder.name, maxLength: 40, confirmLabel: t('Renombrar') });
    if (!name || name === folder.name) return;
    await call('content.folderRename', instance.id, folder.id, name).catch((e) => app.showError(e));
    await done();
  };
  const remove = async (folder) => {
    const ok = await app.confirm({ title: t('Quitar la carpeta {name}', { name: folder.name }), message: t('Lo que tiene queda en el perfil, sin carpeta.'), confirmLabel: t('Quitar carpeta') });
    if (!ok) return false;
    await call('content.folderRemove', instance.id, folder.id).catch((e) => app.showError(e));
    await done();
    return true;
  };
  const move = async (keys, folderId, k = kind) => {
    await call('content.moveToFolder', instance.id, k, keys, folderId).catch((e) => app.showError(e));
    await done();
  };
  // "Mover a carpeta…": the dialog, then the move (a new folder is made first)
  const moveAsk = async (list) => {
    const k = (list[0] && list[0].kind) || kind;
    const same = list.filter((i) => (i.kind || kind) === k);
    const keys = same.map((i) => i.key).filter(Boolean);
    if (!keys.length || !FOLDER_KINDS.includes(k)) return;
    const pool = k === kind ? folders : await call('content.folders', instance.id, k).catch(() => []);
    const current = same.every((i) => i.folder === same[0].folder) ? same[0].folder : undefined;
    const r = await app.openDialog(MoveToFolderDialog, { folders: pool, current, count: keys.length, name: same.length === 1 ? same[0].name : '' });
    if (!r) return;
    let id = r.folderId;
    if (r.newName) {
      const f = await create(r.newName, k);
      if (!f) return;
      id = f.id;
    }
    await move(keys, id || null, k);
  };
  return { on, folders, reload, create, rename, remove, move, moveAsk };
}

// what a row carries when dragged: its key, or the selected ones' if it is one of them
export function dragItems(e, item, selectedItems) {
  const list = selectedItems && selectedItems.some((i) => i.key === item.key) ? selectedItems : [item];
  const keys = list.map((i) => i.key).filter(Boolean);
  if (!keys.length) return;
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(keys));
  e.dataTransfer.effectAllowed = 'move';
}

// value: 'all' | 'none' | a folder's id
export function FolderBar({ fs, items, value, onChange, className = '' }) {
  const menu = useContextMenu();
  const [over, setOver] = useState(null);
  if (!fs.on || !fs.folders.length) return null;
  const count = (id) => items.filter((i) => (id === 'all' ? true : id === 'none' ? !i.folder : i.folder === id)).length;
  const drop = (id) => ({
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE) || id === 'all') return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (over !== id) setOver(id);
    },
    onDragLeave: () => setOver((o) => (o === id ? null : o)),
    onDrop: (e) => {
      setOver(null);
      const raw = e.dataTransfer.getData(DRAG_TYPE);
      if (!raw) return;
      e.preventDefault();
      fs.move(JSON.parse(raw), id === 'none' ? null : id);
    },
  });
  const chip = (id, label, icon, folder) => (
    <button
      key={id}
      type="button"
      className={`folder-chip ${value === id ? 'active' : ''} ${over === id ? 'drop' : ''}`}
      aria-pressed={value === id}
      onClick={() => onChange(id)}
      onContextMenu={folder ? (e) => menu.show(e, folder) : undefined}
      {...drop(id)}
    >
      <Icon name={icon} size={15} />
      <span className="folder-chip-name">{label}</span>
      <span className="folder-chip-count">{count(id)}</span>
    </button>
  );
  return (
    <div className={`folder-bar ${className}`} role="toolbar" aria-label={t('Carpetas')}>
      {chip('all', t('Todo'), 'grid')}
      {fs.folders.map((f) => chip(f.id, f.name, value === f.id ? 'folderOpen' : 'folder', f))}
      {chip('none', t('Sin carpeta'), 'box')}
      {menu.data ? (
        <Popover point={menu.point} open={menu.open} onClose={menu.close} className="menu">
          <MenuItem icon="edit" label={t('Renombrar')} onClick={() => (menu.close(), fs.rename(menu.data))} />
          <MenuItem
            icon="trash"
            label={t('Quitar carpeta')}
            danger
            onClick={async () => {
              const f = menu.data;
              menu.close();
              if ((await fs.remove(f)) && value === f.id) onChange('all');
            }}
          />
        </Popover>
      ) : null}
    </div>
  );
}

export function MoveToFolderDialog({ folders, current, count, name, onResolve }) {
  // starts on somewhere it can go: the first other folder, else a new one
  const other = folders.find((f) => f.id !== current);
  const [pick, setPick] = useState(other ? other.id : current ? 'none' : 'new');
  const [newName, setNewName] = useState('');
  const isNew = pick === 'new';
  const go = () => onResolve(isNew ? { newName: newName.trim() } : { folderId: pick === 'none' ? null : pick });
  const option = (id, label, icon) => (
    <button key={id} type="button" className={`folder-option ${pick === id ? 'active' : ''}`} aria-pressed={pick === id} onClick={() => setPick(id)}>
      <Icon name={icon} size={18} />
      <span>{label}</span>
      {current === (id === 'none' ? null : id) ? <small className="muted">{t('Está aquí')}</small> : null}
    </button>
  );
  return (
    <Modal
      title={name ? t('Mover {name}', { name }) : t('Mover {n} elementos', { n: count })}
      icon="folder"
      className="folder-dialog"
      width={440}
      onClose={() => onResolve(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onResolve(null)}>
            {t('Cancelar')}
          </Button>
          <Button variant="primary" icon="folder" disabled={isNew && !newName.trim()} onClick={go}>
            {t('Mover')}
          </Button>
        </>
      }
    >
      <div className="folder-options">
        {folders.map((f) => option(f.id, f.name, 'folder'))}
        {folders.length ? option('none', t('Sin carpeta'), 'box') : null}
        {option('new', t('Carpeta nueva'), 'plus')}
      </div>
      {isNew ? (
        <Input
          autoFocus
          value={newName}
          maxLength={40}
          placeholder={t('Por ejemplo: Rendimiento, Mapas, Magia…')}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && newName.trim() && go()}
        />
      ) : null}
    </Modal>
  );
}
