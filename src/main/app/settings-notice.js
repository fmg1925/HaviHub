// Havi Hub's own settings (config.json) when they can't be read, or were
// damaged: said in the system's own box, since the page needs them to open.
const { dialog } = require('electron');
const state = require('./state');
const tray = require('./tray');

const TEXTS = {
  es: {
    unreadable: 'No se pudieron leer los ajustes de Havi Hub',
    unreadableDetail: (file, why) => `Otro programa puede estar usando el archivo, o el disco falla. No se cambió nada: cierra lo que lo use y abre Havi Hub otra vez.\n\n${file}\n${why}`,
    recovered: 'El archivo de ajustes de Havi Hub estaba dañado',
    file: 'Se recuperó lo que decía. Si algo no está como lo dejaste, cámbialo en Ajustes.',
    backup: 'Se usó la copia de la vez anterior: el último cambio puede faltar.',
    nothing: 'No se pudo recuperar: empieza con los ajustes de siempre. Tus perfiles y mundos siguen en su carpeta; si la habías cambiado de lugar, elígela otra vez en Ajustes.',
    aside: (p) => `El archivo dañado quedó en:\n${p}`,
  },
  en: {
    unreadable: "Havi Hub's settings couldn't be read",
    unreadableDetail: (file, why) => `Another program may be using the file, or the disk is failing. Nothing was changed: close whatever is using it and open Havi Hub again.\n\n${file}\n${why}`,
    recovered: "Havi Hub's settings file was damaged",
    file: "What it said was recovered. If something isn't how you left it, change it in Settings.",
    backup: 'The copy from the time before was used: your last change may be missing.',
    nothing: "It couldn't be recovered: Havi Hub starts with its usual settings. Your profiles and worlds are still in their folder; if you had moved it, choose it again in Settings.",
    aside: (p) => `The damaged file was left in:\n${p}`,
  },
};

// they can't be read at all: { title, detail }
function unreadableText(es, file, error) {
  const t = es ? TEXTS.es : TEXTS.en;
  return { title: t.unreadable, detail: t.unreadableDetail(file, String((error && error.message) || error)) };
}

// recovered: { from: 'file' | 'backup' | '', aside } (appconfig.js)
function recoveredText(es, { from, aside }) {
  const t = es ? TEXTS.es : TEXTS.en;
  return { title: t.recovered, detail: [t[from] || t.nothing, aside ? t.aside(aside) : ''].filter(Boolean).join('\n\n') };
}

function showUnreadable(file, error) {
  const { title, detail } = unreadableText(tray.uiSpanish(), file, error);
  dialog.showErrorBox(title, detail);
}

async function showRecovered(recovered) {
  const { title, detail } = recoveredText(tray.uiSpanish(), recovered);
  const opts = { type: 'warning', title: 'Havi Hub', message: title, detail, buttons: ['OK'], noLink: true };
  const win = state.win && !state.win.isDestroyed() ? state.win : null;
  await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
}

// The window waits for a terminal that is in the middle of something (desk.js
// takeOver): said, with a way to leave it. over: aborted when the wait ends
async function showWaiting(es, over, quit) {
  await dialog.showMessageBox({
    type: 'info',
    title: 'Havi Hub',
    message: es ? 'La terminal está terminando algo…' : 'The terminal is finishing something…',
    detail: es ? 'Havi Hub se abre en cuanto acabe.' : 'Havi Hub opens as soon as it is done.',
    buttons: [es ? 'Salir' : 'Quit'],
    noLink: true,
    signal: over,
  });
  if (!over.aborted) quit();
}

module.exports = { showWaiting, showUnreadable, showRecovered, unreadableText, recoveredText };
