// What can be asked for in the terminal. arg: what goes after the name.
const { t } = require('./text');

const COMMANDS = [
  { name: 'profile', arg: 'profile', summary: () => t('Elige un perfil, o los lista') },
  { name: 'mods', arg: null, summary: () => t('Los mods del perfil') },
  { name: 'updatemods', arg: null, summary: () => t('Actualiza los mods del perfil') },
  { name: 'play', arg: 'profile', summary: () => t('Abre el juego') },
  { name: 'stop', arg: 'profile', summary: () => t('Cierra el juego') },
  { name: 'logs', arg: 'profile', summary: () => t('La consola del juego, en vivo') },
  { name: 'help', arg: null, summary: () => t('Esta lista') },
  { name: 'exit', arg: null, shellOnly: true, summary: () => t('Salir') },
];

module.exports = { COMMANDS };
