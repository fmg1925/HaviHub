// Ajustes → Launcher → Al iniciar el juego → Se cierra (src/main/app/away.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let quits = 0;
const realLoad = Module._load;
Module._load = function load(req, parent, ...rest) {
  if (req === 'electron') return { app: { quit: () => quits++ } };
  if (parent && /away\.js$/.test(parent.filename)) {
    if (req === './tray') return {};
    if (req === './window') return {};
  }
  return realLoad.call(this, req, parent, ...rest);
};
const state = require('../src/main/app/state');
const away = require('../src/main/app/away');
Module._load = realLoad;

function open(tasks) {
  quits = 0;
  const launcher = { starting: new Set(), running: new Map([['a', { hidden: true, preparing: false }]]) };
  launcher.isRunning = (id) => launcher.running.has(id) || launcher.starting.has(id);
  state.config = { get: () => ({ closeOnLaunch: true }) };
  state.services = { launcher, tasks: { running: () => tasks } };
  away.expect('a');
  away.onRunning({ id: 'a', running: true, preparing: false });
  return launcher;
}
const settle = async (t, ms) => {
  await Promise.resolve();
  t.mock.timers.tick(ms);
};

test('with nothing else going on, it closes once the game is there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  open([]);
  await settle(t, 1600);
  assert.equal(quits, 1);
});

test('it waits for what is being installed, and for another profile that is starting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tasks = [{ title: 'Instalando modpack' }];
  const launcher = open(tasks);
  await settle(t, 1600);
  assert.equal(quits, 0);
  tasks.pop();
  launcher.starting.add('b');
  await settle(t, 3000);
  assert.equal(quits, 0);
  launcher.starting.delete('b');
  launcher.running.set('b', { hidden: true, preparing: true });
  await settle(t, 3000);
  assert.equal(quits, 0);
  launcher.running.get('b').preparing = false;
  await settle(t, 3000);
  assert.equal(quits, 1);
});

test('a game that ended before that leaves it open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tasks = [{}];
  const launcher = open(tasks);
  await settle(t, 1600);
  launcher.running.clear();
  tasks.pop();
  await settle(t, 3000);
  await settle(t, 3000);
  assert.equal(quits, 0);
});
