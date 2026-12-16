// The game sandbox (Ajustes → Privacidad, Opciones del perfil → Al iniciar):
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
    name ? t('Los mods de "{name}" tendrán el mismo acceso que tú a todo tu PC. Un mod, modpack o shader malicioso podría:', { name }) : t('Los mods de todos tus perfiles tendrán el mismo acceso que tú a todo tu PC. Un mod, modpack o shader malicioso podría:'),
    '',
    `• ${t('Robar tus cuentas de Minecraft y de Microsoft guardadas en Havi Hub y en otros launchers.')}`,
    `• ${t('Leer las contraseñas, cookies y sesiones abiertas de tus navegadores (correo, redes sociales, bancos).')}`,
    `• ${t('Robar tus cuentas de Discord, Steam y otras apps.')}`,
    `• ${t('Vaciar billeteras de criptomonedas y llevarse tus claves y documentos.')}`,
    `• ${t('Ver, cambiar o borrar tus archivos, fotos y los mundos de tus otros perfiles.')}`,
    `• ${t('Cifrar tus archivos para pedirte un rescate.')}`,
    `• ${t('Instalar programas que se abren solos con el equipo, como keyloggers o mineros de criptomonedas.')}`,
    `• ${t('Infectar tus otros perfiles y launchers, para seguir ahí aunque borres el mod.')}`,
    '',
    t('Ya ha pasado: en 2023, mods infectados con fractureiser se propagaron así por CurseForge y robaron cuentas y contraseñas.'),
    '',
    name ? t('Desactívalo solo si un mod de este perfil no funciona aislado y viene de una fuente en la que confías por completo.') : t('Desactívalo solo si sabes lo que haces. Si un mod no funciona aislado, es mejor desactivarlo solo para ese perfil, en Opciones del perfil → Al iniciar.'),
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
      desc: t('Para mods de chat de voz. Los verificados (Simple Voice Chat, Plasmo Voice) lo tienen siempre, sin que hagas nada.'),
      title: t('¿Permitir el micrófono en este perfil?'),
      risks: [
        t('Escuchar y grabar todo lo que se dice cerca de tu PC, también con el juego minimizado o en segundo plano.'),
        t('Enviar esas grabaciones a cualquier servidor de internet sin que lo notes.'),
        t('Captar conversaciones privadas, nombres, direcciones o contraseñas dichas en voz alta.'),
        t('Grabar lo que se oye en tus llamadas (Discord, WhatsApp, Teams) si usas el micrófono para ellas.'),
      ],
    },
    camera: {
      icon: 'camera',
      label: t('Cámara web'),
      desc: t('Para mods que muestran tu cámara en el juego. Ningún mod la necesita para jugar.'),
      title: t('¿Permitir la cámara en este perfil?'),
      risks: [
        t('Encender tu cámara y sacar fotos o grabar video sin avisarte (en algunas cámaras, sin que se prenda la luz).'),
        t('Enviar esas imágenes a internet: pueden usarse para extorsionarte o acosarte.'),
        t('Ver tu cara, tu casa, quién está contigo y a qué hora estás frente a la computadora.'),
        t('Saber la marca, el modelo y el número de serie de tu cámara.'),
      ],
    },
    usb: {
      icon: 'usb',
      label: t('Dispositivos USB'),
      desc: t('Para mods que controlan luces RGB, mandos especiales, Arduino u otros aparatos conectados por USB.'),
      title: t('¿Permitir los dispositivos USB en este perfil?'),
      risks: [
        t('Hablar directamente con lo que tengas conectado: teclados, ratones, mandos, teléfonos, memorias, llaves de seguridad y billeteras de criptomonedas físicas.'),
        t('Enviarles órdenes: cambiar su configuración o su firmware, o registrar lo que escribes en un teclado programable.'),
        t('Ver el nombre, el fabricante y el número de serie de cada dispositivo que conectes.'),
      ],
    },
    disks: {
      icon: 'drive',
      label: t('Discos'),
      desc: t('Para mods que leen el modelo o el número de serie de tus discos (por ejemplo, para una licencia o un anticheat). No da acceso a tus archivos.'),
      title: t('¿Permitir ver los discos en este perfil?'),
      risks: [
        t('Ver el modelo, la marca, el tamaño y el número de serie de tus discos duros, SSD y memorias USB.'),
        t('Usar esos números de serie como huella de tu PC: rastrearte aunque cambies de cuenta, o banearte "por hardware".'),
        t('Saber qué particiones tienes (también las cifradas), cómo se llaman y dónde están montadas.'),
        t('Tus archivos siguen protegidos: el juego solo ve las carpetas que permitas en Ajustes → Privacidad.'),
      ],
    },
    screen: {
      icon: 'monitor',
      label: t('Pantalla y portapapeles'),
      desc: t('Para mods que capturan la pantalla o usan el portapapeles con el juego en segundo plano. Copiar y pegar dentro del juego funciona sin esto.'),
      title: t('¿Permitir la pantalla y el portapapeles en este perfil?'),
      risks: [
        t('Leer lo que copias aunque el juego no esté al frente: contraseñas, códigos de verificación, direcciones de billeteras.'),
        t('Cambiar lo que copiaste, por ejemplo reemplazar la dirección de una billetera de criptomonedas por la suya.'),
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
        t('Ver el modelo y el número de serie de tu PC y de su placa base, y la dirección MAC de tus tarjetas de red.'),
        t('Leer el ID de tu equipo, tu nombre de usuario y los demás usuarios del sistema.'),
        t('Armar una huella única de tu PC para seguirte entre cuentas y servidores, o banearte "por hardware".'),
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
    t('Todos los mods de "{name}" podrán usarlo, no solo el que lo necesita. Un mod malicioso podría:', { name }),
    '',
    ...info.risks.map((r) => `• ${r}`),
    '',
    t('Permítelo solo si confías por completo en todos los mods de este perfil y en de dónde los bajaste. Puedes quitarlo cuando quieras en Opciones del perfil → Al iniciar.'),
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
  games: () => (platform === 'win32' ? t('Servidores y LAN sí, páginas web no: ningún mod puede enviar tus datos a una web. Usa el Firewall de Windows: la primera vez, Windows pide permiso de administrador.') : t('Servidores y LAN sí, páginas web no: ningún mod puede enviar tus datos a una web. Necesita Linux 6.7+ y Python 3.')),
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
