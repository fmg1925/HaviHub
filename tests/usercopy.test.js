// The texts people read: short and to the point. The app is not the
// subject of every sentence ("Havi Hub guarda…", "Havi Hub abre…"), and
// no text talks about the project's files (src/…) or field names.
// The texts are found the way scripts/i18n/gen.mjs finds them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function sources(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(jsx?|mjs)$/.test(e.name) && !p.includes('i18n-en')) out.push(p);
    }
  })(path.join(root, dir));
  return out;
}

function texts() {
  const list = [];
  const collect = (files, re) => {
    for (const f of files) {
      const s = fs.readFileSync(f, 'utf8');
      for (const m of s.matchAll(re)) list.push({ file: path.relative(root, f), text: m[2].replace(/\\(['"`\\])/g, '$1') });
    }
  };
  collect(sources('src/renderer'), /\bt\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g);
  collect([...sources('src/main'), ...sources('src/shared')], /\b(?:tr|UserError)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g);
  return list;
}

// "Havi Hub" followed by what it does
const SUBJECT = /\bHavi Hub (busca|guarda|anota|abre|abrirá|prueba|te|no|está|mira|dedujo|descarga|usa|puede|pone|deja|lo|los|la|las|se|elige|inicia|revisa|sigue|ya|detectó|necesita|empezará|todavía|volverá|solo|ahora)(?!\p{L})/u;

// where the app itself is what the sentence is about
const ALLOWED = [
  /^Havi Hub es /, // what it is (Ayuda, Acerca de, the license)
  /Havi Hub no es Prism Launcher/, // legal notice
  /Havi Hub no está afiliado/, // legal notice
  /^Havi Hub no envía estadísticas/, // the privacy promise
];

test('no text has "Havi Hub" as the one doing things', () => {
  const bad = texts().filter((x) => SUBJECT.test(x.text) && !ALLOWED.some((r) => r.test(x.text)));
  assert.deepEqual(bad.map((x) => `${x.file}: ${x.text.slice(0, 90)}`), []);
});

test('no text talks about the project files or field names', () => {
  const bad = texts().filter((x) => /\bsrc\/|\(evidence\)/.test(x.text));
  assert.deepEqual(bad.map((x) => `${x.file}: ${x.text.slice(0, 90)}`), []);
});
