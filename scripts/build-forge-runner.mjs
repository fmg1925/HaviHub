// Builds build/forge/HavihubForgeInstall.java for Java 8 and writes the
// class into src/main/prism/forgerunner.js (see that file). Needs a JDK
// (javac) that can still build for Java 8 (JDK 11 to 21).
//   node scripts/build-forge-runner.mjs [path/to/javac]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const javac = process.argv[2] || 'javac';
const out = mkdtempSync(path.join(tmpdir(), 'havihub-forge-'));
try {
  execFileSync(javac, ['--release', '8', '-g:none', '-Xlint:-options', '-d', out, path.join(root, 'build', 'forge', 'HavihubForgeInstall.java')], { stdio: 'inherit' });
  const b64 = readFileSync(path.join(out, 'HavihubForgeInstall.class')).toString('base64');
  const lines = b64.match(/.{1,100}/g).map((l) => `  '${l}',`).join('\n');
  writeFileSync(
    path.join(root, 'src', 'main', 'prism', 'forgerunner.js'),
    `// Made by scripts/build-forge-runner.mjs from build/forge/HavihubForgeInstall.java
// (Java 8 class file, base64): Forge's install step, run outside the sandbox
// (forgeinstall.js). Not to be changed by hand.
module.exports = {
  NAME: 'HavihubForgeInstall',
  CLASS: [
${lines}
  ].join(''),
};
`,
  );
  console.log('src/main/prism/forgerunner.js');
} finally {
  rmSync(out, { recursive: true, force: true });
}
