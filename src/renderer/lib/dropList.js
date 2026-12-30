// The content list on screen: files dropped anywhere on the page
// (components/DropFiles.jsx) go to its kind and world when they can go in
// more than one place, or can't be told.
import { useEffect } from 'react';

let current = null;

export function useDropList(kind, world) {
  useEffect(() => {
    const mine = { kind, world };
    current = mine;
    return () => {
      if (current === mine) current = null;
    };
  }, [kind, world]);
}

export const dropList = () => current;
