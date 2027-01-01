// "1 archivos", "Recibido 1 veces": a text that counts something needs one of
// its own for a single one, chosen beside it (n === 1 ? t('1 …') : t('{n} …')).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
// what is never one, or reads right with one
const NOT_ONE = [
  'Mover {n} elementos', // (one goes by its name)
  'Estos {n} perfiles se borran para siempre, con sus mundos, mods y capturas. No van a la papelera.',
  'El servidor tiene más de {n} mods: solo se buscaron los primeros.', // (a limit)
  'El texto se recortó: caben {n} caracteres.', // (a limit)
  '{n} chunks', // (two or more)
  'No se agregaron {n} archivos: {list}', // (more than three)
  '{n} de {total} elegidos',
  '{n} de {total} mods van al servidor',
  '{n} perfiles comparten {o} y {s}.',
  '{n} activados', // (changesLabel in format.js chooses between the two it is given)
  '{n} archivos de ajustes',
  'En línea · {n} ms', // (milliseconds)
  // (these say which ones after the number)
  '{n} perfiles no se pudieron mover: {list}',
];

test('texts that count have their own for one', () => {
  const missing = [];
  for (const f of fs.readdirSync(SRC, { recursive: true })) {
    if (!/\.jsx?$/.test(f) || /i18n(-\w+)?\.js$/.test(f)) continue;
    const text = fs.readFileSync(path.join(SRC, f), 'utf8');
    for (const m of text.matchAll(/\b(?:tr?|UserError)\(\s*(['"])((?:(?!\1).)*?\{(\w+)\}(?: de \{\w+\})? [a-záéíóúñ]+s\b(?:(?!\1).)*)\1/g)) {
      if (!/^(n|d|count|total)$/.test(m[3]) || NOT_ONE.includes(m[2]) || /^y \{n\} más$|\{list\} y \{n\} más|\{n\} más populares/.test(m[2])) continue;
      const before = text.slice(Math.max(0, m.index - 320), m.index);
      if (/[=!]== 1\b|> 1\b|\bone\b/.test(before)) continue;
      missing.push(`${f}:${text.slice(0, m.index).split('\n').length} ${m[2]}`);
    }
  }
  assert.deepEqual(missing, []);
});
