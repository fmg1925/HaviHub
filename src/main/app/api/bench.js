// Benchmarks (app/bench.js): measuring a profile, and the results kept on
// this computer
const { shell } = require('electron');
const fsp = require('node:fs/promises');
const bench = require('../bench');
const { need } = require('../services');
const { launchInstance } = require('./instances');

module.exports = {
  'bench.available': async () => bench.available(),
  // opts: { scenario: 'standard' | 'free', repeat: 1 | 3, label; free: mode:
  // 'auto' | 'manual', warmup, length }
  'bench.start': async (id, opts = {}) =>
    bench.start(String(id || ''), opts && typeof opts === 'object' ? opts : {}, {
      launch: (i, { extraEnv, world }) => launchInstance(i, world ? { world } : {}, { extraEnv }),
      launcher: need('launcher'),
      instances: need('instances'),
      content: need('content'),
    }),
  'bench.status': async () => bench.status(),
  // 'start' (manual mode) or 'stop'
  'bench.control': async (action) => bench.control(action === 'start' ? 'start' : 'stop'),
  'bench.list': async () => bench.list(),
  'bench.get': async (run) => bench.get(String(run || '')),
  'bench.remove': async (run) => bench.remove(String(run || '')),
  // run: a run's id, or the ids of a series' runs
  'bench.rename': async (run, label) => bench.rename(Array.isArray(run) ? run.map((r) => String(r || '')) : String(run || ''), typeof label === 'string' ? label : ''),
  'bench.openFolder': async () => {
    await fsp.mkdir(bench.resultsDir(), { recursive: true });
    return shell.openPath(bench.resultsDir());
  },
};
