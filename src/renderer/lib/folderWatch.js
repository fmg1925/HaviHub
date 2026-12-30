// While a content list is on screen, what the file manager moves in or out of
// its folders shows by itself (main: util/folderwatch.js, which says
// 'content:changed'). The last one asked for is the one watched.
import { useEffect } from 'react';
import { call } from './api.js';

export function useFolderWatch(id, kinds, world) {
  const list = kinds.join(',');
  useEffect(() => {
    call('content.watch', id, list.split(','), world ? { world } : {}).catch(() => {});
    return () => {
      call('content.unwatch').catch(() => {});
    };
  }, [id, list, world]);
}
