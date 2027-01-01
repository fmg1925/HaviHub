// Background task tracking (downloads, installs, exports) with progress events
// that the renderer shows in the downloads panel. Tasks can be cancelled:
// their downloads and copies stop (see util/cancel.js) and the cleanup
// functions they registered undo what was left half done. A task that downloads
// can also be paused: its downloads stop where they are (the part already
// received is kept) and go on from there when it is resumed.
const { runInTask, cancelledError } = require('./util/cancel');
const { plain, textOf, tr } = require('../shared/usertext');

// title, detail and error are kept as Spanish text (as always) and as the
// template the interface translates (titleText, detailText, errorText; see
// shared/usertext.js)
function setText(t, field, value) {
  t[field] = value === null ? null : plain(value);
  t[`${field}Text`] = value === null || value === undefined || value === '' ? null : textOf(value);
}

// A finished task's title: what was done, not what is being done
const DONE_TITLES = {
  'Actualizando modpack {name}': tr('Modpack {name} actualizado').text,
  'Actualizando {name}': tr('{name} actualizado').text,
  'Compartiendo perfiles con Prism Launcher': tr('Perfiles compartidos con Prism Launcher').text,
  'Dejando de sincronizar {name}': tr('{name} ya no se sincroniza').text,
  'Exportando {name}': tr('{name} exportado').text,
  'Exportando {name} (.mrpack)': tr('{name} exportado (.mrpack)').text,
  'Exportando {name} (servidor)': tr('{name} exportado (servidor)').text,
  'Exportando {name} ({format})': tr('{name} exportado ({format})').text,
  'Exportando los datos para las listas de avisos': tr('Datos para las listas de avisos exportados').text,
  'Importando desde {from}': tr('Importado desde {from}').text,
  'Importando {file}': tr('{file} importado').text,
  'Instalando modpack': tr('Modpack instalado').text,
  'Instalando modpack {name}': tr('Modpack {name} instalado').text,
  'Instalando {name}': tr('{name} instalado').text,
  'Juntando archivos repetidos': tr('Archivos repetidos juntados').text,
  'Leyendo el contenido del modpack': tr('Contenido del modpack leído').text,
  'Preparando {name}': tr('{name} está listo').text,
  'Reparando perfil': tr('Perfil reparado').text,
  'Sincronizando {name}': tr('{name} sincronizado').text,
};

let nextId = 1;

// waits for `promise` at most `ms`; the timer never outlives the wait
function within(promise, ms) {
  let timer;
  const limit = new Promise((r) => {
    timer = setTimeout(r, ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

class TaskManager {
  constructor(emit) {
    this.emit = emit;
    this.tasks = new Map();
    this.control = new Map(); // id -> { controller, cleanups, settled }
    this.timer = null;
  }

  // cancelable: false for work that must not stop half way (moving folders)
  create(title, { kind = 'generic', instanceId = null, cancelable = true } = {}) {
    const id = nextId++;
    // paused: still running (unfinished), only waiting; pausable once it downloads something
    const t = { id, title: '', kind, instanceId, progress: 0, status: 'running', detail: '', startedAt: Date.now(), error: null, cancelable, pausable: false, paused: false };
    setText(t, 'title', title);
    setText(t, 'detail', '');
    setText(t, 'error', null);
    const controller = new AbortController();
    const ctl = { controller, cleanups: [], settled: null, waiters: [], onPause: new Set(), detail: null, progress: 0 };
    let settle;
    ctl.settled = new Promise((r) => {
      settle = r;
    });
    this.tasks.set(id, t);
    this.control.set(id, ctl);
    this.flush();
    const finish = () => {
      settle();
      this.control.delete(id);
    };
    const api = {
      id,
      signal: controller.signal,
      cancelled: () => controller.signal.aborted,
      check: () => {
        if (controller.signal.aborted) throw cancelledError();
      },
      // undo half-done work if the task is cancelled
      onCancel: (fn) => ctl.cleanups.push(fn),
      // downloads: the task can be paused from now on
      markPausable: () => {
        if (t.pausable || !cancelable) return;
        t.pausable = true;
        this.schedule();
      },
      paused: () => t.paused,
      // called when the task is paused (a download stops where it is); returns the way to stop listening
      onPause: (fn) => {
        ctl.onPause.add(fn);
        return () => ctl.onPause.delete(fn);
      },
      // waits while the task is paused; throws once it is cancelled
      waitIfPaused: async () => {
        while (t.paused && !controller.signal.aborted) await new Promise((r) => ctl.waiters.push(r));
        if (controller.signal.aborted) throw cancelledError();
      },
      set: (patch) => {
        const p = { ...patch };
        for (const f of ['title', 'detail']) {
          if (f in p) {
            setText(t, f, p[f]);
            delete p[f];
          }
        }
        Object.assign(t, p);
        this.schedule();
      },
      progress: (p, detail) => {
        // paused, the bar stays where it was (work already under way may still go on a little)
        ctl.progress = Math.max(0, Math.min(1, p));
        if (!t.paused) t.progress = ctl.progress;
        if (detail !== undefined) {
          if (t.paused) ctl.detail = detail;
          else setText(t, 'detail', detail);
        }
        this.schedule();
      },
      done: (detail) => {
        if (t.status !== 'running') return finish();
        t.status = 'done';
        t.paused = false;
        t.progress = 1;
        // (the last step it said is over too)
        setText(t, 'detail', detail === undefined ? '' : detail);
        if (t.titleText && Object.hasOwn(DONE_TITLES, t.titleText.text)) setText(t, 'title', tr(DONE_TITLES[t.titleText.text], t.titleText.vars));
        t.finishedAt = Date.now();
        this.flush();
        this.cleanup();
        return finish();
      },
      fail: (err) => {
        if (t.status === 'running') {
          const cancelled = controller.signal.aborted || (err && err.code === 'CANCELLED');
          t.status = cancelled ? 'cancelled' : 'error';
          t.paused = false;
          setText(t, 'error', cancelled ? null : err && err.message ? err : String(err));
          if (cancelled) setText(t, 'detail', tr('Cancelado'));
          t.finishedAt = Date.now();
          this.flush();
          this.cleanup();
        }
        return finish();
      },
    };
    return api;
  }

  async run(title, opts, fn) {
    const task = this.create(title, opts);
    try {
      const res = await runInTask(task, () => fn(task));
      // paused after its last download: it ends once it is resumed
      if (task.paused()) await task.waitIfPaused();
      if (task.cancelled()) throw cancelledError();
      task.done();
      return res;
    } catch (e) {
      const err = task.cancelled() ? cancelledError() : e;
      task.fail(err);
      throw err;
    }
  }

  list() {
    return [...this.tasks.values()].sort((a, b) => b.id - a.id);
  }

  running() {
    return this.list().filter((t) => t.status === 'running');
  }

  // Pause a task that downloads: what it is downloading stops where it is.
  pause(id) {
    const t = this.tasks.get(id);
    const ctl = this.control.get(id);
    if (!t || !ctl || t.status !== 'running' || !t.pausable || t.paused) return false;
    t.paused = true;
    ctl.detail = t.detail;
    ctl.progress = t.progress;
    setText(t, 'detail', tr('En pausa'));
    for (const fn of [...ctl.onPause]) {
      try {
        fn();
      } catch {
        /* best effort */
      }
    }
    this.flush();
    return true;
  }

  // Go on from where it was paused.
  resume(id) {
    const t = this.tasks.get(id);
    const ctl = this.control.get(id);
    if (!t || !ctl || !t.paused) return false;
    t.paused = false;
    t.progress = ctl.progress;
    setText(t, 'detail', ctl.detail || '');
    for (const r of ctl.waiters.splice(0)) r();
    this.flush();
    return true;
  }

  // Stop one task: its downloads end now, then its cleanups run.
  async cancel(id) {
    const t = this.tasks.get(id);
    const ctl = this.control.get(id);
    if (!t || !ctl || t.status !== 'running' || !t.cancelable) return false;
    ctl.controller.abort();
    t.paused = false;
    for (const r of ctl.waiters.splice(0)) r(); // a paused download wakes up to see it was cancelled
    t.status = 'cancelled';
    setText(t, 'detail', tr('Cancelado'));
    t.finishedAt = Date.now();
    this.flush();
    // wait a little for the work to notice, then undo what it left
    await within(ctl.settled, 3000);
    for (const fn of ctl.cleanups.reverse()) {
      try {
        await fn();
      } catch {
        /* best effort */
      }
    }
    return true;
  }

  // What is being done in a profile, stopped, before it is deleted: a download
  // that went on would make its folder again. What can't stop is waited for.
  async stopIn(instanceId) {
    const ids = this.running().filter((t) => t.instanceId === instanceId).map((t) => t.id);
    const ends = ids.map((id) => this.control.get(id).settled);
    await Promise.all(ids.map((id) => this.cancel(id)));
    await Promise.all(ends);
  }

  async cancelAll() {
    const ids = this.running()
      .filter((t) => t.cancelable)
      .map((t) => t.id);
    await Promise.all(ids.map((id) => this.cancel(id)));
    return ids.length;
  }

  // Resolves when the tasks that can't be cancelled have finished.
  async waitForUncancelable(timeoutMs = 10 * 60 * 1000) {
    const waits = this.running()
      .filter((t) => !t.cancelable)
      .map((t) => (this.control.get(t.id) || {}).settled)
      .filter(Boolean);
    if (!waits.length) return;
    await within(Promise.all(waits), timeoutMs);
  }

  clearFinished() {
    for (const [id, t] of this.tasks) if (t.status !== 'running') this.tasks.delete(id);
    this.flush();
  }

  cleanup() {
    // keep the last 30 finished tasks
    const finished = this.list().filter((t) => t.status !== 'running');
    for (const t of finished.slice(30)) this.tasks.delete(t.id);
  }

  schedule() {
    if (this.timer) return;
    // four times a second: each update redraws the page's task list and bars
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 250);
  }

  flush() {
    this.emit('tasks:update', this.list());
  }
}

module.exports = { TaskManager, DONE_TITLES };
