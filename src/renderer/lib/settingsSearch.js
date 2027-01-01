// The search box of Ajustes: every setting of the page (settings-index.js), found
// by its name, by what it is under, by what it says of itself or by what people
// call it. → [{ section, title, name, score }], the best first
import INDEX from './settings-index.js';
import { t } from './i18n.js';

// other words for the same, in the three languages
const ALSO = {
  'Memoria asignada': 'ram gb mb',
  'Tamaño de la interfaz': 'zoom letra grande pequeña texto font size',
  'Temas predefinidos': 'oscuro claro color dark light tema apariencia theme',
  'Paleta de colores': 'personalizar tema color',
  'Reducir animaciones': 'epilepsia movimiento motion',
  'Aislar el juego del resto del PC': 'sandbox seguridad virus permisos security',
  'Idioma de Havi Hub': 'language lenguaje español english português',
  'Idioma del juego para perfiles nuevos': 'language lenguaje',
  'Al cerrar con la X, dejar Havi Hub abierto junto al reloj': 'segundo plano minimizar tray background',
  'Al iniciar el juego': 'minimizar ocultar cerrar bandeja',
  'Avisarme de las versiones nuevas': 'actualizar actualización update',
  'Actualizar el motor automáticamente': 'prism update actualización',
  'Variables de entorno': 'nvidia env',
  'Usar la tarjeta de video dedicada': 'nvidia tarjeta gráfica fps',
  'Teclas': 'controles atajos keybinds shortcuts hotkeys',
  'Dejar que los mods guarden y abran archivos': 'flashback replay guardar video videos',
  'Tu actividad en Discord (Rich Presence)': 'actividad estado',
  'Campo de visión (FOV)': 'fov vision',
  'Argumentos de Java para todos los perfiles': 'jvm java',
  'Información de diagnóstico': 'error reporte registros logs bug',
};
const LINUX = new Set(['Rendimiento (Linux)', 'Menú de aplicaciones']);

const plain = (x) =>
  String(x || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

// pages: the sections themselves, [id, name]
export function searchSettings(typed, { pages = [], platform = '' } = {}) {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const [section, name] of pages) if (words.every((w) => plain(name).includes(w))) out.push({ section, title: '', name, score: 4 });
  for (const [section, title, name, about] of INDEX) {
    if (platform !== 'linux' && (LINUX.has(title) || LINUX.has(name))) continue;
    const own = plain(t(name));
    const rest = `${plain(ALSO[name])} ${title ? plain(t(title)) : ''} ${about ? plain(t(about)) : ''}`;
    if (!words.every((w) => own.includes(w) || rest.includes(w))) continue;
    const inName = words.filter((w) => own.includes(w)).length;
    const also = words.some((w) => plain(ALSO[name]).includes(w));
    out.push({ section, title: title && t(title), name: t(name), score: own.startsWith(words[0]) ? 6 : inName === words.length ? 5 : inName ? 3 : also ? 3.5 : 1 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12);
}
