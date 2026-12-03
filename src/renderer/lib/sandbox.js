// The game sandbox (Ajustes → Privacidad, Opciones del perfil → Al iniciar):
// on for everyone, and turned off only past a warning of what a malicious
// mod could do then.
import { t } from './i18n.js';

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
    `• ${t('Instalar programas que se abren solos con el PC, como keyloggers o mineros de criptomonedas.')}`,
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
