// The options of Minecraft's own Options screen, as options.txt keeps them,
// for each profile's "Opciones del juego". An option shows only when the
// profile's options.txt has it (so each version shows what it has, in the
// format it uses); a profile never started shows the few that read the same
// in every version ("core"). Everything else, mods' options included, is
// under "Todas las opciones", line by line.
import { t } from './i18n.js';

const num = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(Number(n.toFixed(4))));
const pct = (n) => `${Math.round(n)} %`;

// kinds: bool, range (an integer in the file), float (a decimal in the file,
// shown multiplied by `scale`), choice (the file's own values)
const percent = (extra = {}) => ({ kind: 'float', min: 0, max: 100, step: 1, scale: 100, fmt: pct, ...extra });
const choice = (options) => ({ kind: 'choice', options });

export const GROUPS = [
  { id: 'video', icon: 'monitor', label: () => t('Video') },
  { id: 'sound', icon: 'volume', label: () => t('Música y sonidos') },
  { id: 'controls', icon: 'gamepad', label: () => t('Controles') },
  { id: 'chat', icon: 'users', label: () => t('Chat') },
  { id: 'access', icon: 'eye', label: () => t('Accesibilidad') },
  { id: 'all', icon: 'listOptions', label: () => t('Todas las opciones') },
];

export const OPTIONS = [
  // ---- video
  { key: 'renderDistance', group: 'video', core: true, def: '12', label: () => t('Distancia de renderizado'), kind: 'range', min: 2, max: 32, step: 1, fmt: (n) => t('{n} chunks', { n }) },
  { key: 'simulationDistance', group: 'video', label: () => t('Distancia de simulación'), kind: 'range', min: 5, max: 32, step: 1, fmt: (n) => t('{n} chunks', { n }) },
  { key: 'maxFps', group: 'video', core: true, def: '120', label: () => t('FPS máximos'), kind: 'range', min: 10, max: 260, step: 10, fmt: (n) => (n >= 260 ? t('Sin límite') : `${n} FPS`) },
  { key: 'enableVsync', group: 'video', label: () => t('VSync'), kind: 'bool' },
  { key: 'fullscreen', group: 'video', core: true, def: 'false', label: () => t('Pantalla completa'), kind: 'bool' },
  { key: 'guiScale', group: 'video', core: true, def: '0', label: () => t('Tamaño de la interfaz'), kind: 'range', min: 0, max: 6, step: 1, fmt: (n) => (n === 0 ? t('Automático') : String(n)) },
  // the file keeps -1…1 around the default 70
  { key: 'fov', group: 'video', core: true, def: '0.0', label: () => t('Campo de visión'), kind: 'float', min: 30, max: 110, step: 1, read: (v) => Math.round(70 + Number(v) * 40), write: (n) => num((n - 70) / 40), fmt: (n) => (n === 70 ? t('Normal') : n === 110 ? t('Quake Pro') : String(n)) },
  { key: 'gamma', group: 'video', core: true, def: '0.5', label: () => t('Brillo'), ...percent({ fmt: (n) => (n === 0 ? t('Oscuro') : n === 100 ? t('Brillante') : pct(n)) }) },
  { key: 'graphicsMode', group: 'video', label: () => t('Gráficos'), ...choice([['0', () => t('Rápidos')], ['1', () => t('Detallados')], ['2', () => t('Fabulosos')]]) },
  { key: 'fancyGraphics', group: 'video', label: () => t('Gráficos detallados'), kind: 'bool' },
  { key: 'renderClouds', group: 'video', label: () => t('Nubes'), ...choice([['"true"', () => t('Detalladas')], ['"fast"', () => t('Rápidas')], ['"false"', () => t('Desactivadas')], ['true', () => t('Detalladas')], ['fast', () => t('Rápidas')], ['false', () => t('Desactivadas')]]) },
  { key: 'particles', group: 'video', label: () => t('Partículas'), ...choice([['0', () => t('Todas')], ['1', () => t('Reducidas')], ['2', () => t('Mínimas')]]) },
  { key: 'ao', group: 'video', label: () => t('Iluminación suave'), kind: 'bool', alt: choice([['0', () => t('Desactivada')], ['1', () => t('Mínima')], ['2', () => t('Máxima')]]) },
  { key: 'entityShadows', group: 'video', label: () => t('Sombras de entidades'), kind: 'bool' },
  { key: 'bobView', group: 'video', core: true, def: 'true', label: () => t('Balanceo de la vista'), kind: 'bool' },
  { key: 'mipmapLevels', group: 'video', label: () => t('Niveles de mipmap'), kind: 'range', min: 0, max: 4, step: 1, fmt: (n) => (n === 0 ? t('Desactivado') : String(n)) },
  { key: 'biomeBlendRadius', group: 'video', label: () => t('Transición de biomas'), kind: 'range', min: 0, max: 7, step: 1, fmt: (n) => (n === 0 ? t('Desactivada') : `${2 * n + 1}x${2 * n + 1}`) },
  { key: 'entityDistanceScaling', group: 'video', label: () => t('Distancia de entidades'), kind: 'float', min: 50, max: 500, step: 25, scale: 100, fmt: pct },
  { key: 'attackIndicator', group: 'video', label: () => t('Indicador de ataque'), ...choice([['0', () => t('Desactivado')], ['1', () => t('Mira')], ['2', () => t('Barra de objetos')]]) },
  { key: 'showAutosaveIndicator', group: 'video', label: () => t('Indicador de autoguardado'), kind: 'bool' },
  // ---- sound
  { key: 'soundCategory_master', group: 'sound', core: true, def: '1.0', label: () => t('Volumen general'), ...percent() },
  { key: 'soundCategory_music', group: 'sound', core: true, def: '1.0', label: () => t('Música'), ...percent() },
  { key: 'soundCategory_record', group: 'sound', core: true, def: '1.0', label: () => t('Tocadiscos y bloques musicales'), ...percent() },
  { key: 'soundCategory_weather', group: 'sound', core: true, def: '1.0', label: () => t('Clima'), ...percent() },
  { key: 'soundCategory_block', group: 'sound', core: true, def: '1.0', label: () => t('Bloques'), ...percent() },
  { key: 'soundCategory_hostile', group: 'sound', core: true, def: '1.0', label: () => t('Criaturas hostiles'), ...percent() },
  { key: 'soundCategory_neutral', group: 'sound', core: true, def: '1.0', label: () => t('Criaturas pacíficas'), ...percent() },
  { key: 'soundCategory_player', group: 'sound', core: true, def: '1.0', label: () => t('Jugadores'), ...percent() },
  { key: 'soundCategory_ambient', group: 'sound', core: true, def: '1.0', label: () => t('Ambiente'), ...percent() },
  { key: 'soundCategory_voice', group: 'sound', label: () => t('Voz y narración'), ...percent() },
  { key: 'soundCategory_ui', group: 'sound', label: () => t('Interfaz'), ...percent() },
  { key: 'showSubtitles', group: 'sound', label: () => t('Subtítulos'), kind: 'bool' },
  { key: 'directionalAudio', group: 'sound', label: () => t('Audio direccional'), kind: 'bool' },
  // ---- controls (the keys are below them)
  // the game keeps half of the percentage it shows
  { key: 'mouseSensitivity', group: 'controls', core: true, def: '0.5', label: () => t('Sensibilidad del mouse'), kind: 'float', min: 0, max: 200, step: 1, read: (v) => Math.trunc(Number(v) * 200), write: (n) => String(n / 200), fmt: (n) => (n === 0 ? t('¡¡¡Zzz…!!!') : n === 200 ? t('¡¡¡A TODA VELOCIDAD!!!') : pct(n)) },
  { key: 'invertYMouse', group: 'controls', core: true, def: 'false', label: () => t('Invertir el mouse'), kind: 'bool' },
  { key: 'autoJump', group: 'controls', label: () => t('Salto automático'), kind: 'bool' },
  { key: 'toggleCrouch', group: 'controls', label: () => t('Agacharse: pulsar en vez de mantener'), kind: 'bool' },
  { key: 'toggleSprint', group: 'controls', label: () => t('Correr: pulsar en vez de mantener'), kind: 'bool' },
  { key: 'rawMouseInput', group: 'controls', label: () => t('Entrada directa del mouse'), kind: 'bool' },
  { key: 'discrete_mouse_scroll', group: 'controls', label: () => t('Desplazamiento por pasos'), kind: 'bool' },
  { key: 'mouseWheelSensitivity', group: 'controls', label: () => t('Sensibilidad de la rueda'), kind: 'float', min: 1, max: 1000, step: 1, scale: 100, fmt: (n) => (n / 100).toFixed(2) },
  // ---- chat
  { key: 'chatVisibility', group: 'chat', label: () => t('Chat'), ...choice([['0', () => t('Visible')], ['1', () => t('Solo comandos')], ['2', () => t('Oculto')]]) },
  { key: 'chatColors', group: 'chat', label: () => t('Colores'), kind: 'bool' },
  { key: 'chatLinks', group: 'chat', label: () => t('Enlaces'), kind: 'bool' },
  { key: 'chatLinksPrompt', group: 'chat', label: () => t('Preguntar antes de abrir enlaces'), kind: 'bool' },
  { key: 'chatOpacity', group: 'chat', label: () => t('Opacidad del texto'), ...percent({ min: 10 }) },
  { key: 'textBackgroundOpacity', group: 'chat', label: () => t('Opacidad del fondo'), ...percent() },
  { key: 'chatScale', group: 'chat', label: () => t('Tamaño del texto'), ...percent() },
  { key: 'chatLineSpacing', group: 'chat', label: () => t('Espacio entre líneas'), ...percent() },
  { key: 'chatWidth', group: 'chat', label: () => t('Ancho'), ...percent() },
  { key: 'chatHeightFocused', group: 'chat', label: () => t('Alto (abierto)'), ...percent() },
  { key: 'chatHeightUnfocused', group: 'chat', label: () => t('Alto (cerrado)'), ...percent() },
  { key: 'chatDelay', group: 'chat', label: () => t('Retraso del chat'), kind: 'float', min: 0, max: 600, step: 10, scale: 100, fmt: (n) => (n === 0 ? t('Ninguno') : `${(n / 100).toFixed(1)} s`) },
  { key: 'backgroundForChatOnly', group: 'chat', label: () => t('Fondo solo en el chat'), kind: 'bool' },
  { key: 'onlyShowSecureChat', group: 'chat', label: () => t('Solo chat seguro'), kind: 'bool' },
  { key: 'narrator', group: 'chat', label: () => t('Narrador'), ...choice([['0', () => t('Desactivado')], ['1', () => t('Todo')], ['2', () => t('Chat')], ['3', () => t('Sistema')]]) },
  // ---- accessibility
  { key: 'darkMojangStudiosBackground', group: 'access', label: () => t('Logo de carga monocromático'), kind: 'bool' },
  { key: 'hideLightningFlashes', group: 'access', label: () => t('Ocultar destellos de rayos'), kind: 'bool' },
  { key: 'highContrast', group: 'access', label: () => t('Alto contraste'), kind: 'bool' },
  { key: 'screenEffectScale', group: 'access', label: () => t('Efectos de distorsión'), ...percent() },
  { key: 'fovEffectScale', group: 'access', label: () => t('Efectos del campo de visión'), ...percent() },
  { key: 'darknessEffectScale', group: 'access', label: () => t('Pulsos de oscuridad'), ...percent() },
  { key: 'damageTiltStrength', group: 'access', label: () => t('Inclinación al recibir daño'), ...percent() },
  { key: 'glintSpeed', group: 'access', label: () => t('Velocidad del brillo'), ...percent() },
  { key: 'glintStrength', group: 'access', label: () => t('Intensidad del brillo'), ...percent() },
  { key: 'notificationDisplayTime', group: 'access', label: () => t('Duración de las notificaciones'), kind: 'float', min: 50, max: 1000, step: 50, scale: 100, fmt: (n) => `${(n / 100).toFixed(1)}x` },
  { key: 'hideSplashTexts', group: 'access', label: () => t('Ocultar los textos del menú'), kind: 'bool' },
  { key: 'reducedDebugInfo', group: 'access', label: () => t('Menos información en F3'), kind: 'bool' },
  { key: 'pauseOnLostFocus', group: 'access', label: () => t('Pausar al salir de la ventana'), kind: 'bool' },
  { key: 'advancedItemTooltips', group: 'access', label: () => t('Descripciones avanzadas (F3 + H)'), kind: 'bool' },
];

export const OPTION_BY_KEY = new Map(OPTIONS.map((o) => [o.key, o]));

// how an option is edited given what the file holds: a "true"/"false" one
// that a version keeps as a number (smooth lighting before 1.14) is a choice
export function editorOf(o, value) {
  if (o.kind === 'bool' && value !== undefined && !/^(true|false)$/.test(value)) return o.alt || null;
  if (o.kind === 'choice' && value !== undefined && !o.options.some(([v]) => v === value)) return null;
  return o;
}

export function readValue(o, value) {
  if (o.kind === 'bool') return value === 'true';
  if (o.kind === 'choice') return value;
  const n = o.read ? o.read(value) : Number(value) * (o.scale || 1);
  return Number.isFinite(n) ? Math.min(o.max, Math.max(o.min, Math.round(n / o.step) * o.step)) : o.min;
}

export function writeValue(o, v) {
  if (o.kind === 'bool') return String(Boolean(v));
  if (o.kind === 'choice') return v;
  if (o.write) return o.write(v);
  return o.kind === 'range' ? String(v) : num(v / (o.scale || 1));
}
