// Builds build/helper/havihub-windows.exe (the engine window helper) and
// build/helper/havihub-sandbox.exe (the game sandbox, src/main/sandbox.js),
// Windows only, with Zig's C compiler, which cross-compiles from Linux too:
//   pip install ziglang   (or have "zig" on PATH)
//   node scripts/build-helper.mjs [--test]
// --test also builds build/helper/test/*.exe (used by scripts/helper-test.mjs).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'build', 'helper');

function zig() {
  for (const [cmd, pre] of [
    ['zig', []],
    ['python3', ['-m', 'ziglang']],
    ['python', ['-m', 'ziglang']],
  ]) {
    try {
      execFileSync(cmd, [...pre, 'version'], { stdio: 'ignore' });
      return [cmd, pre];
    } catch {
      /* try the next one */
    }
  }
  throw new Error('Zig no está instalado (pip install ziglang)');
}

// Both say the version of the Havi Hub they come with, as every program of it
// does: an antivirus trusts less one that doesn't say who it is.
const version = createRequire(import.meta.url)('./version.cjs').appVersion();
function resources(name) {
  const text = fs.readFileSync(path.join(dir, `${name}.rc`), 'utf8');
  const made = `${name}.made.rc`;
  fs.writeFileSync(path.join(dir, made), text.replaceAll('0,0,0,0', `${version.split('.').join(',')},0`).replaceAll('"0.0.0"', `"${version}"`));
  return made;
}

const [cmd, pre] = zig();
const cc = (args) => execFileSync(cmd, [...pre, 'cc', '-target', 'x86_64-windows-gnu', ...args], { cwd: dir, stdio: 'inherit' });

cc(['-Os', '-s', '-Wall', 'havihub-windows.c', resources('havihub-windows'), '-o', 'havihub-windows.exe', '-luser32', '-lshell32', '-lole32', '-Wl,--subsystem,windows']);
console.log('built', path.join(dir, 'havihub-windows.exe'), fs.statSync(path.join(dir, 'havihub-windows.exe')).size, 'bytes');
cc(['-Os', '-s', '-Wall', 'havihub-sandbox.c', resources('havihub-sandbox'), '-o', 'havihub-sandbox.exe', '-luserenv', '-ladvapi32', '-lshell32', '-luser32', '-lole32', '-lshlwapi', '-Wl,--subsystem,windows']);
console.log('built', path.join(dir, 'havihub-sandbox.exe'), fs.statSync(path.join(dir, 'havihub-sandbox.exe')).size, 'bytes');

for (const n of ['havihub-windows', 'havihub-sandbox']) fs.rmSync(path.join(dir, `${n}.made.rc`), { force: true });

// (and Qt's plugin that comes with them, scripts/fetch-offscreen.mjs)
execFileSync(process.execPath, [path.join(root, 'scripts', 'fetch-offscreen.mjs')], { stdio: 'inherit' });

if (process.argv.includes('--test')) {
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  cc(['-O1', '-Wall', 'test/fakeprism.c', '-o', 'test/prismlauncher.exe', '-luser32', '-lshell32']);
  cc(['-O1', '-Wall', '-DHH_TEST_MAIN', 'test/rewrite-test.c', '-o', 'test/rewrite-test.exe', '-luser32', '-lshell32', '-lole32']);
  cc(['-O1', '-Wall', 'test/relay-test.c', '-o', 'test/relay-test.exe', '-luserenv', '-ladvapi32', '-lshell32', '-luser32', '-lole32', '-lshlwapi']);
  cc(['-O1', '-Wall', 'test/frontgame.c', '-o', 'test/frontgame.exe', '-luser32', '-lshell32', '-lgdi32']);
  console.log('built test programs');
}
