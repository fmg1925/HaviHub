// Windows: what the system says of a process, asked to Havi Hub's own small
// program (build/helper/havihub-windows.c --procs), which answers at once:
// PowerShell takes from one to several seconds each time. It is opened with the
// first question and closed after a while without any. No program there, or
// one that doesn't answer: null, and whoever asks does without.
const { spawn } = require('node:child_process');

const IDLE_MS = 60 * 1000;
const ANSWER_MS = 4000;

class WinProcs {
  // exe(): the program's path, or null; start: replaced in the tests
  constructor(exe = () => null, { start = spawn, idle = IDLE_MS, answer = ANSWER_MS } = {}) {
    this.exe = exe;
    this.start = start;
    this.idle = idle;
    this.answer = answer;
    this.child = null;
    this.waiting = []; // the questions asked, in order: each gets the next line
  }

  use(exe) {
    this.exe = exe;
  }

  open() {
    if (this.child) return this.child;
    const exe = this.exe();
    if (!exe) return null;
    let child;
    try {
      child = this.start(exe, ['--procs'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      return null;
    }
    this.child = child;
    let rest = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const l of lines) this.waiting.shift()?.(l.trim());
    });
    const gone = () => this.close(child);
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin.on('error', gone);
    child.unref?.();
    for (const s of [child.stdin, child.stdout]) s.unref?.();
    return child;
  }

  close(child = this.child) {
    if (!child || this.child !== child) return;
    this.child = null;
    clearTimeout(this.timer);
    for (const answer of this.waiting.splice(0)) answer(null);
    child.stdin.end();
  }

  ask(line) {
    const child = this.open();
    if (!child) return Promise.resolve(null);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(child), this.idle);
    this.timer.unref?.();
    return new Promise((resolve) => {
      // (one that stops answering is closed: its later answers would be taken for others')
      const late = setTimeout(() => this.close(child), this.answer);
      this.waiting.push((l) => {
        clearTimeout(late);
        resolve(l);
      });
      child.stdin.write(`${line.replace(/[\r\n]/g, '')}\n`);
    });
  }

  // as enginewatch.js sample(): { written, io, cpu, children: [{ pid, comm }] };
  // null when the process is gone (or it can't be known)
  async sample(pid) {
    const l = await this.ask(`s ${Number(pid)}`);
    const m = /^s (\d+) (\d+) (\d+) (\d+) ?(.*)$/.exec(l || '');
    if (!m || Number(m[1]) !== Number(pid)) return null;
    const children = m[5]
      .split(',')
      .map((c) => /^(\d+):(.*)$/.exec(c))
      .filter(Boolean)
      .map(([, p, name]) => ({ pid: Number(p), comm: name.replace(/\.exe$/i, '').replace(/^javaw$/i, 'java') }));
    return { written: Number(m[2]), io: Number(m[3]), cpu: Number(m[4]), children };
  }

  // how many Java programs are open (null: not known)
  async javas() {
    const m = /^j (\d+)$/.exec((await this.ask('j')) || '');
    return m ? Number(m[1]) : null;
  }

  // the engines of a folder that show no window
  async hiddenEngines(dir) {
    const m = /^e ?([\d,]*)$/.exec((await this.ask(`e ${dir}`)) || '');
    return m ? m[1].split(',').filter(Boolean).map(Number) : [];
  }
}

// the app's own (app/services.js says where its program is)
const winProcs = new WinProcs();

module.exports = { WinProcs, winProcs };
