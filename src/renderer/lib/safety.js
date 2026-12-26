// What the checks of a profile's mods find, in words (src/main/jarinfo.js
// gives only the sign's id and its level)
import { t } from './i18n.js';
import { signTexts } from '../../shared/playtexts.js';

export const RISK_LABEL = {
  high: () => t('Peligroso'),
  medium: () => t('A revisar'),
  low: () => t('Poco claro'),
  none: () => t('Nada raro'),
};

export const signText = (s) => signTexts(t)[s] || s;

export const REASON_LABEL = {
  launch: () => t('Antes de jugar'),
  manual: () => t('Guardado a mano'),
  'pack-update': () => t('Antes de actualizar el modpack'),
  update: () => t('Antes de actualizar'),
  restore: () => t('Antes de volver atrás'),
  lab: () => t('Antes de una prueba automática'),
  version: () => t('Antes de cambiar de versión'),
};

export const PLACE_LABEL = {
  game: () => t('Carpeta del juego'),
  system: () => t('Sistema'),
  temp: () => t('Temporales'),
  home: () => t('Tu carpeta personal'),
  other: () => t('Fuera del juego'),
};
