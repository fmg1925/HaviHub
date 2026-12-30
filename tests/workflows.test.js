// What GitHub runs for this repository (.github/workflows): the packages of npm
// and pip run code of others, so a job with them can't change the repository,
// and every action and package is always the same files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', '.github', 'workflows');
const flows = fs.readdirSync(dir).filter((f) => f.endsWith('.yml')).map((f) => ({ f, text: fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r/g, '').replace(/^\s*#.*\n/gm, '') }));
const jobsOf = (text) => {
  const jobs = text.slice(text.search(/^jobs:$/m)).split(/^ {2}(?=[\w-]+:$)/m).slice(1);
  return jobs.map((body) => ({ name: body.slice(0, body.indexOf(':')), body }));
};

test('a job that runs packages can only read the repository', () => {
  let seen = 0;
  for (const { f, text } of flows) {
    assert.match(text, /^permissions:\n {2}contents: read\n(?! )/m, `${f}: by default, only to read`);
    for (const { name, body } of jobsOf(text)) {
      if (!/\b(npm|npx|pip) /.test(body)) continue;
      seen++;
      assert.doesNotMatch(body, /:\s*write\b/, `${f}: ${name}`);
      // nor has it the token at hand: at most, a step of its own before them
      assert.doesNotMatch(body.split('steps:')[0], /github\.token|GITHUB_TOKEN/, `${f}: ${name}`);
      for (const step of body.split(/^ {6}- /m).slice(1)) if (/\b(npm|npx|pip) /.test(step)) assert.doesNotMatch(step, /github\.token|GITHUB_TOKEN/, `${f}: ${name}`);
    }
  }
  assert.ok(seen >= 4, `${seen} jobs`);
});

test('actions and packages are always the same files', () => {
  for (const { f, text } of flows) {
    for (const [, what] of text.matchAll(/uses:\s*(\S+)/g)) if (!what.startsWith('./')) assert.match(what, /@[0-9a-f]{40}$/, `${f}: ${what}`);
    for (const line of text.split('\n').filter((l) => /\bpip install\b/.test(l))) assert.match(line, /--require-hashes/, `${f}: ${line.trim()}`);
    assert.doesNotMatch(text, /\bnpm install\b/, `${f}: npm ci takes what package-lock.json says`);
  }
});

test('only what an administrator pushed goes to main by itself', () => {
  const { text } = flows.find((x) => x.f === 'auto-merge.yml');
  const jobs = Object.fromEntries(jobsOf(text).map((j) => [j.name, j.body]));
  assert.match(jobs.test, /needs: who\n[^]*needs\.who\.outputs\.admin == '1'/);
  assert.match(jobs.merge, /needs: test\n[^]*needs\.test\.outputs\.merged == '1'/);
  assert.match(jobs.merge, /TESTED_TREE/);
});
