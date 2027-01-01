// A bug report written in Havi Hub: the GitHub issue it opens (the repository's
// "bug" form, already filled in) and the same report as a message to paste in
// the #havihub-reports channel of Havi Hub's Discord. Pure: the report dialog
// gives it what the user wrote and what Havi Hub knows about this computer.
//
// report: { title, what, steps, version, install, os, layout, profile, log }
//   install: 'setup' | 'portable' | 'appimage' | 'deb' | 'source' | '' (unknown)
//   layout: 'curseforge' | 'modrinth'
//   log: the mclo.gs link of the profile's log, or ''

const REPO = 'https://github.com/havihub/HaviHub';
const DISCORD_INVITE = 'https://discord.gg/PFtMpSjsU3';
const DISCORD_CHANNEL = '#havihub-reports';

// The first line of every message for Discord. The channel only keeps messages
// that start with it (a bot there deletes the rest), so it never changes with
// the language or the version.
const DISCORD_HEADER = '🐞 **Havi Hub Report**';
// What Discord accepts in one message
const DISCORD_MAX = 2000;

// The options of the "Cómo lo instalaste" list in the three GitHub forms
// (.github/ISSUE_TEMPLATE/bug_report.yml, bug_report_en.yml and bug_report_pt.yml), word for word
const INSTALL = {
  setup: ['Instalador de Windows (Setup.exe)', 'Windows installer (Setup.exe)', 'Instalador do Windows (Setup.exe)'],
  portable: ['Windows portable (.exe o .zip)', 'Windows portable (.exe or .zip)', 'Windows portátil (.exe ou .zip)'],
  appimage: ['AppImage de Linux', 'Linux AppImage', 'AppImage do Linux'],
  deb: ['Paquete .deb de Linux', 'Linux .deb package', 'Pacote .deb do Linux'],
  source: ['Compilado desde el código', 'Built from source', 'Compilado a partir do código'],
};
const LAYOUT = { curseforge: 'CurseForge', modrinth: 'Modrinth' };

const LABELS = {
  es: { what: 'Qué pasó', steps: 'Cómo hacer que vuelva a pasar', version: 'Versión', install: 'Instalación', os: 'Sistema', layout: 'Diseño', profile: 'Perfil', log: 'Log' },
  pt: { what: 'O que aconteceu', steps: 'Como fazer acontecer de novo', version: 'Versão', install: 'Instalação', os: 'Sistema', layout: 'Layout', profile: 'Perfil', log: 'Log' },
  en: { what: 'What happened', steps: 'How to make it happen again', version: 'Version', install: 'Installed as', os: 'System', layout: 'Layout', profile: 'Profile', log: 'Log' },
};

// The longest texts the dialog takes, so the GitHub link stays well under
// the length browsers and GitHub accept
const LIMITS = { title: 120, what: 3000, steps: 1500, profile: 200 };

const lang = (l) => (l === 'es' ? 'es' : l === 'pt' ? 'pt' : 'en');
const clean = (s, max) => String(s || '').trim().slice(0, max);

function installLabel(install, l) {
  const o = INSTALL[install];
  return o ? o[['es', 'en', 'pt'].indexOf(lang(l))] : '';
}

function layoutLabel(layout) {
  return LAYOUT[layout] || '';
}

// The link that opens the repository's bug form with every field filled in
function issueUrl(report, l) {
  const r = report || {};
  const q = new URLSearchParams();
  q.set('template', { es: 'bug_report.yml', en: 'bug_report_en.yml', pt: 'bug_report_pt.yml' }[lang(l)]);
  const title = clean(r.title, LIMITS.title);
  if (title) q.set('title', title);
  const fields = {
    what: clean(r.what, LIMITS.what),
    steps: clean(r.steps, LIMITS.steps),
    version: clean(r.version, 40),
    install: installLabel(r.install, l),
    os: clean(r.os, 120),
    layout: layoutLabel(r.layout),
    profile: clean(r.profile, LIMITS.profile),
    logs: clean(r.log, 200),
  };
  for (const [k, v] of Object.entries(fields)) if (v) q.set(k, v);
  return `${REPO}/issues/new?${q.toString()}`;
}

// Cuts a text to n characters, ending in "…" when it was longer
function cut(s, n) {
  if (s.length <= n) return s;
  return n <= 1 ? '' : `${s.slice(0, n - 1).trimEnd()}…`;
}

// The report as one Discord message (2000 characters at most): the header,
// the title, what the user wrote and the details, one per line
function discordText(report, l) {
  const r = report || {};
  const L = LABELS[lang(l)];
  const title = clean(r.title, LIMITS.title);
  let what = clean(r.what, LIMITS.what);
  let steps = clean(r.steps, LIMITS.steps);
  const details = [
    [L.version, clean(r.version, 40)],
    [L.install, installLabel(r.install, l)],
    [L.os, clean(r.os, 120)],
    [L.layout, layoutLabel(r.layout)],
    [L.profile, clean(r.profile, LIMITS.profile)],
    [L.log, clean(r.log, 200)],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `**${k}:** ${v}`);

  const build = () =>
    [
      DISCORD_HEADER,
      title ? `## ${title}` : null,
      what ? `**${L.what}:**\n${what}` : null,
      steps ? `**${L.steps}:**\n${steps}` : null,
      details.join('\n'),
    ]
      .filter((x) => x)
      .join('\n\n');

  // too long for one message: shorten the steps first, then what happened
  let text = build();
  let over = text.length - DISCORD_MAX;
  if (over > 0 && steps) {
    const keep = Math.max(0, steps.length - over);
    steps = keep >= 40 ? cut(steps, keep) : '';
    text = build();
    over = text.length - DISCORD_MAX;
  }
  if (over > 0 && what) {
    what = cut(what, Math.max(1, what.length - over));
    text = build();
  }
  return text.slice(0, DISCORD_MAX);
}

module.exports = { REPO, DISCORD_INVITE, DISCORD_CHANNEL, DISCORD_HEADER, DISCORD_MAX, INSTALL, LIMITS, issueUrl, discordText, installLabel, layoutLabel };
