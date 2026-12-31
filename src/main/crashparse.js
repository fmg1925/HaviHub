// What a crash file says, taken apart: so that the crash doctor (crashdoctor.js)
// looks for each thing where it means something. A driver's name in the list of
// loaded libraries, an old warning at the start of a long log or a mod in the
// list of mods are not why the game closed.
//
// parseCrash(text) → {
//   kind: 'jvm' (Java's hs_err_pid file) | 'report' (Minecraft's) | 'log'
//   scope        the part that is about the crash itself, as text
//   description  a report's "Description: …"
//   chain        [{ cls, msg, frames: [text] }]: the exception and its causes
//   thing        { type, id, at }: the entity or block a report was at
//   frame        a Java crash's "Problematic frame": { lib, java }
//   stack        its other frames, as text; noMemory: the system had none left
// }
const MAX_FRAMES = 120;
const LINE = 2000;

const EXCEPTION = /^(?:Caused by: |Exception in thread "[^"]{0,100}" |Suppressed: )?((?:[A-Za-z_$][\w$]*\.)+[A-Z][\w$]*)(?:: (.*))?$/;
const NAMES_ERROR = /(?:Exception|Error|Failure|Throwable|Death|Interruption|Crash)\w*$/;

// The exception and what caused it, from its first line on; another exception
// after it (its cause isn't) ends it
function chainOf(lines) {
  const chain = [];
  let blank = 0;
  for (const raw of lines) {
    const l = raw.slice(0, LINE);
    const frame = /^\s*at (.+)$/.exec(l);
    if (frame) {
      const last = chain[chain.length - 1];
      if (last && !last.skip && last.frames.length < MAX_FRAMES) last.frames.push(frame[1]);
      blank = 0;
      continue;
    }
    const t = l.trim();
    const m = EXCEPTION.exec(t);
    if (m && NAMES_ERROR.test(m[1])) {
      const cause = t.startsWith('Caused by: ');
      if (chain.length && !cause && !t.startsWith('Suppressed: ') && chain[chain.length - 1].frames.length) break;
      // (what went wrong while closing something isn't the reason)
      chain.push({ cls: m[1], msg: m[2] || '', frames: [], skip: t.startsWith('Suppressed: ') });
      blank = 0;
      continue;
    }
    if (!chain.length) continue;
    // the rest of a message of several lines, "... 12 more"
    const last = chain[chain.length - 1];
    if (!t && last.frames.length && ++blank >= 1) break;
    if (t && !last.frames.length && last.msg.length < LINE) last.msg += `\n${t}`;
  }
  const out = chain.filter((e) => !e.skip);
  if (out.length) return out;
  // (its lines alone, with no exception's name)
  const frames = lines.map((l) => /^\s*at (.+)$/.exec(l.slice(0, LINE))).filter(Boolean).slice(0, MAX_FRAMES).map((m) => m[1]);
  return frames.length ? [{ cls: '', msg: '', frames }] : [];
}

// where a log says that the game fell: the last of these lines
const FELL = /\/FATAL\]|Exception in thread "|(?:Unreported|Reported) exception thrown|Minecraft (?:has )?crashed|#@!@# Game crashed|Encountered an unexpected exception|Failed to start (?:the )?(?:game|minecraft)|Incompatible mods?(?: set)?(?: found)?!|Error (?:during|occurred during) (?:pre-)?(?:loading|initialization)|Could not (?:execute entrypoint|create the Java Virtual Machine)/i;
const BACK = 3; // lines before it
const MAX_BLOCK = 500;
const TAIL = 150;

function logScope(text) {
  const lines = text.split(/\r?\n/);
  let at = -1;
  // (not the chat, where anyone writes)
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (FELL.test(lines[i].slice(0, LINE)) && !lines[i].includes('[CHAT]')) at = i;
  if (at < 0) return lines.slice(-TAIL).filter((l) => !l.includes('[CHAT]'));
  // several of them together are one: its first line
  while (at > 0) {
    const from = Math.max(0, at - 40);
    const k = lines.slice(from, at).findIndex((l) => FELL.test(l.slice(0, LINE)) && !l.includes('[CHAT]'));
    if (k < 0) break;
    at = from + k;
  }
  return lines.slice(Math.max(0, at - BACK), at + MAX_BLOCK).filter((l) => !l.includes('[CHAT]'));
}

const ID = /[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,100}/;
const section = (text, name) => {
  const m = new RegExp(`^-- ${name} --\\s*$([\\s\\S]*?)(?=^-- |(?![\\s\\S]))`, 'm').exec(text);
  return m ? m[1] : '';
};

// the entity, block or item the game was at: its id ("create:belt") and place
function thingOf(text) {
  for (const [name, type] of [['Entity being (?:ticked|rendered)', 'entity'], ['Block entity being ticked', 'block'], ['Block Entity Details', 'block'], ['Block being ticked', 'block'], ['Player being ticked', 'player'], ['Feature', 'feature']]) {
    const s = section(text, name);
    if (!s) continue;
    const id = new RegExp(`(?:Entity Type|Name|Block|Type|Feature): (${ID.source})`).exec(s);
    const at = /(?:Block location: World|Entity's Block location: World|World): \((-?\d{1,8}),\s?(-?\d{1,5}),\s?(-?\d{1,8})\)/.exec(s);
    return { type, id: id ? id[1] : '', at: at ? `${at[1]} ${at[2]} ${at[3]}` : '' };
  }
  return null;
}

function parseReport(text) {
  const all = text.slice(text.lastIndexOf('---- Minecraft Crash Report ----'));
  const system = all.search(/^-- System Details --\s*$/m);
  const scope = system >= 0 ? all.slice(0, system) : all.slice(0, 128 * 1024);
  const detail = scope.search(/^A detailed walkthrough of the error/m);
  const head = detail >= 0 ? scope.slice(0, detail) : scope;
  const d = /^Description: ([^\r\n]{0,300})/m.exec(head);
  return { kind: 'report', scope, description: d ? d[1].trim() : '', chain: chainOf(head.split(/\r?\n/)), thing: thingOf(scope), system: system >= 0 ? all.slice(system) : '' };
}

// Java's own file: only its summary and the stack of the thread that fell
// (after them come every library loaded, the computer and its variables)
function parseJvm(text) {
  const head = text.slice(0, 256 * 1024);
  const f = /^# Problematic frame:\s*\r?\n# ([^\r\n]{0,500})/m.exec(head);
  const line = f ? f[1] : (/^# ([CVJj]  ?[^\r\n]{0,500})/m.exec(head) || ['', ''])[1];
  const lib = /\[([^\]+]{1,200})(?:\+0x[0-9a-f]+)?\]/i.exec(line);
  const between = (from) => {
    const i = head.search(from);
    if (i < 0) return '';
    const rest = head.slice(i);
    const end = rest.search(/\r?\n\s*\r?\n/);
    return end < 0 ? rest.slice(0, 20000) : rest.slice(0, end);
  };
  const native = between(/^Native frames:/m);
  const java = between(/^Java frames:/m);
  return {
    kind: 'jvm',
    scope: `${line}\n${native}\n${java}`,
    description: '',
    chain: [],
    thing: null,
    frame: { lib: lib ? lib[1].split(/[\\/]/).pop() : '', java: /^[Jj] /.test(line) },
    libs: [...native.matchAll(/\[([^\]+\r\n]{1,200})\+0x/g)].map((m) => m[1].split(/[\\/]/).pop()),
    stack: java
      .split(/\r?\n/)
      .map((l) => /^[jJ]\s+(?:\d+ (?:%\s*)?(?:[!bsn]\s*)*(?:c[12]\s+)?)?([\w$.]+(?:\.<?\w+>?))/.exec(l))
      .filter(Boolean)
      .map((m) => m[1]),
    noMemory: /There is insufficient memory for the Java Runtime Environment/.test(head),
  };
}

function parseCrash(text) {
  const s = String(text || '');
  if (/^# (?:A fatal error has been detected by the Java Runtime|There is insufficient memory for the Java Runtime)/m.test(s) && !s.includes('---- Minecraft Crash Report ----')) return parseJvm(s);
  if (s.includes('---- Minecraft Crash Report ----')) return parseReport(s);
  const lines = logScope(s);
  return { kind: 'log', scope: lines.join('\n'), description: '', chain: chainOf(lines), thing: null };
}

module.exports = { parseCrash, chainOf };
