// The game sandbox's system call filter (Linux, seccomp): what Java and its
// mods never need and a mod could use to get out of the sandbox or reach
// the rest of the computer: debugging other programs (ptrace, reading or
// writing another program's memory), mounting, new namespaces (a user
// namespace of its own would give it back the powers bubblewrap took away),
// the kernel's keyrings, loading kernel modules or another kernel, eBPF,
// performance counters, io_uring, typing into the terminal (TIOCSTI) and the
// like. They fail with "operation not permitted" (EPERM); clone3 with "not
// implemented" (ENOSYS), so that the C library falls back to clone, whose
// flags the filter can see.
//
// bubblewrap installs it (--seccomp <fd>) right before it starts the game,
// after making the sandbox, with no_new_privs set: nothing in the sandbox
// can take it off. Classic BPF, as the kernel reads it: an array of
// struct sock_filter { u16 code; u8 jt; u8 jf; u32 k; }, in the computer's
// byte order (little-endian on every system Havi Hub runs on).

// seccomp_data: nr at 0, arch at 4, instruction pointer at 8, args[i] at 16 + 8i
const OFF_NR = 0;
const OFF_ARCH = 4;
const argLow = (i) => 16 + 8 * i; // the low 32 bits (little-endian)

const RET_ALLOW = 0x7fff0000;
const RET_ERRNO = 0x00050000;
const RET_KILL_PROCESS = 0x80000000;
const EPERM = 1;
const ENOSYS = 38;

// classic BPF opcodes
const LD_W_ABS = 0x20;
const JEQ_K = 0x15;
const JGE_K = 0x35;
const JSET_K = 0x45;
const RET_K = 0x06;

const AUDIT_ARCH = { x86_64: 0xc000003e, i386: 0x40000003, aarch64: 0xc00000b7 };

// CLONE_NEWNS | NEWCGROUP | NEWUTS | NEWIPC | NEWUSER | NEWPID | NEWNET (NEWTIME is
// clone3's only, and unshare is refused whole)
const CLONE_NEW_ANY = 0x00020000 | 0x02000000 | 0x04000000 | 0x08000000 | 0x10000000 | 0x20000000 | 0x40000000;
const TIOCSTI = 0x5412;
const TIOCLINUX = 0x541c;
// x32 system calls on x86_64 (another numbering, a way around the filter)
const X32_BIT = 0x40000000;

const DENIED = [
  'ptrace', 'process_vm_readv', 'process_vm_writev',
  'mount', 'umount', 'umount2', 'pivot_root', 'chroot', 'fsopen', 'fsconfig', 'fsmount', 'fspick', 'move_mount', 'open_tree', 'mount_setattr',
  'unshare', 'setns',
  'keyctl', 'add_key', 'request_key',
  'kexec_load', 'kexec_file_load', 'init_module', 'finit_module', 'delete_module', 'reboot', 'swapon', 'swapoff', 'acct', 'syslog', 'quotactl', 'quotactl_fd', 'lookup_dcookie', 'uselib',
  'bpf', 'perf_event_open', 'userfaultfd',
  'io_uring_setup', 'io_uring_enter', 'io_uring_register',
  'open_by_handle_at', 'name_to_handle_at',
  'iopl', 'ioperm', 'vm86', 'vm86old',
];

// From the kernel's tables (asm/unistd_64.h, asm/unistd_32.h, asm-generic/unistd.h)
const NUMBERS = {
  x86_64: { ptrace: 101, process_vm_readv: 310, process_vm_writev: 311, mount: 165, umount2: 166, pivot_root: 155, chroot: 161, fsopen: 430, fsconfig: 431, fsmount: 432, fspick: 433, move_mount: 429, open_tree: 428, mount_setattr: 442, unshare: 272, setns: 308, keyctl: 250, add_key: 248, request_key: 249, kexec_load: 246, kexec_file_load: 320, init_module: 175, finit_module: 313, delete_module: 176, reboot: 169, swapon: 167, swapoff: 168, acct: 163, syslog: 103, quotactl: 179, quotactl_fd: 443, lookup_dcookie: 212, uselib: 134, bpf: 321, perf_event_open: 298, userfaultfd: 323, io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427, open_by_handle_at: 304, name_to_handle_at: 303, iopl: 172, ioperm: 173, clone: 56, clone3: 435, ioctl: 16 },
  i386: { ptrace: 26, process_vm_readv: 347, process_vm_writev: 348, mount: 21, umount: 22, umount2: 52, pivot_root: 217, chroot: 61, fsopen: 430, fsconfig: 431, fsmount: 432, fspick: 433, move_mount: 429, open_tree: 428, mount_setattr: 442, unshare: 310, setns: 346, keyctl: 288, add_key: 286, request_key: 287, kexec_load: 283, init_module: 128, finit_module: 350, delete_module: 129, reboot: 88, swapon: 87, swapoff: 115, acct: 51, syslog: 103, quotactl: 131, quotactl_fd: 443, lookup_dcookie: 253, uselib: 86, bpf: 357, perf_event_open: 336, userfaultfd: 374, io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427, open_by_handle_at: 342, name_to_handle_at: 341, iopl: 110, ioperm: 101, vm86: 166, vm86old: 113, clone: 120, clone3: 435, ioctl: 54 },
  aarch64: { ptrace: 117, process_vm_readv: 270, process_vm_writev: 271, mount: 40, umount2: 39, pivot_root: 41, chroot: 51, fsopen: 430, fsconfig: 431, fsmount: 432, fspick: 433, move_mount: 429, open_tree: 428, mount_setattr: 442, unshare: 97, setns: 268, keyctl: 219, add_key: 217, request_key: 218, kexec_load: 104, kexec_file_load: 294, init_module: 105, finit_module: 273, delete_module: 106, reboot: 142, swapon: 224, swapoff: 225, acct: 89, syslog: 116, quotactl: 60, quotactl_fd: 443, lookup_dcookie: 18, bpf: 280, perf_event_open: 241, userfaultfd: 282, io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427, open_by_handle_at: 265, name_to_handle_at: 264, clone: 220, clone3: 435, ioctl: 29 },
};

// The architectures a game on this computer may run as: a 64-bit x86
// computer also runs 32-bit programs (a 32-bit Java for an old Minecraft),
// with their own numbers. Any other: refused.
const ARCHES = { x64: ['x86_64', 'i386'], ia32: ['i386'], arm64: ['aarch64'] };

function supported(arch = process.arch) {
  return Boolean(ARCHES[arch]);
}

// A tiny assembler: instructions with labels, jumps resolved to offsets
function assemble(prog) {
  const labels = new Map();
  const code = [];
  for (const ins of prog) {
    if (ins.label) labels.set(ins.label, code.length);
    else code.push(ins);
  }
  const out = Buffer.alloc(code.length * 8);
  code.forEach((ins, i) => {
    const target = (l) => {
      if (l === undefined) return 0;
      if (!labels.has(l)) throw new Error(`seccomp: no label ${l}`);
      const off = labels.get(l) - (i + 1);
      if (off < 0 || off > 255) throw new Error(`seccomp: jump to ${l} out of range (${off})`);
      return off;
    };
    out.writeUInt16LE(ins.code, i * 8);
    out.writeUInt8(target(ins.jt), i * 8 + 2);
    out.writeUInt8(target(ins.jf), i * 8 + 3);
    out.writeUInt32LE(ins.k >>> 0, i * 8 + 4);
  });
  return out;
}

const ld = (k) => ({ code: LD_W_ABS, k });
const jeq = (k, jt, jf) => ({ code: JEQ_K, k, jt, jf });
const jge = (k, jt, jf) => ({ code: JGE_K, k, jt, jf });
const jset = (k, jt, jf) => ({ code: JSET_K, k, jt, jf });
const ret = (k) => ({ code: RET_K, k });
const label = (l) => ({ label: l });

// The filter, for the architectures of `arch` (Node's process.arch)
function filter(arch = process.arch) {
  const arches = ARCHES[arch];
  if (!arches) throw new Error(`seccomp: unsupported architecture ${arch}`);
  const prog = [ld(OFF_ARCH)];
  for (const a of arches) prog.push(jeq(AUDIT_ARCH[a], `arch_${a}`));
  // a program of another architecture: nothing it asks is done
  prog.push(ret(RET_KILL_PROCESS));
  for (const a of arches) {
    const n = NUMBERS[a];
    prog.push(label(`arch_${a}`), ld(OFF_NR));
    if (a === 'x86_64') prog.push(jge(X32_BIT, `deny_${a}`));
    for (const name of DENIED) if (n[name] !== undefined) prog.push(jeq(n[name], `deny_${a}`));
    prog.push(jeq(n.clone3, `nosys_${a}`));
    prog.push(jeq(n.clone, `clone_${a}`));
    prog.push(jeq(n.ioctl, `ioctl_${a}`));
    prog.push(ret(RET_ALLOW));
    // clone: a new thread or process yes, a new namespace no
    prog.push(label(`clone_${a}`), ld(argLow(0)), jset(CLONE_NEW_ANY, `deny_${a}`), ret(RET_ALLOW));
    // ioctl: not typing into the terminal, nor the Linux console's own requests
    prog.push(label(`ioctl_${a}`), ld(argLow(1)), jeq(TIOCSTI, `deny_${a}`), jeq(TIOCLINUX, `deny_${a}`), ret(RET_ALLOW));
    prog.push(label(`nosys_${a}`), ret(RET_ERRNO | ENOSYS));
    prog.push(label(`deny_${a}`), ret(RET_ERRNO | EPERM));
  }
  return assemble(prog);
}

module.exports = { filter, supported, DENIED, NUMBERS, AUDIT_ARCH, CLONE_NEW_ANY };
