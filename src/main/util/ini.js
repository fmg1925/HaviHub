// Reader/editor for the INI files Prism Launcher writes through QSettings
// (prismlauncher.cfg, instance.cfg). Edits are done line-by-line so every key we
// don't touch is preserved exactly as Prism wrote it.
const path = require('node:path');
const { writeFileAtomic, readTextOrNull, withFile, setAside } = require('./fsx');

// ---- key escaping (QSettingsPrivate::iniEscapedKey / iniUnescapedKey) ----
function unescapeKey(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\') {
      out += '/';
    } else if (c === '%' && i + 2 < raw.length + 1) {
      if (raw[i + 1] === 'U' && /^[0-9A-Fa-f]{4}$/.test(raw.slice(i + 2, i + 6))) {
        out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
        i += 5;
      } else if (/^[0-9A-Fa-f]{2}$/.test(raw.slice(i + 1, i + 3))) {
        out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16));
        i += 2;
      } else out += c;
    } else out += c;
  }
  return out;
}

function escapeKey(key) {
  let out = '';
  for (const ch of key) {
    const code = ch.codePointAt(0);
    if (ch === '/') out += '\\';
    else if (/[A-Za-z0-9_\-.]/.test(ch)) out += ch;
    else if (code <= 0xff) out += '%' + code.toString(16).toUpperCase().padStart(2, '0');
    else out += '%U' + code.toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

// ---- value escaping (QSettingsPrivate::iniEscapedString) ----
function escapeString(str) {
  let res = '';
  let needsQuotes = false;
  let escapeNextIfDigit = false;
  for (const ch of str) {
    const code = ch.codePointAt(0);
    if (ch === ';' || ch === ',' || ch === '=') needsQuotes = true;
    if (escapeNextIfDigit && /[0-9A-Fa-f]/.test(ch)) {
      res += '\\x' + code.toString(16);
      continue;
    }
    escapeNextIfDigit = false;
    switch (ch) {
      case '\0':
        res += '\\0';
        escapeNextIfDigit = true;
        break;
      case '\x07':
        res += '\\a';
        break;
      case '\b':
        res += '\\b';
        break;
      case '\f':
        res += '\\f';
        break;
      case '\n':
        res += '\\n';
        break;
      case '\r':
        res += '\\r';
        break;
      case '\t':
        res += '\\t';
        break;
      case '\v':
        res += '\\v';
        break;
      case '"':
      case '\\':
        res += '\\' + ch;
        break;
      default:
        if (code <= 0x1f) {
          res += '\\x' + code.toString(16);
          escapeNextIfDigit = true;
        } else res += ch;
    }
  }
  if (needsQuotes || /^\s/.test(res) || /\s$/.test(res)) res = `"${res}"`;
  if (str.startsWith('@')) res = '@' + res; // QSettings protects leading @
  return res;
}

function formatValue(value) {
  if (value === null || value === undefined) return '@Invalid()';
  if (Array.isArray(value)) {
    if (value.length === 0) return '@Invalid()';
    return value.map((v) => escapeString(String(v))).join(', ');
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  return escapeString(String(value));
}

// Parse a raw value. Returns a string, or an array when the value is an
// unquoted comma-separated list (QStringList).
function parseValue(raw) {
  const v = decodeValue(raw);
  if (v === null) return null;
  return Array.isArray(v) ? v.map(unAt) : unAt(v);
}

// The same before a leading "@@" becomes "@": "@ByteArray(…)" and the like
// (another type of value) can still be told from a text that looks like one
function decodeValue(raw) {
  let s = raw.trim();
  if (s === '@Invalid()') return null;
  const items = [];
  let cur = '';
  let inQuotes = false;
  let hadComma = false;
  let i = 0;
  // Spaces around a text don't count, except those in quotes or written with
  // a backslash (notes that end in a line break: "…\n")
  let kept = 0;
  const trimmed = () => cur.slice(0, kept) + cur.slice(kept).trimEnd();
  while (i < s.length) {
    const c = s[i];
    if (c === '"') {
      inQuotes = !inQuotes;
      kept = cur.length;
      i++;
      continue;
    }
    if (c === '\\' && i + 1 < s.length) {
      const n = s[i + 1];
      i += 2;
      switch (n) {
        case 'a':
          cur += '\x07';
          break;
        case 'b':
          cur += '\b';
          break;
        case 'f':
          cur += '\f';
          break;
        case 'n':
          cur += '\n';
          break;
        case 'r':
          cur += '\r';
          break;
        case 't':
          cur += '\t';
          break;
        case 'v':
          cur += '\v';
          break;
        case '0': {
          let oct = '';
          while (i < s.length && /[0-7]/.test(s[i]) && oct.length < 3) oct += s[i++];
          cur += String.fromCharCode(oct ? parseInt(oct, 8) : 0);
          break;
        }
        case 'x': {
          let hex = '';
          while (i < s.length && /[0-9A-Fa-f]/.test(s[i])) hex += s[i++];
          const code = hex ? parseInt(hex, 16) : 0;
          cur += code > 0x10ffff ? '\uFFFD' : String.fromCodePoint(code);
          break;
        }
        default:
          cur += n;
      }
      kept = cur.length;
      continue;
    }
    if (c === ',' && !inQuotes) {
      hadComma = true;
      items.push(trimmed());
      cur = '';
      kept = 0;
      i++;
      continue;
    }
    if (c === ';' && !inQuotes) break; // comment
    if (inQuotes || cur || c.trim()) cur += c;
    if (inQuotes) kept = cur.length;
    i++;
  }
  if (hadComma) {
    items.push(trimmed());
    return items;
  }
  return trimmed();
}

function unAt(v) {
  if (v.startsWith('@@')) return v.slice(1);
  return v;
}

// A value as text, the way the engine reads it: a text can also be saved as
// @ByteArray(…) or @String(…).
function asText(v) {
  if (v === undefined || v === null) return '';
  const m = /^@(?:ByteArray|String)\(([^]*)\)$/.exec(String(v));
  return m ? m[1] : String(v);
}

// Whether a setting is on, as the engine reads it (QVariant::toBool): any
// text but an empty one, "0" and "false" is on, not only "true".
function qtBool(v) {
  if (typeof v === 'boolean') return v;
  return !/^(0|false)?$/i.test(asText(v));
}

// A raw value as formatValue writes it, its type kept
function plainValue(raw) {
  const v = decodeValue(raw);
  if (typeof v === 'string' && v.startsWith('@') && !v.startsWith('@@')) return escapeString(v).slice(1);
  return formatValue(parseValue(raw));
}

// The text in the lines the engine sees (QSettingsPrivate::readIniLine): a
// value in quotes, or a line that ends in a backslash, goes on in the next one.
function logicalLines(text) {
  const out = [];
  let from = 0;
  let quoted = false;
  let comment = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || c === '\r') {
      if (quoted && !comment) continue;
      out.push(text.slice(from, i));
      if (c === '\r' && text[i + 1] === '\n') i++;
      from = i + 1;
      quoted = comment = false;
    } else if (comment) continue;
    else if (c === '\\') {
      i++;
      if ((text[i] === '\r' && text[i + 1] === '\n') || (text[i] === '\n' && text[i + 1] === '\r')) i++;
    } else if (c === '"') quoted = !quoted;
    else if (c === ';' && !quoted) comment = true;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

// The settings of a file without its version (MultiMC and older launchers), as
// the engine takes them (INIFile.cpp, parseOldFileFormat) and in the usual
// form: one line each, sections don't count, a quote and a comma are like any
// other letter, and what comes after a "#" is a comment.
function oldLines(text) {
  const found = new Map();
  for (const raw of text.split('\n')) {
    let line = raw;
    for (let at = 0; (at = line.indexOf('#', at + 1)) !== -1; ) if (line[at - 1] !== '\\') line = line.slice(0, raw.indexOf('#')).trim();
    const eq = line.indexOf('=');
    const key = eq === -1 ? '' : line.slice(0, eq).trim();
    if (!key) continue;
    let value = line
      .slice(eq + 1)
      .trim()
      .replace(/\\([^]?)/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c);
    if (/[;=,]/.test(value) && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    found.set(key, value);
  }
  if (!found.size) return [];
  return ['[General]', 'ConfigVersion=1.3', ...[...found].map(([key, value]) => `${escapeKey(key)}=${formatValue(value)}`)];
}

// The name in a "[section]" line ('' for General), or null for another line
function sectionOf(line) {
  const t = line.trim();
  if (!t.startsWith('[')) return null;
  const end = t.indexOf(']');
  const name = (end === -1 ? t.slice(1) : t.slice(1, end)).trim();
  if (name.toLowerCase() === 'general') return '';
  return unescapeKey(name.replace(/^%(?=general$)/i, '')); // ("%General": a section with that name)
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

class IniFile {
  constructor(text = '') {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    this.eol = detectEol(text);
    this.lines = logicalLines(text);
    // (one without its version is of an older launcher)
    this.old = !this.has('ConfigVersion');
    if (this.old) this.lines = oldLines(text);
  }

  // A file that isn't there is a new one; one that can't be read is an error
  // (taken as empty, the next save would leave only what was just set).
  static async load(file) {
    const text = await readTextOrNull(file);
    const ini = new IniFile(text || '');
    ini.file = file;
    // something, but not one setting: a copy of it stays when it is saved over
    ini.damaged = Boolean(text && text.trim()) && ini.entries().next().done;
    if (ini.damaged) ini.lines = [];
    return ini;
  }

  // Load, change and save as one step. fn(cfg) can't wait for anything (so it
  // can't ask for the same file again); false: nothing to save.
  static edit(file, fn) {
    return withFile(file, async () => {
      const cfg = await IniFile.load(file);
      const r = fn(cfg);
      if (r && typeof r.then === 'function') throw new Error('IniFile.edit: fn must not be async');
      if (r !== false) await cfg.save();
      return cfg;
    });
  }

  // Iterate over key lines: yields {index, section, key, raw}
  *entries() {
    let section = '';
    for (let i = 0; i < this.lines.length; i++) {
      const line = this.lines[i];
      const t = line.trim();
      if (!t || t.startsWith(';') || t.startsWith('#')) continue;
      const name = sectionOf(line);
      if (name !== null) {
        section = name;
        continue;
      }
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const k = unescapeKey(line.slice(0, eq).trim());
      const key = section ? `${section}/${k}` : k;
      yield { index: i, section, key, raw: line.slice(eq + 1) };
    }
  }

  toObject() {
    const out = {};
    for (const e of this.entries()) out[e.key] = parseValue(e.raw);
    return out;
  }

  get(key, fallback = undefined) {
    let found;
    for (const e of this.entries()) if (e.key === key) found = e;
    if (!found) return fallback;
    return parseValue(found.raw);
  }

  has(key) {
    for (const e of this.entries()) if (e.key === key) return true;
    return false;
  }

  set(key, value) {
    const slash = key.indexOf('/');
    const section = slash === -1 ? '' : key.slice(0, slash);
    const subKey = slash === -1 ? key : key.slice(slash + 1);
    const lineText = `${escapeKey(subKey)}=${formatValue(value)}`;
    // (written twice, the last one counts: the others go)
    const at = [...this.entries()].filter((e) => e.key === key).map((e) => e.index);
    if (at.length) {
      this.lines[at.pop()] = lineText;
      for (const i of at.reverse()) this.lines.splice(i, 1);
      return;
    }
    // Not present: find the section block
    let sectionStart = -1;
    let sectionEnd = this.lines.length;
    let cur = null;
    let sawHeader = false;
    for (let i = 0; i < this.lines.length; i++) {
      const norm = sectionOf(this.lines[i]);
      if (norm !== null) {
        sawHeader = true;
        if (cur === section && sectionStart !== -1) {
          sectionEnd = i;
          break;
        }
        cur = norm;
        if (norm === section) sectionStart = i;
      }
    }
    if (sectionStart === -1 && section === '' && !sawHeader && this.lines.length) {
      // Legacy file without headers: keys at top level are General.
      this.lines.push(lineText);
      return;
    }
    if (sectionStart === -1) {
      if (section === '') {
        this.lines.unshift('[General]', lineText);
        if (this.lines.length > 2) this.lines.splice(2, 0, '');
      } else {
        if (this.lines.length && this.lines[this.lines.length - 1].trim() !== '') this.lines.push('');
        this.lines.push(`[${escapeKey(section)}]`, lineText);
      }
      return;
    }
    // insert before trailing blank lines of the section
    let insertAt = sectionEnd;
    while (insertAt - 1 > sectionStart && this.lines[insertAt - 1].trim() === '') insertAt--;
    this.lines.splice(insertAt, 0, lineText);
  }

  remove(key) {
    const idx = [];
    for (const e of this.entries()) if (e.key === key) idx.push(e.index);
    for (const i of idx.reverse()) this.lines.splice(i, 1);
  }

  // Every setting once and in a line of its own, written as the engine would,
  // so that what was read here is what the engine reads, whatever the file
  // looked like: a value over several lines, a name written twice (also in
  // another case: on Windows it is the same one), lines that are neither a
  // setting nor a section. An ordinary file stays as it is. True if it is not
  // what was in the file (also one of an older launcher, see oldLines).
  tidy() {
    const before = this.toString();
    const spelled = new Map();
    const last = new Map();
    for (const e of this.entries()) {
      const k = e.key.toLowerCase();
      if (!spelled.has(k)) spelled.set(k, e.key);
      if (spelled.get(k) === e.key) last.set(e.key, e);
    }
    const kept = new Map([...last.values()].map((e) => [e.index, e]));
    const lines = [];
    this.lines.forEach((line, i) => {
      const section = sectionOf(line);
      const e = kept.get(i);
      if (section !== null) lines.push(`[${section === '' ? 'General' : section.toLowerCase() === 'general' ? '%General' : escapeKey(section)}]`);
      else if (e) lines.push(`${escapeKey(e.section ? e.key.slice(e.section.length + 1) : e.key)}=${plainValue(e.raw)}`);
      else if (!line.trim()) lines.push('');
    });
    this.lines = lines;
    return this.toString() !== before || (this.old && lines.length > 0);
  }

  toString() {
    return this.lines.join(this.eol) + this.eol;
  }

  async save(file = this.file) {
    // (a new one: without its version the engine would read it as an older launcher's)
    if (!this.has('ConfigVersion')) this.set('ConfigVersion', '1.3');
    if (this.damaged && file === this.file) {
      await setAside(file);
      this.damaged = false;
    }
    // (the engine's settings may hold keys of the person's)
    await writeFileAtomic(file, this.toString(), { durable: true, ...(path.basename(file) === 'prismlauncher.cfg' ? { mode: 0o600 } : {}) });
  }
}

// Helpers to coerce values
function asBool(v, def = false) {
  if (v === undefined || v === null || v === '') return def;
  if (typeof v === 'boolean') return v;
  return String(v).toLowerCase() === 'true' || v === '1';
}
function asInt(v, def = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}
function asList(v) {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

module.exports = { IniFile, qtBool, asText, parseValue, formatValue, escapeString, escapeKey, unescapeKey, asBool, asInt, asList };
