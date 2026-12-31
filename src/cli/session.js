// How the terminal reaches Havi Hub's core. When nobody else has the data it
// is the owner (src/main/app/owner.js) and starts a core of its own; else it
// asks the one that is, through its socket (desk.js). It changes from one to
// the other by itself: when the owner goes, and when the window opens, which
// always takes the place.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { own, ownerOf, oldWindowOpen } = require('../main/app/owner');
const { serve, connect } = require('../main/app/desk');
const { LEGACY_NAMES } = require('../main/migrate');
const { UserError } = require('../shared/usertext');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// start: makes the core (core.js). onYield: this terminal has given its place
// to the window and has nothing left of the core running; it is up to the
// caller to start again as one that asks (after: 'yield'). patience: how long
// an owner may take to answer
async function openSession({ dir, start, onYield = () => {}, after = '', patience = 10000 }) {
  const listeners = new Map(); // channel -> functions
  let link = null; // { role, call, close }, while there is one
  let linking = null; // the next one, on its way
  let closed = false;
  let given = null; // the place, on its way to the window
  let holds = 0;
  let notice = ''; // something the core said as it started

  const push = (channel, payload) => {
    for (const fn of [...(listeners.get(channel) || [])]) fn(payload);
  };

  async function asOwner(lock) {
    let core = null;
    const others = new Set();
    const ready = (async () => {
      core = await start();
      core.subscribe((channel, payload) => {
        push(channel, payload);
        for (const fn of others) fn(channel, payload);
      });
    })();
    ready.catch(() => {}); // (said below, once the socket is there to be closed)
    const desk = await serve({
      dir,
      call: (...a) => core.call(...a),
      ready,
      subscribe: (fn) => (others.add(fn), () => others.delete(fn)),
      busy: () => !core || holds > 0 || core.busy(),
      onYield: async () => {
        if (closed) return; // (leaving: close() frees the place)
        link = null;
        linking = new Promise(() => {}); // (what is asked for from here on is for the next process)
        given = core.stop().then(() => {
          desk.close();
          lock.release();
        });
        await given;
        if (closed) return; // (it was left meanwhile)
        closed = true;
        await onYield();
      },
    }).catch((e) => {
      lock.release();
      throw e;
    });
    try {
      await ready;
    } catch (e) {
      desk.close();
      lock.release();
      throw e;
    }
    notice = core.notice;
    if (notice) push('notice', notice); // (nobody hears it yet the first time: notice())
    return {
      role: 'owner',
      call: (...a) => core.call(...a),
      close: async (onWait) => {
        desk.rest();
        const since = Date.now();
        let said = false;
        for (let why; (why = desk.answering() ? 'others' : await core.unfinished()); await wait(50)) {
          if (said || Date.now() - since < 300) continue;
          said = true;
          onWait(why);
        }
        await core.stop();
        desk.close();
        lock.release();
      },
    };
  }

  async function establish() {
    const since = Date.now();
    const past = (ms) => Date.now() - since > ms;
    if (after === 'yield') while (!past(3000) && !(await ownerOf(dir))) await wait(50);
    for (;;) {
      const lock = await own(dir, 'terminal');
      if (lock.owned) {
        if (!(await oldWindowOpen(dir))) return asOwner(lock);
        // a window without a lock: one just starting, which takes it now, or an older version
        lock.release();
        if (past(Math.min(patience, 5000))) throw new UserError('Hay una ventana de Havi Hub abierta, de una versión anterior. Ciérrala para usar la terminal.', null, { code: 'OLD_WINDOW' });
      } else {
        const c = await connect(dir, { onEvent: push, onGone: () => lost() }).catch(() => null);
        if (c) return { role: 'client', call: c.call, close: async () => c.close() };
        if (past(patience)) throw new UserError('Havi Hub está abierto, pero no responde. Ciérralo y vuelve a intentarlo.', null, { code: 'NO_ANSWER' });
      }
      await wait(150);
    }
  }

  // the owner went. Its process may still be ending (the window saves things
  // as it closes): only then is there a place to take, and not all at once
  function lost() {
    if (closed) return;
    link = null;
    linking = (async () => {
      const was = await ownerOf(dir);
      const same = (o) => o && was && o.pid === was.pid && o.kind === was.kind;
      for (let i = 0; i < 100 && same(await ownerOf(dir)); i++) await wait(100);
      await wait(Math.random() * 150);
      after = '';
      return settle(await establish());
    })();
    linking.catch((e) => push('lost', e));
  }
  function settle(l) {
    if (closed) l.close(() => {});
    link = l;
    push('role', l.role);
    return l;
  }

  if (!process.env.HAVIHUB_USER_DATA && !fs.existsSync(dir)) {
    const old = LEGACY_NAMES.find((name) => fs.existsSync(path.join(path.dirname(dir), name)));
    if (old) throw new UserError('Tus datos son de una versión anterior de Havi Hub. Abre la ventana una vez para ponerlos al día.', null, { code: 'OPEN_WINDOW_FIRST' });
  }
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  settle(await establish());

  return {
    call: async (method, ...args) => {
      for (;;) {
        const l = link || (await linking);
        try {
          return await l.call(method, ...args);
        } catch (e) {
          if (e.code !== 'LEAVING') throw e;
          while (link === l) await wait(20); // (it goes: the next one is asked)
        }
      }
    },
    on: (channel, fn) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn);
      return () => listeners.get(channel).delete(fn);
    },
    notice: () => notice,
    role: () => (link ? link.role : ''),
    // a command of several steps: the place is not given away in the middle
    hold: () => {
      let held = true;
      holds++;
      return () => {
        if (held) holds--;
        held = false;
      };
    },
    // what another terminal is having done here is ended first, and what is kept
    // of a game that has just ended, or the end of one that was quit. onWait:
    // told why ('others', 'game' or 'closing') if that takes a while
    close: async ({ onWait = () => {} } = {}) => {
      if (closed) return;
      closed = true;
      if (given) await given;
      else if (link) await link.close(onWait);
    },
  };
}

module.exports = { openSession };
