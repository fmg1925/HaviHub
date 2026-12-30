// API: a profile's logs (read, follow live, zip, upload) and screenshots.
const { app, shell, screen, clipboard } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const os = require('node:os');
const state = require('../state');
const env = require('../env');
const sandbox = require('../sandbox');
const applog = require('../../applog');
const { writeDiagnostics, launcherLogs, readLauncherLog, redactorFor } = require('../../diagnostics');
const { consoleFile } = require('../../prism/gameconsole');
const { ownDir, installKind, installChannel, osLabel, systemLocale } = require('../system');
const { CF_BUILD_KEY } = require('../curseforge-key');
const { need } = require('../services');
const { trash, saveDialog, openPath } = require('../helpers');
const { UPLOAD_MAX } = require('../../prism/logs');

// where Havi Hub's and the engine's logs are, and what to cover in them
function launcherSources() {
  const cfg = state.config.get();
  return {
    appLogDir: applog.logDir() || path.join(app.getPath('userData'), 'logs'),
    engineLogDir: state.ctx ? path.join(state.ctx.dataDir, 'logs') : '',
    accountsFile: state.ctx ? state.ctx.accountsFile() : '',
    secrets: [{ value: cfg.curseforgeApiKey, label: '{CURSEFORGE_KEY}' }, { value: CF_BUILD_KEY, label: '{CURSEFORGE_KEY}' }, { value: cfg.msaClientId, label: '{MSA_CLIENT_ID}' }, { value: state.prismCfgKey, label: '{CURSEFORGE_KEY}' }, { value: state.prismModrinthToken, label: '{TOKEN}' }],
  };
}

// "Exportar diagnóstico" (Ajustes, and the report dialog): a ZIP for a bug
// report, with private details covered (../../diagnostics.js). Returns its
// path, or '' when the person closed the save dialog.
async function exportDiagnostics() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const name = `havihub-diagnostico-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.zip`;
  const dest = await saveDialog({ defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: 'ZIP', extensions: ['zip'] }] });
  if (!dest) return '';
  const cfg = state.config.get();
  const mb = (n) => `${Math.round(n / 1048576)} MiB`;
  const cpus = os.cpus();
  let gpu = '';
  try {
    const g = await app.getGPUInfo('basic');
    gpu = (g.gpuDevice || []).filter((x) => x.vendorId || x.deviceId).map((x) => `${x.vendorString || x.vendorId} ${x.deviceString || x.deviceId}${x.active ? ' (activa)' : ''}${x.driverVersion ? ` · driver ${x.driverVersion}` : ''}`).join('; ');
  } catch {
    gpu = '';
  }
  const engine = state.engine ? state.engine.status() : null;
  const sb = await sandbox.status().catch(() => null);
  const list = await need('instances').list().catch(() => ({ instances: [] }));
  const insts = (list.instances || []).filter((i) => i && i.id);
  const scr = screen.getAllDisplays();
  const info = [
    `Havi Hub ${env.APP_VERSION}${env.BUILD_COMMIT ? ` (${env.BUILD_COMMIT})` : ''} · ${installChannel() || installKind()} · ${cfg.layout || '?'} · ${cfg.language || `auto (${systemLocale()})`}`,
    `Fecha: ${d.toISOString()}`,
    `Sistema: ${osLabel()} · ${process.platform} ${os.release()} · ${process.arch}`,
    `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
    `CPU: ${cpus.length ? `${cpus[0].model.trim()} (${cpus.length})` : '?'}`,
    `RAM: ${mb(os.totalmem())} (libre: ${mb(os.freemem())})`,
    `GPU: ${gpu || '?'} · aceleración: ${app.isHardwareAccelerationEnabled() ? 'sí' : 'no'}`,
    `Pantallas: ${scr.map((s) => `${s.size.width}x${s.size.height} @${s.scaleFactor}`).join(', ')} · escala de Havi Hub ${cfg.uiScale}%`,
    `Carpeta de datos: ${state.ctx ? state.ctx.dataDir : '?'}`,
    `Motor: ${engine ? `${engine.version || 'no instalado'}${engine.custom ? ` (propio: ${engine.custom})` : ''} · última ${engine.latest || '?'} · probado ${engine.tested || '?'}${engine.error ? ` · error: ${engine.error}` : ''}` : '?'}`,
    `Aislamiento: ${cfg.sandbox && cfg.sandbox.enabled ? 'activado' : 'desactivado'}${sb ? ` · ${sb.supported ? (sb.available ? 'disponible' : `no disponible (${sb.reason || '?'})`) : 'no soportado aquí'}` : ''}`,
    `Java automático: ${cfg.autoJava === false ? 'no' : 'sí'}`,
    `Compartir perfiles con Prism: ${cfg.sharedInstances && cfg.sharedInstances.enabled ? 'sí' : 'no'}`,
    '',
    `Perfiles (${insts.length}):`,
    ...insts.map((i) => `  ${i.id} · Minecraft ${i.mcVersion || '?'}${i.loader ? ` · ${i.loader.name} ${i.loader.version || ''}` : ''}${i.broken ? ` · ROTO: ${i.broken}` : ''}${i.lastLaunch ? ` · jugado ${new Date(i.lastLaunch).toISOString().slice(0, 10)}` : ''}`),
  ];
  const r = await writeDiagnostics(dest, {
    info,
    settings: cfg,
    ...launcherSources(),
    profiles: insts.map((i) => ({ id: i.id, root: i.root, gameDir: i.gameDir, lastPlayed: i.lastLaunch || 0, console: consoleFile(ownDir('consoles'), i.id) })),
  });
  shell.showItemInFolder(r.file);
  return r.file;
}

const handlers = {
  'app.exportDiagnostics': exportDiagnostics,
  // Havi Hub's own logs (applog.js), or the engine's ('engine')
  'app.openLogsFolder': async (which) => {
    const src = launcherSources();
    const dir = which === 'engine' && src.engineLogDir ? src.engineLogDir : src.appLogDir;
    await require('node:fs/promises').mkdir(dir, { recursive: true });
    return openPath(dir);
  },
  // ---- logs & screenshots ----
  'logs.list': async (id) => need('logs').list(id),
  'logs.read': async (id, rel) => need('logs').read(id, rel),
  'logs.watch': async (id, rel) => need('logs').watch(id, rel),
  'logs.unwatch': async (id) => need('logs').unwatch(id),
  // What is taken out of the logs and the console to be shown to others goes
  // covered, as in the ZIP of diagnostics: copied, zipped or uploaded
  'logs.copy': async (text) => {
    const redact = await redactorFor(launcherSources());
    clipboard.writeText(redact(String(text)));
    return true;
  },
  'logs.zip': async (id) => {
    const dest = await need('logs').createZip(id, await redactorFor(launcherSources()));
    shell.showItemInFolder(dest);
    return dest;
  },
  // (anyone with the link reads it: covered after the cut, prism/logs.js)
  'logs.upload': async (text) => {
    const redact = await redactorFor(launcherSources());
    return need('logs').upload(redact(String(text).slice(-UPLOAD_MAX)));
  },
  // Havi Hub's log and the engine's (to see why a game did not even start):
  // no argument lists them, 'app' or 'engine' reads one
  'logs.launcher': async (which) => (which === 'app' || which === 'engine' ? readLauncherLog(which, launcherSources()) : launcherLogs(launcherSources())),
  'screenshots.list': async (id) => need('screenshots').list(id),
  'screenshots.all': async () => need('screenshots').listAll(),
  'screenshots.remove': async (id, name, opts) => {
    const file = path.join(await need('screenshots').dir(id), path.basename(name));
    const st = await fsp.stat(file).catch(() => null);
    await need('screenshots').remove(id, name, trash, { forever: Boolean(opts && opts.forever === true), path: opts && opts.path });
    if (st) await require('../protocol').previews().forget(file, st);
  },
};

module.exports = handlers;
