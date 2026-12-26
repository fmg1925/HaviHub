// The list under the line: the commands, or the profiles after a command
// that takes one.
const { t, clean } = require('./text');
const { rank, resolve } = require('./names');

const gameOf = (i) => (i.broken ? t('dañado: {why}', { why: clean(i.broken) }) : [i.mcVersion, i.loader && i.loader.name].filter(Boolean).map(clean).join(' '));

// value: what completing writes; label and hint: what the list shows
function suggest(text, { commands, instances }) {
  const m = /^\/(\S*)(?:\s+(.*))?$/s.exec(text);
  if (!m) return null;
  const typed = m[1].toLowerCase();
  let kind = 'command';
  let items;
  let same = false; // the whole name of several: none of them is the one meant
  if (/\s/.test(text)) {
    const command = commands.find((c) => c.name === typed);
    if (!command || command.arg !== 'profile') return null;
    kind = 'profile';
    const said = m[2] && m[2].trim() ? resolve(instances, m[2]) : {};
    same = Boolean(said.same);
    const list = rank(instances, m[2] || '');
    if (said.found) list.sort((a, b) => (b === said.found) - (a === said.found));
    items = list.map((i) => {
      const name = clean(i.name).trim();
      const { found } = resolve(instances, name);
      // (its name says another one, or several: its folder)
      if (name && found && found.id === i.id) return { value: name, label: name, hint: gameOf(i) };
      return { value: `${clean(i.id)}/`, label: `${clean(i.id)}/`, hint: [name, gameOf(i)].filter(Boolean).join(' · ') };
    });
  } else items = commands.filter((c) => c.name.startsWith(typed)).map((c) => ({ value: `/${c.name}`, label: `/${c.name}`, hint: c.summary(), arg: c.arg }));
  return items.length ? { kind, items, same } : null;
}

module.exports = { suggest };
