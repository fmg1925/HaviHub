// What the checks of a profile's mods find, in words (src/main/jarinfo.js
// gives only the sign's id and its level)
import { t } from './i18n.js';

export const SIGN_TEXT = {
  netload: () => t('Descarga código de internet y lo ejecuta'),
  memload: () => t('Ejecuta código escondido dentro de sí mismo'),
  webhook: () => t('Envía datos a un webhook de Discord o Telegram'),
  stealer: () => t('Busca contraseñas, cookies, carteras de criptomonedas o las cuentas de otros launchers'),
  startup: () => t('Se abre solo al encender el equipo'),
  miner: () => t('Mina criptomonedas'),
  session: () => t('Usa la sesión de tu cuenta y la red'),
  exec: () => t('Puede iniciar otros programas'),
  native: () => t('Trae código nativo (fuera de Java)'),
  attach: () => t('Puede cambiar el código de Java mientras se ejecuta'),
  obfuscated: () => t('Su código está hecho para que no se entienda'),
  blob: () => t('Lleva muchos datos codificados'),
  unreadable: () => t('No se pudo leer entero'),
};

export const RISK_LABEL = {
  high: () => t('Peligroso'),
  medium: () => t('A revisar'),
  low: () => t('Poco claro'),
  none: () => t('Nada raro'),
};

export const signText = (s) => (SIGN_TEXT[s] ? SIGN_TEXT[s]() : s);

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
