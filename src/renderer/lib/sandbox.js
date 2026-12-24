// The game sandbox (Ajustes → Privacidad, Opciones del perfil → Sandbox):
// on for everyone, and turned off only past a warning of what a malicious
// mod could do then.
import { t } from './i18n.js';
import { platform } from './api.js';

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
    `• ${t('Cifrar tus archivos para pedirte un rescate.')}`,
    `• ${t('Instalar programas que se abren solos, como keyloggers o mineros.')}`,
    `• ${t('Infectar tus otros perfiles y launchers.')}`,
    '',
    t('Ya pasó en 2023: fractureiser robó cuentas y contraseñas con mods de CurseForge infectados.'),
    '',
    name ? t('Hazlo solo si un mod no funciona aislado y confías por completo en él.') : t('Si un mod no funciona aislado, mejor desactívalo solo en ese perfil: Opciones del perfil → Sandbox.'),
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

export function permInfo(perm) {
  const all = {
    mic: {
      icon: 'mic',
      label: t('Micrófono'),
      desc: t('Para chats de voz. Simple Voice Chat y Plasmo Voice ya lo tienen.'),
      title: t('¿Permitir el micrófono en este perfil?'),
      risks: [
        t('Escuchar y grabar lo que se dice cerca de tu PC, también con el juego minimizado.'),
        t('Enviar esas grabaciones por internet sin que lo notes.'),
        t('Captar conversaciones privadas, direcciones o contraseñas dichas en voz alta.'),
        t('Grabar lo que dices en tus llamadas (Discord, WhatsApp, Teams).'),
      ],
    },
    camera: {
      icon: 'camera',
      label: t('Cámara web'),
      desc: t('Para mods que muestran tu cámara en el juego. Ningún mod la necesita para jugar.'),
      title: t('¿Permitir la cámara en este perfil?'),
      risks: [
        t('Encender tu cámara y grabarte sin avisarte, a veces sin que se prenda la luz.'),
        t('Enviar esas imágenes a internet: pueden usarse para extorsionarte o acosarte.'),
        t('Ver tu cara, tu casa y quién está contigo.'),
        t('Saber la marca, el modelo y el número de serie de tu cámara.'),
      ],
    },
    usb: {
      icon: 'usb',
      label: t('Dispositivos USB'),
      desc: t('Para mods que controlan luces RGB, mandos especiales, Arduino u otros aparatos USB.'),
      title: t('¿Permitir los dispositivos USB en este perfil?'),
      risks: [
        t('Controlar lo que tengas conectado: teclados, mandos, teléfonos, memorias, llaves de seguridad o billeteras físicas.'),
        t('Cambiar su configuración o firmware, o registrar lo que escribes.'),
        t('Ver el nombre, el fabricante y el número de serie de cada dispositivo que conectes.'),
      ],
    },
    disks: {
      icon: 'drive',
      label: t('Discos'),
      desc: t('Para licencias o anticheats que leen el número de serie de tus discos. No da acceso a tus archivos.'),
      title: t('¿Permitir ver los discos en este perfil?'),
      risks: [
        t('Ver el modelo y número de serie de tus discos y memorias USB.'),
        t('Rastrearte aunque cambies de cuenta, o banearte "por hardware".'),
        t('Saber qué particiones tienes, también las cifradas.'),
        t('Tus archivos siguen protegidos.'),
      ],
    },
    screen: {
      icon: 'monitor',
      label: t('Pantalla y portapapeles'),
      desc: t('Para mods que capturan la pantalla o usan el portapapeles fuera del juego. Copiar y pegar en el juego funciona sin esto.'),
      title: t('¿Permitir la pantalla y el portapapeles en este perfil?'),
      risks: [
        t('Leer lo que copias aunque no estés en el juego: contraseñas, códigos de verificación.'),
        t('Cambiar lo que copiaste, como la dirección de una billetera por la suya.'),
        t('Capturar la pantalla completa y tus otras ventanas: el banco, tus chats, tu correo.'),
        t('Escribir en otras ventanas como si fueras tú.'),
      ],
    },
    identity: {
      icon: 'id',
      label: t('Identidad del equipo'),
      desc: t('Para mods que piden la identidad del equipo (algunas licencias o anticheats).'),
      title: t('¿Permitir la identidad del equipo en este perfil?'),
      risks: [
        t('Ver el modelo y número de serie de tu PC y tu dirección MAC.'),
        t('Leer el ID de tu equipo, tu nombre de usuario y los demás usuarios del sistema.'),
        t('Identificar tu PC para seguirte entre cuentas y servidores, o banearte "por hardware".'),
      ],
    },
  };
  return all[perm] || { icon: 'shield', label: perm, desc: '', title: perm, risks: [] };
}

// Asks before giving a profile one of them: what a malicious mod could do
// with it. mods: the names of the mods that asked for it (if any)
export function confirmPermOn(app, perm, { name, mods = [] } = {}) {
  const info = permInfo(perm);
  const lines = [
    mods.length ? t('Lo usa: {mods}.', { mods: mods.join(', ') }) : null,
    mods.length ? '' : null,
    t('Podrán usarlo todos los mods de "{name}". Uno malicioso podría:', { name }),
    '',
    ...info.risks.map((r) => `• ${r}`),
    '',
    t('Permítelo solo si confías en todos los mods de este perfil. Se quita en Opciones del perfil → Sandbox.'),
  ].filter((x) => x !== null);
  return app.confirm({
    title: info.title,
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
  games: () => (platform === 'win32' ? t('Entra a servidores y LAN, y frena a la mayoría de los mods que envían datos a una web, no a uno hecho para saltárselo. La primera vez, Windows pide permiso de administrador.') : t('Entra a servidores y LAN, y frena a la mayoría de los mods que envían datos a una web, no a uno hecho para saltárselo. Necesita Linux 6.7+ y Python 3.')),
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
