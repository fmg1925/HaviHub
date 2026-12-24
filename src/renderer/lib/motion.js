// "Less motion": asked for in Ajustes → Temas, or in the computer's own
// settings. What moves by script (canvas, 3D, sounds that go with it) reads it
// here; styles follow the data-reduce-motion mark and the media query.
import { useSyncExternalStore } from 'react';

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null);
export const wantsLessMotion = (config, media = query()) => Boolean((config && config.reduceMotion) || (media && media.matches));

// whether pictures that change by themselves go on to the next one
export const shouldAdvance = ({ n, held, less }) => n > 1 && !held && !less;

const subscribe = (fn) => {
  const m = query();
  if (!m) return () => {};
  m.addEventListener('change', fn);
  return () => m.removeEventListener('change', fn);
};
export function useLessMotion(config) {
  const system = useSyncExternalStore(subscribe, () => Boolean(query() && query().matches));
  return wantsLessMotion(config, { matches: system });
}
