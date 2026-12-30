// Windows only. Its own programs, by their full path: only what Windows brings
// is run, wherever Havi Hub was started from.
const path = require('node:path');
const { execFile } = require('node:child_process');

// taskkill.exe → C:\Windows\System32\taskkill.exe
function sysExe(name) {
  const dir = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  return name === 'powershell.exe' ? path.win32.join(dir, 'WindowsPowerShell', 'v1.0', name) : path.win32.join(dir, name);
}

// What a PowerShell script prints (null: it could not be run). It is asked for
// in UTF-8: by itself Windows PowerShell writes with the console's old code
// page, and "José" or "Año nuevo" would arrive as something else.
const UTF8 = 'try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch {}; ';
function powershell(script, { run = execFile } = {}) {
  return new Promise((resolve) => {
    run(sysExe('powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', UTF8 + script], { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? null : String(out)));
  });
}

// Is dir the folder the program (exe) is in, or a folder inside it? The
// installer deletes that one whole on every update.
function insideProgram(dir, exe) {
  const rel = path.win32.relative(path.win32.dirname(exe), dir);
  return !/^\.\.(\\|$)/.test(rel) && !path.win32.isAbsolute(rel);
}

module.exports = { sysExe, powershell, insideProgram };
