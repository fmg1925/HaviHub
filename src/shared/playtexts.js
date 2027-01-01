// What is said before and after a game: the permissions a mod asks for, the
// mods to look at, the sites a game wants, why it could not start. One place
// for the window (src/renderer) and the terminal (src/cli), each with its own
// t: a warning must not say less in one than in the other.

// what a profile's game may use besides (src/main/modperms.js)
function permTexts(t, perm) {
  const all = {
    mic: {
      label: t('Micrófono'),
      title: t('¿Permitir el micrófono en este perfil?'),
      risks: [
        t('Escuchar y grabar lo que se dice cerca de tu PC, también con el juego minimizado.'),
        t('Enviar esas grabaciones por internet sin que lo notes.'),
        t('Captar conversaciones privadas, direcciones o contraseñas dichas en voz alta.'),
        t('Grabar lo que dices en tus llamadas (Discord, WhatsApp, Teams).'),
      ],
    },
    camera: {
      label: t('Cámara web'),
      title: t('¿Permitir la cámara en este perfil?'),
      risks: [
        t('Encender tu cámara y grabarte sin avisarte, a veces sin que se prenda la luz.'),
        t('Enviar esas imágenes a internet: pueden usarse para extorsionarte o acosarte.'),
        t('Ver tu cara, tu casa y quién está contigo.'),
        t('Saber la marca, el modelo y el número de serie de tu cámara.'),
      ],
    },
    usb: {
      label: t('Dispositivos USB'),
      title: t('¿Permitir los dispositivos USB en este perfil?'),
      risks: [
        t('Controlar lo que tengas conectado: teclados, controles, teléfonos, memorias USB, llaves de seguridad o billeteras físicas.'),
        t('Cambiar cómo funcionan esos aparatos, o registrar lo que escribes.'),
        t('Ver el nombre, el fabricante y el número de serie de cada dispositivo que conectes.'),
      ],
    },
    disks: {
      label: t('Discos'),
      title: t('¿Permitir ver los discos en este perfil?'),
      risks: [
        t('Ver el modelo y número de serie de tus discos y memorias USB.'),
        t('Rastrearte aunque cambies de cuenta, o banearte "por hardware".'),
        t('Saber cómo está dividido tu disco, también las partes cifradas.'),
        t('Tus archivos siguen protegidos.'),
      ],
    },
    screen: {
      label: t('Pantalla y portapapeles'),
      title: t('¿Permitir la pantalla y el portapapeles en este perfil?'),
      risks: [
        t('Leer lo que copias aunque no estés en el juego: contraseñas, códigos de verificación.'),
        t('Cambiar lo que copiaste, como la dirección de una billetera por la suya.'),
        t('Capturar la pantalla completa y tus otras ventanas: el banco, tus chats, tu correo.'),
        t('Escribir en otras ventanas como si fueras tú.'),
      ],
    },
    identity: {
      label: t('Identidad del PC'),
      title: t('¿Permitir la identidad del PC en este perfil?'),
      risks: [
        t('Ver el modelo y número de serie de tu PC y el número de tu tarjeta de red (MAC).'),
        t('Leer el número que identifica a tu PC, tu nombre de usuario y los demás usuarios del PC.'),
        t('Identificar tu PC para seguirte entre cuentas y servidores, o banearte "por hardware".'),
      ],
    },
  };
  return all[perm] || { label: perm, title: perm, risks: [] };
}

// mods that want one of them, blocked now: whether to look at giving it
function permAsk(t, perm, { name, mods }) {
  const { label } = permTexts(t, perm);
  return {
    title: mods.length === 1 ? t('{mod} necesita: {perm}', { mod: mods[0], perm: label }) : t('{n} mods necesitan: {perm}', { n: mods.length, perm: label }),
    lines: [t('En "{name}", {mods} quiere usar algo bloqueado: {perm}. Sin permiso, esa parte del mod no funciona.', { name, mods: mods.join(', '), perm: label }), '', t('No es un mod verificado. Antes de permitirlo verás los riesgos.')],
  };
}

// and what a malicious mod could do with it
function permRisk(t, perm, { name, mods = [] }) {
  const { title, risks } = permTexts(t, perm);
  return {
    title,
    lines: [
      ...(mods.length ? [t('Lo usa: {mods}.', { mods: mods.join(', ') }), ''] : []),
      t('Podrán usarlo todos los mods de "{name}". Uno malicioso podría:', { name }),
      '',
      ...risks.map((r) => `• ${r}`),
      '',
      t('Permítelo solo si confías en todos los mods de este perfil. Se quita en Opciones del perfil → Aislamiento.'),
    ],
  };
}

// what the checks of a profile's mods find (src/main/jarinfo.js gives only the sign's id)
const signTexts = (t) => ({
  netload: t('Descarga código de internet y lo ejecuta'),
  memload: t('Trae código escondido y lo usa'),
  webhook: t('Envía datos a un chat de Discord o Telegram (webhook)'),
  stealer: t('Busca contraseñas, cookies, billeteras de criptomonedas o las cuentas de otros launchers'),
  startup: t('Se abre solo al encender el PC'),
  miner: t('Mina criptomonedas'),
  session: t('Usa la sesión de tu cuenta y la red'),
  exec: t('Puede iniciar otros programas'),
  native: t('Trae código que no es de Java (nativo)'),
  attach: t('Puede cambiar el código de Java mientras juegas'),
  obfuscated: t('Su código está hecho para que no se entienda'),
  blob: t('Trae muchos datos que no se pueden leer a simple vista'),
  unreadable: t('No se pudo leer entero'),
});

// mods to look at before playing (src/main/security.js), in the order they are
// shown. answered: false when the platforms could not be asked about them
const modCheckTexts = (t, { answered = true } = {}) => ({
  changed: { title: t('Cambiaron después de instalarlos'), hint: t('Alguien o algo cambió estos archivos. Si no fuiste tú, puede ser un virus: vuelve atrás en el historial o reinstálalos.') },
  mismatch: { title: t('No son el archivo que dicen ser'), hint: t('Según el perfil, vienen de Modrinth o CurseForge, pero el archivo es otro. Si no los cambiaste tú, reinstálalos.') },
  since: { title: t('Distintos de la última vez que jugaste'), hint: t('Mismo nombre, otro contenido. Si los cambiaste tú, puedes jugar.') },
  suspicious: {
    title: t('Con señales de malware o sin poder leerlos'),
    hint: answered
      ? t('No están en Modrinth ni en CurseForge y su código parece malware o no se pudo leer entero. Si no sabes de dónde salieron, no juegues.')
      : t('Ahora no se pudo comprobar si están en Modrinth o CurseForge, y su código parece malware o no se pudo leer entero. Si no sabes de dónde salieron, no juegues.'),
  },
  session: {
    title: t('Usan tu sesión de Minecraft'),
    hint: t('No están en Modrinth ni en CurseForge. Algunos mods la necesitan, pero uno malicioso podría entrar a servidores como tú o cambiar tu nombre y tu skin. No da acceso a tu contraseña.'),
    after: t('Si crees que un mod la robó, quítalo. Esa sesión deja de servir sola en un día como máximo.'),
  },
});

// a game that never got to start: why, from the engine's own words (src/main/prism/launch.js)
function failedText(t, name, why) {
  const kind = why && why.kind;
  if (kind === 'incompatible') return t('{name} no se pudo iniciar: necesita Java {list} y usa Java {have}.', { name, list: why.accepted.join(', '), have: why.have });
  if (kind === 'missing' && why.again) return t('A la Java de {name} le faltaban archivos, así que la quité. Presiona Jugar otra vez y se descarga de nuevo.', { name });
  if (kind === 'missing') return t('{name} no se pudo iniciar: la Java elegida ya no está.', { name });
  if (kind === 'forgeFiles') return t('Forge tuvo que preparar {name} la primera vez. Ya está: presiona Jugar otra vez.', { name });
  if (kind === 'vmOption') {
    if (why.removed && why.removed.length) return t('Java {have} no acepta {options}, así que lo quité de los argumentos de {name}. Presiona Jugar otra vez.', { name, have: why.have, options: why.removed.join(', ') });
    if (why.own) return t('{name} no se pudo iniciar: Java {have} no acepta {option}. Quítalo de los argumentos de Java del perfil.', { name, have: why.have, option: why.option });
    return t('{name} no se pudo iniciar: Java {have} no acepta {option}. Quítalo de los argumentos en Ajustes → Java y memoria.', { name, have: why.have, option: why.option });
  }
  return t('{name} no se pudo iniciar.', { name });
}

module.exports = { permTexts, permAsk, permRisk, signTexts, modCheckTexts, failedText };
