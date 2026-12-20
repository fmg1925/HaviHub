// Havi Hub opened again while it is already open (a click on its icon, the
// menu entry, the command). The copy that is open asks what to do: keep using
// it (the window comes to the front) or close it and start a new one. A launch
// that carries something to do (a shortcut's game, a .mrpack) is not asked
// about: it goes to the open copy, see launch-args.js and open-pack.js.
// "Close and start a new one" starts the program again once this copy has quit
// (app.relaunch), and quits the way the tray's "Salir" does: asking first while
// something is downloading or installing. The new copy is started only when this
// one really quits: if that question is answered with "no", nothing is left
// waiting. Games stay open (they are detached).
const { app, dialog } = require('electron');
const tray = require('./tray');
const state = require('./state');
const { selfCommand } = require('./system');

let asking = false;
let startNewOnQuit = false;

function texts(es) {
  return es
    ? { message: 'Havi Hub ya está abierto.', detail: '¿Quieres cerrar el que está abierto e iniciar uno nuevo?', replace: 'Cerrar y abrir uno nuevo', stay: 'Seguir con el abierto' }
    : { message: 'Havi Hub is already open.', detail: 'Do you want to close the open one and start a new one?', replace: 'Close and open a new one', stay: 'Keep the open one' };
}

// true: close this copy and start a new one
async function askReplace(es) {
  // tests answer for the person (the native box can't be clicked)
  if (process.env.HAVIHUB_SECOND_ANSWER) return process.env.HAVIHUB_SECOND_ANSWER === 'replace';
  const t = texts(es);
  const opts = { type: 'question', title: 'Havi Hub', message: t.message, detail: t.detail, buttons: [t.replace, t.stay], defaultId: 1, cancelId: 1, noLink: true };
  const win = state.win;
  const r = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

// io: what it uses, replaced in tests
async function handleSecondLaunch(io = {}) {
  const { show = tray.showWindow, ask = askReplace, spanish = tray.uiSpanish, quit = tray.quitApp } = io;
  if (asking) return 'busy';
  asking = true;
  try {
    show(); // the window first: the question is about the copy the person sees
    if (!(await ask(spanish()))) return 'stay';
    startNewOnQuit = true;
    // a quit that never comes (the question about tasks left unanswered) leaves nothing waiting
    setTimeout(cancelNewOnQuit, 10 * 60 * 1000).unref();
    quit();
    return 'replace';
  } finally {
    asking = false;
  }
}

// the quit was called off (the question about running tasks was answered "no")
function cancelNewOnQuit() {
  startNewOnQuit = false;
}

// 'before-quit': this copy is going, the new one starts after it
function onQuit() {
  if (!startNewOnQuit) return;
  startNewOnQuit = false;
  const { exe, preArgs } = selfCommand();
  app.relaunch({ execPath: exe, args: preArgs });
}

module.exports = { handleSecondLaunch, cancelNewOnQuit, onQuit, texts };
