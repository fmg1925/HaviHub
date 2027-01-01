// The game sandbox (Ajustes → Privacidad, Opciones del perfil → Sandbox):
// on for everyone, and turned off only past a warning of what a malicious
// mod could do then.
import { t } from './i18n.js';
import { platform } from './api.js';
import { permTexts, permRisk } from '../../shared/playtexts.js';

// on unless the person turned it off past the warning (as src/main/sandbox.js settingsOf)
export function sandboxOn(sb) {
  return !(sb && sb.enabled === false && sb.optedOut === true);
}

// Asks before a game runs without the sandbox: for every profile, or for one (name)
export function confirmSandboxOff(app, name) {
  const lines = [
    name ? t('Los mods de "{name}" tendrán acceso a todo tu PC. Uno malicioso podría:', { name }) : t('Los mods de todos tus perfiles tendrán acceso a todo tu PC. Uno malicioso podría:'),
    '',
    `• ${t('Robar tus cuentas de Minecraft y de Microsoft.')}`,
    `• ${t('Leer las contraseñas y sesiones de tu navegador: correo, redes, bancos.')}`,
    `• ${t('Robar tus cuentas de Discord, Steam y otras apps.')}`,
    `• ${t('Vaciar tus billeteras de criptomonedas.')}`,
    `• ${t('Ver, cambiar o borrar tus archivos, fotos y mundos.')}`,
    `• ${t('Bloquear tus archivos y pedirte dinero para devolverlos.')}`,
    `• ${t('Instalar programas que se abren solos, para espiar lo que escribes o minar criptomonedas.')}`,
    `• ${t('Infectar tus otros perfiles y launchers.')}`,
    '',
    t('Ya pasó en 2023: fractureiser robó cuentas y contraseñas con mods de CurseForge infectados.'),
    '',
    name ? t('Hazlo solo si un mod no funciona aislado y confías por completo en él.') : t('Si un mod no funciona aislado, mejor desactívalo solo en ese perfil: Opciones del perfil → Aislamiento.'),
  ];
  return app.confirm({
    title: name ? t('¿Abrir este perfil sin aislamiento?') : t('¿Desactivar el aislamiento del juego?'),
    message: lines.join('\n'),
    confirmLabel: t('Desactivar de todas formas'),
    cancelLabel: t('Mantenerlo activado'),
    danger: true,
    width: 540,
  });
}

// ------------------------------------------------------------ permissions
// What a profile's game may use besides (src/main/modperms.js): each one is
// given to one profile at a time, past a warning of its own risks.
export const PERM_ORDER = ['mic', 'camera', 'usb', 'disks', 'screen', 'identity'];

// (their names and risks: shared with the terminal)
const PERM_LOOK = {
  mic: { icon: 'mic', desc: () => t('Para chats de voz. Simple Voice Chat y Plasmo Voice ya lo tienen.') },
  camera: { icon: 'camera', desc: () => t('Para mods que muestran tu cámara en el juego. Ningún mod la necesita para jugar.') },
  usb: { icon: 'usb', desc: () => t('Para mods que usan luces RGB, controles especiales, Arduino u otros aparatos USB.') },
  disks: { icon: 'drive', desc: () => t('Para licencias o anticheats que leen el número de serie de tus discos. No da acceso a tus archivos.') },
  screen: { icon: 'monitor', desc: () => t('Para mods que capturan la pantalla o usan el portapapeles fuera del juego. Copiar y pegar en el juego funciona sin esto.') },
  identity: { icon: 'id', desc: () => t('Para mods que piden la identidad del PC (algunas licencias o anticheats).') },
};
export function permInfo(perm) {
  const look = PERM_LOOK[perm];
  return { ...permTexts(t, perm), icon: look ? look.icon : 'shield', desc: look ? look.desc() : '' };
}

// Asks before giving a profile one of them: what a malicious mod could do
// with it. mods: the names of the mods that asked for it (if any)
export function confirmPermOn(app, perm, about) {
  const { title, lines } = permRisk(t, perm, about);
  return app.confirm({
    title,
    message: lines.join('\n'),
    confirmLabel: t('Permitir de todas formas'),
    cancelLabel: t('Mantenerlo bloqueado'),
    danger: true,
    width: 540,
  });
}

// The game's network (src/main/sandbox.js): everything, servers and LAN
// without web pages (Linux), or none; the general one, and a profile's own
export const NET_LABEL = {
  all: () => t('Internet completo'),
  games: () => t('Solo servidores y LAN, sin páginas web'),
  none: () => t('Sin red'),
};
export const NET_HINTS = {
  all: () => t('Se conecta a lo que quiera, como sin aislamiento.'),
  games: () => (platform === 'win32' ? t('Entra a servidores y LAN. Frena a casi todos los mods que envían datos a una web, aunque no a uno hecho para saltárselo. La primera vez, Windows pide permiso de administrador.') : t('Entra a servidores y LAN, y frena a la mayoría de los mods que envían datos a una web, no a uno hecho para saltárselo. Necesita Linux 6.7+ y Python 3.')),
  none: () => t('Sin internet: no podrás entrar a servidores ni ver skins.'),
};
const NET_MODES = ['all', 'games', 'none'];
// (a setting from before the network modes: on or off)
export function globalNetMode(sb) {
  const s = sb || {};
  return NET_MODES.includes(s.networkMode) ? s.networkMode : s.network === false ? 'none' : 'all';
}
// a profile's own network, or null (it uses the general one)
export function profileNetMode(sb, id) {
  const own = sb && sb.netProfile && typeof sb.netProfile === 'object' ? sb.netProfile[id] : null;
  return NET_MODES.includes(own) ? own : null;
}
export function netModeOf(sb, id) {
  return profileNetMode(sb, id) || globalNetMode(sb);
}
