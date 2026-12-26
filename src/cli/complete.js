// The list under the line: the commands, or the profiles after a command
// that takes one. The bar in front of a command may be left out.
const { t, clean } = require('./text');
const { rank, resolve } = require('./names');

const gameOf = (i) => (i.broken ? t('dañado: {why}', { why: clean(i.broken) }) : [i.mcVersion, i.loader && i.loader.name].filter(Boolean).map(clean).join(' '));

// value: what completing writes; label and hint: what the list shows
function suggest(text, { commands, instances }) {
  const m = /^(\/?)(\S*)(?:\s+(.*))?$/s.exec(text);
  if (!m || !(m[1] || m[2])) return null;
  const [, bar, word, name = ''] = m;
  const typed = word.toLowerCase();
  let kind = 'command';
  let items;
  let same = false; // the whole name of several: none of them is the one meant
  if (/\s/.test(text)) {
    const command = commands.find((c) => c.name === typed);
    if (!command || command.arg !== 'profile') return null;
    kind = 'profile';
    const said = name.trim() ? resolve(instances, name) : {};
    same = Boolean(said.same);
    const list = rank(instances, name);
    if (said.found) list.sort((a, b) => (b === said.found) - (a === said.found));
    items = list.map((i) => {
      const called = clean(i.name).trim();
      const { found } = resolve(instances, called);
      // (its name says another one, or several: its folder)
      if (called && found && found.id === i.id) return { value: called, label: called, hint: gameOf(i) };
      return { value: `${clean(i.id)}/`, label: `${clean(i.id)}/`, hint: [called, gameOf(i)].filter(Boolean).join(' · ') };
    });
  } else items = commands.filter((c) => c.name.startsWith(typed)).map((c) => ({ value: `${bar}${c.name}`, label: `${bar}${c.name}`, hint: c.summary(), arg: c.arg }));
  return items.length ? { kind, items, same } : null;
}

module.exports = { suggest, gameOf };
