// Builds the benchmark agent (build/agent, see src/main/bench.js) into
// dist/bench/havihub-bench.jar: Java 8 bytecode, so it loads in any Java a
// Minecraft version uses. Needs a JDK 9 or newer (javac --release 8, jar);
// without one the build goes on, and Havi Hub says benchmarks aren't
// available in that build.
//   node scripts/build-agent.mjs [output jar]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'build', 'agent', 'src');
// what only runs on newer Javas (the mods' activity, Java Flight Recorder
// streaming: 14 and newer), built for them; Agent.java loads it only there
const src14 = path.join(root, 'build', 'agent', 'src14');

function tool(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const home = process.env.JAVA_HOME;
  if (home && fs.existsSync(path.join(home, 'bin', exe))) return path.join(home, 'bin', exe);
  for (const d of String(process.env.PATH || '').split(path.delimiter)) if (d && fs.existsSync(path.join(d, exe))) return path.join(d, exe);
  return '';
}

export function buildAgent(out = path.join(root, 'dist', 'bench', 'havihub-bench.jar')) {
  const javac = tool('javac');
  const jar = tool('jar');
  if (!javac || !jar) {
    console.warn('benchmark agent: not built (no JDK: javac and jar)');
    return false;
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-agent-'));
  try {
    const walk = (d, files = []) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, files);
        else if (e.name.endsWith('.java')) files.push(p);
      }
      return files;
    };
    const classes = path.join(work, 'classes');
    execFileSync(javac, ['--release', '8', '-nowarn', '-Xlint:-options', '-encoding', 'UTF-8', '-d', classes, ...walk(src)], { stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync(javac, ['--release', '14', '-nowarn', '-encoding', 'UTF-8', '-cp', classes, '-d', classes, ...walk(src14)], { stdio: ['ignore', 'ignore', 'inherit'] });
    fs.writeFileSync(path.join(work, 'MANIFEST.MF'), 'Manifest-Version: 1.0\nPremain-Class: havihub.bench.Agent\nCreated-By: Havi Hub\n');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.rmSync(out, { force: true });
    execFileSync(jar, ['--create', '--file', out, '--manifest', path.join(work, 'MANIFEST.MF'), '-C', classes, '.'], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(`benchmark agent: ${path.relative(root, out)}`);
    return true;
  } catch (e) {
    console.warn(`benchmark agent: not built (${e.message.split('\n')[0]})`);
    return false;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = buildAgent(process.argv[2] ? path.resolve(process.argv[2]) : undefined) ? 0 : 1;
}
