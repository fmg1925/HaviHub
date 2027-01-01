// Log viewer: colored levels, line numbers, wrap, search, level filter,
// recent logs picker, live tail of latest.log, upload to mclo.gs.
// Also Havi Hub's own log and the engine's (rel 'launcher:app',
// 'launcher:engine'), for a game that did not even start.
// One tab with two views, switched at the top: "En vivo", the game's console
// (logs/havihub-console.log, see main/prism/gameconsole.js: how the game was
// started, the engine's warnings and errors and the game's own lines, live,
// for the last start), and "Logs guardados", the log files and crash reports
// kept in the profile, chosen at the bottom.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { IconButton, Spinner, Checkbox, Button } from '../../components/ui.jsx';
import { Popover, MenuItem, MenuHeader, useMenu } from '../../components/Menu.jsx';
import { useApp } from '../../lib/store.jsx';
import { call, on } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { formatSize, timeAgo } from '../../lib/format.js';
import { diagnoseLog } from '../../../shared/logdiag.js';
import CrashDoctorDialog, { doctorVars } from '../../dialogs/CrashDoctorDialog.jsx';

const LINE_RE = /^(\[[^\]]*\])\s*(\[[^\]]*?\/(INFO|WARN|WARNING|ERROR|FATAL|DEBUG|TRACE)\])(:?)(.*)$/;
const CHUNK = 250;
const CONSOLE = 'logs/havihub-console.log';
const LATEST = 'logs/latest.log';
const LAUNCHER = 'launcher:';
const LAUNCHER_LABEL = { app: () => 'Havi Hub', engine: () => t('Motor (Prism Launcher)') };

function parse(text) {
  const out = [];
  let level = 'INFO';
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  for (const raw of lines) {
    const m = LINE_RE.exec(raw);
    if (m) {
      level = m[3] === 'WARNING' ? 'WARN' : m[3] === 'FATAL' ? 'ERROR' : m[3];
      out.push({ raw, time: m[1], thread: m[2], sep: m[4], msg: m[5], level });
    } else {
      const lvl = /exception|error|caused by/i.test(raw) && level === 'INFO' ? 'INFO' : level;
      out.push({ raw, msg: raw, level: lvl, cont: true });
    }
  }
  return out;
}

function highlight(text, q) {
  if (!q) return text;
  const parts = [];
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  let i = 0;
  let idx;
  while ((idx = lower.indexOf(ql, i)) !== -1) {
    if (idx > i) parts.push(text.slice(i, idx));
    parts.push(<mark key={idx}>{text.slice(idx, idx + q.length)}</mark>);
    i = idx + q.length;
  }
  parts.push(text.slice(i));
  return parts;
}

// The two views, as a switch at the start of the toolbar. "En vivo" shows a
// pulsing dot while the game is open.
function ViewSwitch({ view, onView, live }) {
  return (
    <div className="log-views" role="tablist" aria-label={t('Qué ver')}>
      <button type="button" role="tab" aria-selected={view === 'console'} className={view === 'console' ? 'on' : ''} onClick={() => onView('console')}>
        {live ? <span className="live-dot" aria-hidden="true" /> : <Icon name="terminal" size={18} />}
        {t('En vivo')}
      </button>
      <button type="button" role="tab" aria-selected={view === 'logs'} className={view === 'logs' ? 'on' : ''} onClick={() => onView('logs')}>
        <Icon name="logs" size={18} />
        {t('Logs guardados')}
      </button>
    </div>
  );
}

// view: 'console' (live) or 'logs' (saved files); file: the log to show
// first (a crash report after a crash)
export default function LogsTab({ instance, file, view = 'console', onView = () => {} }) {
  const app = useApp();
  const consoleMode = view !== 'logs';
  const live = app.running && app.running.has && app.running.has(instance.id);
  const [files, setFiles] = useState([]);
  const [launcherFiles, setLauncherFiles] = useState([]);
  const [picked, setCurrent] = useState(file || LATEST);
  const current = consoleMode ? CONSOLE : picked;
  useEffect(() => {
    if (file) setCurrent(file);
  }, [file]);
  const [text, setText] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [numbers, setNumbers] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState('');
  const [levels, setLevels] = useState({ INFO: true, WARN: true, ERROR: true, DEBUG: true, TRACE: true });
  const [follow, setFollow] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [matchIdx, setMatchIdx] = useState(0);
  const recent = useMenu();
  const filterMenu = useMenu();
  const areaRef = useRef(null);

  useEffect(() => {
    if (consoleMode) return;
    call('logs.list', instance.id).then(setFiles).catch(() => setFiles([]));
    call('logs.launcher').then(setLauncherFiles).catch(() => setLauncherFiles([]));
  }, [instance.id, file, consoleMode]);
  const launcherWhich = current.startsWith(LAUNCHER) ? current.slice(LAUNCHER.length) : '';

  useEffect(() => {
    let alive = true;
    setText(null);
    const which = current.startsWith(LAUNCHER) ? current.slice(LAUNCHER.length) : '';
    (which ? call('logs.launcher', which) : call('logs.read', instance.id, current))
      .then((r) => {
        if (!alive) return;
        setText(r.text);
        setTruncated(r.truncated);
      })
      .catch((e) => alive && setText(`${t('No se pudo leer el log')}: ${e.message}`));
    let offA;
    let offR;
    if (current === LATEST || current === CONSOLE) {
      call('logs.watch', instance.id, current).catch(() => {});
      const mine = (e) => e.id === instance.id && (e.rel || LATEST) === current;
      offA = on('logs:append', (e) => mine(e) && setText((tx) => (tx || '') + e.text));
      offR = on('logs:reset', (e) => mine(e) && setText(''));
    }
    return () => {
      alive = false;
      if (offA) offA();
      if (offR) offR();
      call('logs.unwatch', instance.id).catch(() => {});
    };
  }, [instance.id, current]);

  const lines = useMemo(() => (text ? parse(text) : []), [text]);
  const shown = useMemo(() => lines.map((l, i) => ({ ...l, n: i + 1 })).filter((l) => levels[l.level] !== false), [lines, levels]);
  const matches = useMemo(() => (query ? shown.filter((l) => l.raw.toLowerCase().includes(query.toLowerCase())).map((l) => l.n) : []), [shown, query]);

  // auto-scroll to the bottom when following
  useEffect(() => {
    const el = areaRef.current;
    if (el && follow && !query) el.scrollTop = el.scrollHeight;
  }, [shown.length, follow, query]);

  useEffect(() => setMatchIdx(0), [query]);
  useEffect(() => {
    if (!matches.length) return;
    const n = matches[Math.min(matchIdx, matches.length - 1)];
    const el = areaRef.current && areaRef.current.querySelector(`[data-n="${n}"]`);
    if (el) el.scrollIntoView({ block: 'center' });
  }, [matchIdx, matches]);

  // common failures (missing dependency, wrong Java, out of memory) explained above the log
  const findings = useMemo(() => (text ? diagnoseLog(text) : []), [text]);
  // a crash report: the crash doctor says why, and how to fix it (main/crashdoctor.js)
  const [doctor, setDoctor] = useState(null);
  // (in latest.log, only a cause it is sure of: a long log has harmless errors too)
  const isCrashFile = !consoleMode && !launcherWhich && (/^crash-reports\//.test(current) || /^hs_err_pid\d+\.log$/i.test(current));
  const askDoctor = isCrashFile || (!consoleMode && current === LATEST);
  const loaded = text !== null;
  useEffect(() => {
    setDoctor(null);
    if (!askDoctor || !loaded) return undefined;
    let alive = true;
    call('crash.diagnose', instance.id, current).then((d) => alive && setDoctor(d && (isCrashFile || d.kind !== 'suspect') ? d : null), () => {});
    return () => {
      alive = false;
    };
  }, [instance.id, current, isCrashFile, askDoctor, loaded]);
  const upload = async () => {
    setUploading(true);
    try {
      const url = await call('logs.upload', text);
      await call('app.copyText', url);
      app.toast(t('Log subido. Enlace copiado: {url}', { url }), { type: 'success', duration: 9000, action: { label: t('Abrir'), onClick: () => call('app.openExternal', url) } });
    } catch (e) {
      app.showError(e);
    } finally {
      setUploading(false);
    }
  };

  const chunks = [];
  for (let i = 0; i < shown.length; i += CHUNK) chunks.push(shown.slice(i, i + CHUNK));
  const currentFile = files.find((f) => f.rel === current);
  const recentLabel = launcherWhich && LAUNCHER_LABEL[launcherWhich] ? LAUNCHER_LABEL[launcherWhich]() : currentFile && currentFile.name !== 'latest.log' ? currentFile.name : t('Ver logs recientes');

  return (
    <div className="logs-tab">
      <div className="logs-toolbar">
        <ViewSwitch view={consoleMode ? 'console' : 'logs'} onView={onView} live={live} />
        <span className="logs-toolbar-sep" aria-hidden="true" />
        <IconButton icon="lineNumbers" size={24} active={numbers} title={t('Números de línea')} onClick={() => setNumbers((v) => !v)} />
        <IconButton icon="wrap" size={24} active={wrap} title={t('Mostrar completas las líneas largas')} onClick={() => setWrap((v) => !v)} />
        <IconButton icon="copy" size={22} title={t('Copiar todo')} onClick={() => call('logs.copy', text || '').then(() => app.toast(t('Log copiado'), { type: 'success' }), app.showError)} />
        <IconButton
          icon="upload"
          size={22}
          title={t('Subir a mclo.gs y copiar el enlace')}
          disabled={uploading || !text}
          onClick={upload}
        />
        {consoleMode ? (
          <IconButton icon="trash" size={22} title={t('Limpiar la consola')} disabled={!text} onClick={() => setText('')} />
        ) : null}
        <IconButton icon="folder" size={22} title={t('Abrir carpeta de logs')} onClick={() => (launcherWhich ? call('app.openLogsFolder', launcherWhich) : call('instances.openFolder', instance.id, 'logs')).catch(app.showError)} />
        {uploading ? <Spinner size={18} /> : null}
        <span className="spacer" />
        {/* together, also when they go to a second row */}
        <div className="log-find">
          <div className="log-search">
            <Icon name="search" size={20} />
            <input value={query} maxLength={200} placeholder={consoleMode ? t('Buscar en la consola') : t('Buscar en el log')} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && matches.length && setMatchIdx((i) => (e.shiftKey ? (i - 1 + matches.length) % matches.length : (i + 1) % matches.length))} />
            {query ? (
              <>
                <span className="muted small">{matches.length ? `${Math.min(matchIdx + 1, matches.length)}/${matches.length}` : '0'}</span>
                <IconButton icon="chevronUp" size={16} title={t('Anterior')} onClick={() => setMatchIdx((i) => (i - 1 + matches.length) % Math.max(1, matches.length))} />
                <IconButton icon="chevronDown" size={16} title={t('Siguiente')} onClick={() => setMatchIdx((i) => (i + 1) % Math.max(1, matches.length))} />
              </>
            ) : null}
          </div>
          <IconButton
            icon="sort"
            size={22}
            title={follow ? t('Ir al inicio') : t('Ir al final (seguir el log)')}
            onClick={() => {
              const el = areaRef.current;
              if (!el) return;
              if (follow) {
                setFollow(false);
                el.scrollTop = 0;
              } else {
                setFollow(true);
                el.scrollTop = el.scrollHeight;
              }
            }}
          />
          <button ref={filterMenu.anchor} className={`icon-btn ${Object.values(levels).some((v) => !v) ? 'active' : ''}`} title={t('Filtrar niveles')} onClick={filterMenu.toggle}>
            <Icon name="filter" size={22} />
          </button>
          <Popover anchor={filterMenu.anchor} open={filterMenu.open} onClose={filterMenu.close} align="right" className="menu filter-menu">
            <MenuHeader>{t('Niveles')}</MenuHeader>
            {['INFO', 'WARN', 'ERROR', 'DEBUG'].map((l) => (
              <div key={l} className="menu-check-row">
                <Checkbox checked={levels[l]} onChange={(v) => setLevels((s) => ({ ...s, [l]: v, ...(l === 'DEBUG' ? { TRACE: v } : {}) }))} label={l} />
              </div>
            ))}
          </Popover>
        </div>
      </div>
      {doctor ? (
        <div className="log-diagnosis doctor-banner" role="status">
          <Icon name="wrench" size={20} />
          <div className="log-diagnosis-list">
            <p>
              <strong>{t(doctor.title, doctor.vars)}</strong> {t(doctor.detail, doctorVars(doctor))}
            </p>
          </div>
          {doctor.actions.length ? (
            <Button size="sm" variant="primary" icon="wrench" onClick={() => app.openDialog(CrashDoctorDialog, { instance, diagnosis: doctor })}>
              {t('Cómo arreglarlo')}
            </Button>
          ) : null}
          <Button size="sm" icon="upload" loading={uploading} disabled={!text} onClick={upload}>
            {t('Subir a mclo.gs')}
          </Button>
        </div>
      ) : findings.length ? (
        <div className="log-diagnosis" role="status">
          <Icon name="alert" size={20} />
          <div className="log-diagnosis-list">
            {findings.map((f) => (
              <p key={f.id}>
                <strong>{t(f.title)}</strong> {t(f.detail, f.vars)}
              </p>
            ))}
          </div>
          <Button size="sm" icon="upload" loading={uploading} disabled={!text} onClick={upload}>
            {t('Subir a mclo.gs')}
          </Button>
        </div>
      ) : null}
      <div
        ref={areaRef}
        className={`log-area selectable ${wrap ? 'wrap' : ''} ${numbers ? 'numbers' : ''}`}
        // (a part copied by hand is covered as the whole log is)
        onCopy={(e) => {
          e.preventDefault();
          call('logs.copy', String(window.getSelection())).catch(app.showError);
        }}
        onDragStart={(e) => e.preventDefault()}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
          if (atBottom !== follow) setFollow(atBottom);
        }}
      >
        {text === null ? (
          <div className="center-spinner">
            <Spinner />
          </div>
        ) : !text && consoleMode ? (
          <div className="log-empty console-empty muted">
            <Icon name="terminal" size={36} />
            <strong>{t('La consola está vacía')}</strong>
            <span>{t('Presiona Jugar y aquí verás el log en vivo.')}</span>
            <Button size="sm" variant="secondary" icon="logs" onClick={() => onView('logs')}>
              {t('Ver los logs guardados')}
            </Button>
          </div>
        ) : !text ? (
          <div className="log-empty muted">{t('El log está vacío.')}</div>
        ) : (
          <>
            {launcherWhich ? <div className="log-note">{t('Los logs de Havi Hub y del motor, por si el juego no llega a abrir. No muestran tus cuentas, contraseñas ni usuario.')}</div> : null}
            {truncated ? <div className="log-note">{t('Mostrando solo el final del archivo (es muy grande).')}</div> : null}
            {chunks.map((chunk, ci) => (
              <div key={ci} className="log-chunk" style={{ containIntrinsicHeight: `auto ${chunk.length * 22}px` }}>
                {chunk.map((l) => (
                  <div key={l.n} data-n={l.n} className={`log-line lvl-${l.level} ${matches.length && matches[matchIdx] === l.n ? 'current-match' : ''}`}>
                    {numbers ? <span className="ln">{l.n}</span> : null}
                    <span className="lt">
                      {l.time ? (
                        <>
                          <span className="lg-time">{l.time} </span>
                          <span className="lg-thread">{l.thread}</span>
                          {l.sep}
                          <span className="lg-msg">{highlight(l.msg, query)}</span>
                        </>
                      ) : (
                        <span className="lg-msg">{highlight(l.msg, query)}</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </>
        )}
      </div>
      {consoleMode ? null : (
        <>
      <button ref={recent.anchor} className="recent-logs" onClick={recent.toggle}>
        {recentLabel}
        <Icon name={recent.open ? 'chevronUp' : 'chevronDown'} size={18} />
      </button>
      <Popover anchor={recent.anchor} open={recent.open} onClose={recent.close} className="menu recent-menu" maxHeight={420}>
        {files.length === 0 ? <div className="menu-header">{t('No hay logs')}</div> : null}
        {files.map((f) => (
          <MenuItem key={f.rel} icon={f.kind === 'crash' ? 'alert' : 'logs'} label={f.name} hint={`${timeAgo(f.mtime)} · ${formatSize(f.size)}`} checked={f.rel === current} onClick={() => (recent.close(), setCurrent(f.rel), setFollow(f.name === 'latest.log'))} />
        ))}
        {launcherFiles.length ? <MenuHeader>{t('Del launcher')}</MenuHeader> : null}
        {launcherFiles.map((f) => (
          <MenuItem key={f.which} icon="terminal" label={LAUNCHER_LABEL[f.which] ? LAUNCHER_LABEL[f.which]() : f.name} hint={`${f.name} · ${timeAgo(f.mtime)} · ${formatSize(f.size)}`} checked={LAUNCHER + f.which === current} onClick={() => (recent.close(), setCurrent(LAUNCHER + f.which), setFollow(true))} />
        ))}
      </Popover>
      {current !== LATEST ? (
        <Button className="back-latest" size="sm" variant="secondary" icon="arrowLeft" onClick={() => setCurrent(LATEST)}>
          latest.log
        </Button>
      ) : null}
        </>
      )}
    </div>
  );
}
