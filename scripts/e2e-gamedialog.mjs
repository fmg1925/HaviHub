// Linux: a mod's "save as" and "open", shown by Havi Hub for the part of the
// sandbox that is outside it (src/main/app/gamedialogs.js): what it takes, what
// it refuses, and one at a time. (The dialog itself is the desktop's: here,
// something in its place says what the person chose.)
//   xvfb-run -a node scripts/e2e-gamedialog.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (what, ok, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};
if (process.platform !== 'linux') {
  console.log('only on Linux');
  process.exit(0);
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-dialog-'));
const data = path.join(work, 'PrismLauncher');
const user = path.join(work, 'userdata');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
fs.mkdirSync(user, { recursive: true });
fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true }));
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') },
});
try {
  await (await app.firstWindow()).waitForSelector('.page, .mr-page', { timeout: 30000 });
  await app.evaluate(({ dialog }) => {
    globalThis.asked = [];
    dialog.showSaveDialog = async (o) => (globalThis.asked.push(o), await new Promise((r) => setTimeout(r, 300)), { filePath: '/casa/Escritorio/jefe.mp4' });
    dialog.showOpenDialog = async (o) => (globalThis.asked.push(o), { filePaths: [] });
  });
  const dir = path.join(user, 'sandbox', 'saves', 'ask');
  const until = async (f) => {
    for (let i = 0; i < 50 && !fs.existsSync(f); i++) await new Promise((r) => setTimeout(r, 100));
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  };
  const ask = (id, ...lines) => {
    fs.writeFileSync(path.join(dir, `${id}.tmp`), `${lines.join('\n')}\n`);
    fs.renameSync(path.join(dir, `${id}.tmp`), path.join(dir, `${id}.req`));
  };
  const a = 'a'.repeat(16);
  const b = 'b'.repeat(16);
  ask(a, 'save', '/casa/Vídeos', 'mi vídeo.mp4', 'mp4');
  ask(b, 'open', '/casa/perfil', '', '');
  check('what the person chose is the answer', (await until(path.join(dir, `${a}.ans`))) === '/casa/Escritorio/jefe.mp4\n');
  check('cancelled: nothing', (await until(path.join(dir, `${b}.ans`))) === '\n');
  const asked = await app.evaluate(() => globalThis.asked);
  check('each with its folder, its name and its kind', asked.length === 2 && asked[0].defaultPath === '/casa/Vídeos/mi vídeo.mp4' && asked[0].filters[0].extensions[0] === 'mp4' && asked[1].defaultPath === '/casa/perfil/' && !asked[1].filters[0].extensions.includes('exe'), JSON.stringify(asked.map((x) => x.defaultPath)));
  ask('c'.repeat(16), 'save', '/casa', 'x.desktop', 'desktop');
  ask('d'.repeat(16), 'save', '/casa', '../x.mp4', 'mp4');
  ask('e'.repeat(16), 'run', '/casa', 'x.mp4', 'mp4');
  await new Promise((r) => setTimeout(r, 2500));
  check('nothing else is shown: a program, another folder, another thing to do', (await app.evaluate(() => globalThis.asked.length)) === 2 && !fs.readdirSync(dir).some((n) => /^[cde]/.test(n)), fs.readdirSync(dir).join());
} catch (e) {
  check('went through', false, e.message.split('\n')[0]);
}
await app.close().catch(() => {});
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
