// The sandbox's system call filter (src/main/seccomp.js), run here by a
// small interpreter of classic BPF, for each architecture it is made for
const test = require('node:test');
const assert = require('node:assert/strict');
const seccomp = require('../src/main/seccomp');

const ALLOW = 0x7fff0000;
const EPERM = 0x00050001;
const ENOSYS = 0x00050026;
const KILL = 0x80000000;

// runs the filter on seccomp_data { nr, arch, args }
function run(buf, { nr, arch, args = [] }) {
  const data = Buffer.alloc(64);
  data.writeInt32LE(nr, 0);
  data.writeUInt32LE(arch, 4);
  args.forEach((a, i) => data.writeBigUInt64LE(BigInt(a), 16 + 8 * i));
  let A = 0;
  for (let pc = 0; pc < buf.length / 8; ) {
    const code = buf.readUInt16LE(pc * 8);
    const jt = buf.readUInt8(pc * 8 + 2);
    const jf = buf.readUInt8(pc * 8 + 3);
    const k = buf.readUInt32LE(pc * 8 + 4);
    pc++;
    if (code === 0x20) A = data.readUInt32LE(k);
    else if (code === 0x15) pc += A === k ? jt : jf;
    else if (code === 0x35) pc += A >= k ? jt : jf;
    else if (code === 0x45) pc += (A & k) >>> 0 ? jt : jf;
    else if (code === 0x06) return k >>> 0;
    else throw new Error(`unknown opcode ${code}`);
  }
  throw new Error('fell off the end');
}

test('x86_64: what Java needs passes; debugging, mounting, namespaces, keyrings… are refused', () => {
  const f = seccomp.filter('x64');
  const arch = seccomp.AUDIT_ARCH.x86_64;
  const n = seccomp.NUMBERS.x86_64;
  for (const nr of [0, 1, 2, 9, 39, 57, 59, 231, 257, 444, 445, 446]) assert.equal(run(f, { nr, arch }), ALLOW, `nr ${nr}`);
  for (const name of ['ptrace', 'process_vm_readv', 'mount', 'unshare', 'setns', 'keyctl', 'bpf', 'perf_event_open', 'io_uring_setup', 'init_module', 'kexec_load', 'open_by_handle_at']) assert.equal(run(f, { nr: n[name], arch }), EPERM, name);
  // threads and processes yes, new namespaces no; clone3 falls back to clone
  assert.equal(run(f, { nr: n.clone, arch, args: [0x3d0f00] }), ALLOW, 'a thread');
  assert.equal(run(f, { nr: n.clone, arch, args: [0x4111] }), ALLOW, 'vfork-like');
  assert.equal(run(f, { nr: n.clone, arch, args: [0x10000000 | 17] }), EPERM, 'CLONE_NEWUSER');
  assert.equal(run(f, { nr: n.clone, arch, args: [0x40000000 | 17] }), EPERM, 'CLONE_NEWNET');
  assert.equal(run(f, { nr: n.clone3, arch }), ENOSYS);
  // ioctl: everything but typing into the terminal
  assert.equal(run(f, { nr: n.ioctl, arch, args: [0, 0x5401] }), ALLOW, 'TCGETS');
  assert.equal(run(f, { nr: n.ioctl, arch, args: [0, 0x5412] }), EPERM, 'TIOCSTI');
  assert.equal(run(f, { nr: n.ioctl, arch, args: [0, 0x1_0000_5412n] }), EPERM, 'TIOCSTI with high bits (the kernel looks at 32)');
  // the x32 numbering is no way around it
  assert.equal(run(f, { nr: 0x40000000 + 101, arch }), EPERM);
});

test('a 32-bit program on a 64-bit computer is filtered with its own numbers; another architecture is stopped', () => {
  const f = seccomp.filter('x64');
  const arch = seccomp.AUDIT_ARCH.i386;
  const n = seccomp.NUMBERS.i386;
  assert.equal(run(f, { nr: n.ptrace, arch }), EPERM);
  assert.equal(run(f, { nr: n.unshare, arch }), EPERM);
  // 101 is ioperm for i386, ptrace for x86_64: each by its own table
  assert.equal(run(f, { nr: 101, arch }), EPERM);
  assert.equal(run(f, { nr: 3, arch }), ALLOW, 'read');
  assert.equal(run(f, { nr: 1, arch: seccomp.AUDIT_ARCH.aarch64 }), KILL);
});

test('aarch64: its own numbers', () => {
  const f = seccomp.filter('arm64');
  const arch = seccomp.AUDIT_ARCH.aarch64;
  const n = seccomp.NUMBERS.aarch64;
  assert.equal(run(f, { nr: n.ptrace, arch }), EPERM);
  assert.equal(run(f, { nr: n.clone, arch, args: [0x10000000] }), EPERM);
  assert.equal(run(f, { nr: n.clone3, arch }), ENOSYS);
  assert.equal(run(f, { nr: 63, arch }), ALLOW, 'read');
  assert.equal(run(f, { nr: 1, arch: seccomp.AUDIT_ARCH.x86_64 }), KILL);
  assert.equal(seccomp.supported('ppc64'), false);
  assert.throws(() => seccomp.filter('ppc64'));
});

test('every refused call has a number on each architecture that has it', () => {
  for (const [arch, table] of Object.entries(seccomp.NUMBERS)) {
    for (const name of ['clone', 'clone3', 'ioctl']) assert.equal(typeof table[name], 'number', `${arch} ${name}`);
    for (const [name, nr] of Object.entries(table)) assert.ok(Number.isInteger(nr) && nr > 0 && nr < 1024, `${arch} ${name}`);
    for (const name of Object.keys(table)) assert.ok(seccomp.DENIED.includes(name) || ['clone', 'clone3', 'ioctl'].includes(name), `${arch} ${name} is listed`);
  }
});
