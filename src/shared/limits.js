// Maximum lengths for the text people type into Havi Hub. The renderer puts
// them on the fields (maxLength) and the main process cuts anything longer
// before it reaches a file, a folder name or the engine.
const LIMITS = {
  instanceName: 64,
  groupName: 40,
  serverName: 64,
  serverAddress: 255,
  search: 120,
  offlineName: 16,
  version: 32,
  summary: 300,
  path: 1024,
  url: 2048,
  javaArgs: 8000,
  generic: 256,
  textarea: 20000,
};

// Plain one-line text: no control characters, single spaces, trimmed and cut
// to `max` characters (counting emoji as one).
function cleanText(value, max = LIMITS.generic) {
  const s = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('').trim() : s;
}

// The numbers of prismlauncher.cfg and instance.cfg a person can type, with
// the smallest and the biggest that still work: a window 0 pixels wide or
// port 99999 would leave the game or the engine without starting.
const RANGES = {
  MinecraftWinWidth: [100, 16384],
  MinecraftWinHeight: [100, 16384],
  MinMemAlloc: [128, 1048576],
  MaxMemAlloc: [128, 1048576],
  ProxyPort: [1, 65535],
  ConsoleMaxLines: [1000, 1000000],
  NumberOfConcurrentDownloads: [1, 32],
  RequestTimeout: [10, 600],
};

// A setting inside its range. What is not a number (an empty field) is
// undefined: the setting goes back to its usual value. Settings that are not
// numbers stay as they are.
function inRange(key, value) {
  if (!Object.hasOwn(RANGES, key) || value === undefined || value === null) return value;
  const n = typeof value === 'string' && !value.trim() ? NaN : Number(value);
  if (Number.isNaN(n) || n === 0) return undefined;
  const [min, max] = RANGES[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

module.exports = { LIMITS, RANGES, cleanText, inRange };
