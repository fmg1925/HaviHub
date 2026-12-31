// The list of everything in Ajustes, for its search box, read from the page
// itself (src/renderer/pages/Settings.jsx) so that no setting is ever missing:
//   node scripts/settings-index.mjs           writes src/renderer/lib/settings-index.js
//   node scripts/settings-index.mjs --check   says whether it is up to date (tests)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(root, 'src/renderer/lib/settings-index.js');
const src = fs.readFileSync(path.join(root, 'src/renderer/pages/Settings.jsx'), 'utf8');

// the functions of the page that are part of a section ("" : not of one)
const OWNER = {
  MicrosoftAppSection: 'advanced', EnvOverrides: 'java', LaunchBehavior: 'launcher', SharedGameSettings: 'minecraft',
  AppUpdate: 'launcher', AppUpdateNotice: 'launcher', EngineStatus: 'launcher', EngineVersion: 'launcher', SyncSummary: 'launcher', LauncherSection: 'launcher',
  DownloadsPage: 'downloads', DownloadsSection: 'downloads', StoreSection: 'downloads', LinuxMenuSection: 'launcher', HiddenProjectsSection: 'addons',
  SeasonThemeChoice: 'themes', ThemeSection: 'themes', SeasonsSection: 'themes', SandboxSection: 'privacy', DiscordSection: 'privacy',
  DiagnosticsSection: 'advanced', AdvancedSection: 'advanced', AccountsSection: 'accounts', KeyBindings: 'minecraft', SpaceSection: 'downloads',
};
// said by the page and not settings of their own
const SKIP = new Set(['Cerrar', 'Elegir…', 'Restablecer', 'Volver a la tecla predeterminada', 'Quitar cuenta', 'Ajustes']);

const text = (s) => s.replace(/\\(['"`\\])/g, '$1');
const found = [];
const unknown = new Set();
function read(code, section) {
  let title = '';
  // titles, labels and what each says of itself, as they come
  for (const m of code.matchAll(/<(Section|Field|Toggle|Input|CommitInput|LibraryPath|SeasonOpacity|h1|h4|span)\b([^>]*?(?:=>[^>]*?)*?)>(?:\{t\('((?:\\.|[^'\\])*)'\)\})?/gs)) {
    const [, tag, attrs, inner] = m;
    const attr = (n) => (new RegExp(`\\b${n}=\\{[^}]*?t\\('((?:\\\\.|[^'\\\\])*)'`).exec(attrs) || [])[1];
    const literal = (/\blabel="([^"]+)"/.exec(attrs) || [])[1];
    const name = tag === 'Section' || tag === 'SeasonOpacity' ? attr('title') : tag === 'h4' ? inner : tag === 'h1' ? undefined : tag === 'span' ? (/className="label"/.test(attrs) ? inner : undefined) : attr('label') || literal;
    if (!name || SKIP.has(text(name))) continue;
    if (tag === 'Section') title = text(name);
    const about = [attr('desc'), attr('hint')].filter(Boolean).map(text).join(' ');
    if (found.some((f) => f[0] === section && f[2] === text(name))) continue;
    found.push([section, title === text(name) ? '' : title, text(name), about]);
  }
}

const parts = src.split(/^(?=(?:export default )?function [A-Z])/m);
for (const p of parts) {
  const name = (/^(?:export default )?function ([A-Za-z]+)/.exec(p) || [])[1];
  if (!name) continue;
  if (name === 'Settings') {
    const at = [...p.matchAll(/\{section === '(\w+)' \? /g)];
    at.forEach((m, i) => read(p.slice(m.index, at[i + 1] ? at[i + 1].index : undefined), m[1]));
  } else if (OWNER[name]) read(p, OWNER[name]);
  else if (/<(Section|Field)\b[^>]*\bt\('/.test(p) && !['Section', 'LicensesDialog'].includes(name)) unknown.add(name);
}
if (unknown.size) {
  console.error(`Not in a section (add them to OWNER in scripts/settings-index.mjs): ${[...unknown].join(', ')}`);
  process.exit(1);
}
const out = `// Written by scripts/settings-index.mjs from pages/Settings.jsx: don't change it
// by hand. [section, the title it is under, its name, what it says of itself]
export default ${JSON.stringify(found, null, 1).replace(/\[\n {2}/g, '[').replace(/,\n {2}"/g, ', "').replace(/\n \]/g, ']')};
`;
if (process.argv.includes('--check')) {
  const same = fs.existsSync(outFile) && fs.readFileSync(outFile, 'utf8') === out;
  if (!same) console.error('The index of Ajustes is not up to date: node scripts/settings-index.mjs');
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(outFile, out);
console.log(`${found.length} settings`);
