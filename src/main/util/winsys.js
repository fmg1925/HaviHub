// Windows only. Its own programs, by their full path: only what Windows brings
// is run, wherever Havi Hub was started from.
const path = require('node:path');

// taskkill.exe → C:\Windows\System32\taskkill.exe
function sysExe(name) {
  const dir = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  return name === 'powershell.exe' ? path.win32.join(dir, 'WindowsPowerShell', 'v1.0', name) : path.win32.join(dir, name);
}

// Is dir the folder the program (exe) is in, or a folder inside it? The
// installer deletes that one whole on every update.
function insideProgram(dir, exe) {
  const rel = path.win32.relative(path.win32.dirname(exe), dir);
  return !/^\.\.(\\|$)/.test(rel) && !path.win32.isAbsolute(rel);
}

module.exports = { sysExe, insideProgram };
