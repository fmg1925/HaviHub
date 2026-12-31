// Windows: a folder the game asks to open ("Abrir carpeta de paquetes") comes
// in front of it, also in full screen and with the mouse moving, and also when
// that folder was already open behind. For real: havihub-sandbox.exe, an
// AppContainer and Windows' own Explorer.
//   node scripts/build-helper.mjs --test && node scripts/front-test.mjs
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// → [{ ok, what }]
export async function frontTest({ helper = path.join(root, 'build', 'helper', 'havihub-sandbox.exe') } = {}) {
  const tool = path.join(root, 'build', 'helper', 'test', 'frontgame.exe');
  if (process.platform !== 'win32' || !fs.existsSync(tool)) return [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-front-'));
  const inst = path.join(work, 'instances', 'Perfil');
  const mc = path.join(inst, 'minecraft');
  const packs = path.join(mc, 'resourcepacks');
  const shots = path.join(mc, 'screenshots');
  for (const d of [packs, shots, path.join(work, 'tool')]) fs.mkdirSync(d, { recursive: true });
  const game = path.join(work, 'tool', 'frontgame.exe');
  fs.copyFileSync(tool, game);
  const policy = path.join(work, 'policy.txt');
  fs.writeFileSync(policy, `name\tHaviHub.FrontTest\r\nnet\t1\r\nro\t${path.join(work, 'tool')}\r\n`);
  // screenshots: already open, and then behind the game
  execFileSync('cmd', ['/c', 'start', '', 'explorer.exe', shots]);
  await new Promise((r) => setTimeout(r, 4000));
  const env = { ...process.env, INST_ID: 'Perfil', INST_DIR: inst, INST_MC_DIR: mc };
  let err = '';
  const g = spawn(helper, ['--policy', policy, '--', game, '--game', '24', `${pathToFileURL(packs).href}/`, `${pathToFileURL(shots).href}/`], { env, cwd: mc, stdio: ['ignore', 'pipe', 'pipe'] });
  g.stderr.on('data', (d) => (err += d));
  const w = spawn(tool, ['--watch', '23'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  w.stdout.on('data', (d) => (out += d));
  await Promise.all([g, w].map((c) => new Promise((r) => c.once('exit', r))));
  const seen = out.trim().split(/\r?\n/).map((l) => l.split('\t'));
  console.log(`---- in front, in order\n${out}---- the sandbox\n${err}`);
  // (the game in front twice: from the start, and again before the second folder)
  const gameAt = seen.findIndex(([, cls]) => cls === 'FrontGame');
  const again = seen.findIndex(([at, cls]) => cls === 'FrontGame' && Number(at) > 9000);
  const shows = (from, to, name) => from >= 0 && seen.slice(from + 1, to).some(([, cls, title]) => cls === 'CabinetWClass' && String(title).includes(name));
  try {
    execFileSync('taskkill', ['/f', '/fi', 'WINDOWTITLE eq resourcepacks*'], { stdio: 'ignore' });
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
  } catch {
    /* Explorer still has it */
  }
  return [
    { ok: gameAt >= 0, what: 'the game is in front, in full screen' },
    { ok: shows(gameAt, again < 0 ? undefined : again, 'resourcepacks'), what: 'the folder it asks to open comes in front of it' },
    { ok: again >= 0, what: 'the person goes back to the game' },
    { ok: shows(again, undefined, 'screenshots'), what: 'and one that was already open behind it' },
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await frontTest({ helper: process.argv[2] });
  if (!r.length) console.log('only on Windows, with build/helper/test/frontgame.exe');
  for (const x of r) console.log(`${x.ok ? 'ok  ' : 'FAIL'} ${x.what}`);
  process.exit(r.some((x) => !x.ok) ? 1 : 0);
}
