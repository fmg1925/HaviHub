// The version number of a build of Havi Hub: MAJOR.MINOR.PATCH.
//
//   MAJOR.MINOR  set by hand in package.json ("version": "1.7.0"), when a
//                version brings something big (MINOR) or breaks with the past
//                (MAJOR); PATCH is then written as 0.
//   PATCH        counted by itself: how many commits main has had since the
//                commit that last changed that line of package.json. Every
//                change that goes into main is one commit (auto-merge.yml
//                squashes each branch), so each one gets the next number and
//                no two builds of different code share a version.
//
// A build of a tag (vX.Y.Z, release.yml) takes the tag's version. Without git
// (a folder downloaded as a .zip) the version is package.json's as it is.
//
//   node scripts/version.cjs     prints it
//   node scripts/version.cjs --notes     whether its release notes are written (docs/publicar.md)
//   require('./version.cjs').appVersion()
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function git(args) {
  return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}

// "1.7.0" -> [1, 7, 0]; anything else -> null
function parse(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// The tag being built, when the build is of a tag such as v1.7.3 (GitHub Actions)
function tagVersion(env = process.env) {
  const ref = env.GITHUB_REF || '';
  const m = /^refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(ref);
  return m ? m[1] : '';
}

// Commits since the one that last changed package.json's "version" line, or
// null when git can't tell (no git, no history)
function patchFromGit() {
  try {
    // a checkout of only the last commit (actions/checkout) has no history to count
    if (git(['rev-parse', '--is-shallow-repository']) === 'true') {
      try {
        git(['fetch', '--quiet', '--unshallow']);
      } catch {
        return null;
      }
    }
    const base = git(['log', '-1', '--format=%H', '-G', '^\\s*"version":', '--', 'package.json']);
    if (!base) return null;
    return Number(git(['rev-list', '--count', `${base}..HEAD`]));
  } catch {
    return null;
  }
}

function appVersion({ env = process.env, gitPatch = patchFromGit } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const tag = tagVersion(env);
  if (tag) return tag;
  const v = parse(pkg.version);
  if (!v) return pkg.version;
  const n = gitPatch();
  if (n === null || !Number.isFinite(n)) return pkg.version;
  return `${v[0]}.${v[1]}.${v[2] + n}`;
}

// The notes release.yml puts on this version's page (1.7.0 is 1.7.md)
function notesOf(version) {
  return [version, version.replace(/\.0$/, '')].map((v) => `docs/releases/${v}.md`).find((f) => fs.existsSync(path.join(root, f))) || '';
}

if (require.main === module) {
  const v = appVersion();
  if (process.argv.includes('--notes')) {
    const notes = notesOf(v);
    process.stdout.write(notes ? `${v}: ${notes}\n` : `${v} would be released without notes: docs/releases/${v}.md is not there\n`);
    process.exitCode = notes ? 0 : 1;
  } else process.stdout.write(v + '\n');
}

module.exports = { appVersion, tagVersion, parse, notesOf };
