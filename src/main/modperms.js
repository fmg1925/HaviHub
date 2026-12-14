// What a mod needs from the computer that the game sandbox keeps from it
// (sandbox.js): the microphone, the camera, USB devices, the disks, the
// screen and clipboard, the computer's identity. Each profile can be given
// each of them on its own (Opciones del perfil → Al iniciar), and a VERIFIED
// mod gets what it needs without anyone doing anything.
//
//   - what a mod uses: read from its own code (the names of the classes and
//     functions its .class files refer to, also in the jars it carries
//     inside: META-INF/jars, META-INF/jarjar). A hint for the person, never a
//     permission: a mod is only given something by the person, or by being
//     verified.
//   - verified: a mod on VERIFIED (well-known, open source projects that
//     need the microphone for voice chat), and only the exact file its authors
//     published: its hash is looked up on Modrinth (and on CurseForge) and
//     must belong to that project. A mod that only calls itself the same
//     (its mod ID, its name, a .pw.toml written in the game folder) is not.
//
// Nothing here needs Electron: app/sandbox-perms.js keeps the caches and asks
// the platforms.
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');

// The permissions, in the order the profile's options show them.
// platforms: where the sandbox can keep it from the game (Windows' sandbox
// controls only the microphone and the camera)
const PERMS = [
  { id: 'mic', platforms: ['linux', 'win32'] },
  { id: 'camera', platforms: ['linux', 'win32'] },
  { id: 'usb', platforms: ['linux'] },
  { id: 'disks', platforms: ['linux'] },
  { id: 'screen', platforms: ['linux'] },
  { id: 'identity', platforms: ['linux'] },
];
const PERM_IDS = PERMS.map((p) => p.id);
const permsFor = (platform = process.platform) => PERMS.filter((p) => p.platforms.includes(platform)).map((p) => p.id);

// What in a mod's code says it uses each one. Class names as Java keeps
// them (a/b/C), method names and paths. lib: the library whose own classes
// are left out (a mod that only carries a library doesn't use all of it:
// what counts is a class of the mod calling it)
const SIGNS = {
  mic: [
    { s: 'javax/sound/sampled/TargetDataLine' },
    { s: 'alcCaptureOpenDevice', lib: 'org/lwjgl/' },
    { s: 'alcCaptureStart', lib: 'org/lwjgl/' },
  ],
  camera: [
    { s: 'com/github/sarxos/webcam/', lib: 'com/github/sarxos/' },
    { s: 'com/github/eduramiba/webcamcapture/', lib: 'com/github/eduramiba/' },
    { s: 'org/bytedeco/javacv/FrameGrabber', lib: 'org/bytedeco/' },
    { s: 'org/opencv/videoio/VideoCapture', lib: 'org/opencv/' },
    { s: 'org/openpnp/capture/', lib: 'org/openpnp/' },
    { s: 'au/edu/jcu/v4l4j/', lib: 'au/edu/jcu/' },
    { s: '/dev/video' },
  ],
  usb: [
    { s: 'org/usb4java/', lib: 'org/usb4java/' },
    { s: 'javax/usb/', lib: 'javax/usb/' },
    { s: 'org/hid4java/', lib: 'org/hid4java/' },
    { s: 'purejavahidapi/', lib: 'purejavahidapi/' },
    { s: 'com/fazecast/jSerialComm/', lib: 'com/fazecast/' },
    { s: 'jssc/SerialPort', lib: 'jssc/' },
    { s: 'gnu/io/SerialPort', lib: 'gnu/io/' },
    { s: 'oshi/hardware/UsbDevice', lib: 'oshi/' },
    { s: '/dev/bus/usb' },
    { s: '/dev/hidraw' },
    { s: '/dev/ttyUSB' },
    { s: '/dev/ttyACM' },
  ],
  disks: [
    { s: 'oshi/hardware/HWDiskStore', lib: 'oshi/' },
    { s: 'oshi/hardware/HWPartition', lib: 'oshi/' },
    { s: 'oshi/software/os/OSFileStore', lib: 'oshi/' },
    { s: '/proc/partitions' },
    { s: '/sys/block' },
    { s: '/dev/disk/by-' },
    { s: 'Win32_DiskDrive' },
    { s: 'Win32_LogicalDisk' },
    { s: 'Win32_PhysicalMedia' },
  ],
  screen: [
    { s: 'java/awt/Robot' },
    { s: 'createScreenCapture' },
    { s: 'org/freedesktop/portal/ScreenCast' },
    { s: 'zwlr_screencopy' },
    { s: 'zwlr_data_control' },
    { s: 'ext_data_control' },
  ],
  identity: [
    { s: 'oshi/hardware/ComputerSystem', lib: 'oshi/' },
    { s: 'oshi/hardware/Baseboard', lib: 'oshi/' },
    { s: 'oshi/hardware/Firmware', lib: 'oshi/' },
    { s: 'getHardwareUUID', lib: 'oshi/' },
    { s: 'getHardwareAddress', lib: 'io/netty/' },
    { s: '/etc/machine-id' },
    { s: '/var/lib/dbus/machine-id' },
    { s: '/sys/class/dmi' },
    { s: '/sys/devices/virtual/dmi' },
    { s: 'Win32_BaseBoard' },
    { s: 'Win32_ComputerSystemProduct' },
    { s: 'MachineGuid' },
  ],
};
const NEEDLES = Object.entries(SIGNS).flatMap(([perm, list]) => list.map((x) => ({ perm, buf: Buffer.from(x.s, 'utf8'), lib: x.lib || null })));
// a library carried inside a mod (oshi, LWJGL, a webcam library…) reads
// paths like /sys/block itself: its classes count for nothing, only a class
// of the mod that calls it
const LIBS = [...new Set(NEEDLES.map((n) => n.lib).filter(Boolean))];
const inLib = (name) => LIBS.some((l) => name.startsWith(l));

// Mods verified to be safe with what they need: well-known, open source,
// millions of downloads. Matched only by the project their exact file
// belongs to on Modrinth or CurseForge (by its ID, or its address there).
const VERIFIED = [
  {
    name: 'Simple Voice Chat',
    perms: ['mic'],
    modrinth: { ids: ['9eGKb6K1'], slugs: ['simple-voice-chat'] },
    curseforge: { ids: ['416089'], slugs: ['simple-voice-chat'] },
  },
  {
    name: 'Plasmo Voice',
    perms: ['mic'],
    modrinth: { ids: [], slugs: ['plasmo-voice'] },
    curseforge: { ids: [], slugs: ['plasmo-voice'] },
  },
];

// The verified mod a project is (source: 'modrinth' | 'curseforge'), or null
function verifiedProject(source, { id, slug } = {}) {
  const sid = String(id || '');
  const sslug = String(slug || '').toLowerCase();
  return VERIFIED.find((v) => v[source] && ((sid && v[source].ids.includes(sid)) || (sslug && v[source].slugs.includes(sslug)))) || null;
}

// ------------------------------------------------------------ reading a jar
const MAX_JAR = 128 * 1024 * 1024; // larger: not read (a mod's own jar never is)
const MAX_CLASS = 4 * 1024 * 1024;
const MAX_NESTED = 64 * 1024 * 1024;
const MAX_DEPTH = 3;

function openBuffer(buf) {
  // (loaded here: the list of permissions needs nothing installed)
  const yauzl = require('yauzl');
  return new Promise((resolve, reject) => yauzl.fromBuffer(buf, { lazyEntries: true, decodeStrings: true, strictFileNames: false }, (e, z) => (e ? reject(e) : resolve(z))));
}

function readEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  });
}

// The permissions a jar's code uses (a Set), and what told it (perm → the
// first class that uses it)
async function scanBuffer(buf, { depth = 0, found = new Map() } = {}) {
  const zip = await openBuffer(buf);
  await new Promise((resolve, reject) => {
    zip.on('entry', async (entry) => {
      try {
        const name = entry.fileName;
        if (/\.class$/i.test(name) && entry.uncompressedSize <= MAX_CLASS && !inLib(name)) {
          const data = await readEntry(zip, entry);
          for (const n of NEEDLES) {
            if (found.has(n.perm)) continue;
            if (data.includes(n.buf)) found.set(n.perm, name);
          }
        } else if (/^META-INF\/(jars|jarjar)\/.+\.jar$/i.test(name) && depth < MAX_DEPTH && entry.uncompressedSize <= MAX_NESTED) {
          const inner = await readEntry(zip, entry);
          await scanBuffer(inner, { depth: depth + 1, found }).catch(() => {});
        }
        zip.readEntry();
      } catch (e) {
        reject(e);
      }
    });
    zip.on('end', resolve);
    zip.on('error', reject);
    zip.readEntry();
  });
  zip.close();
  return found;
}

// A mod file: its hashes (sha1 for Modrinth, the fingerprint for CurseForge)
// and what its code uses. Read once, from one copy in memory, so the file
// checked is the file hashed.
async function inspectJar(file, { curseFingerprintBuffer } = {}) {
  const st = await fsp.stat(file);
  if (!st.isFile() || st.size > MAX_JAR) return null;
  const buf = await fsp.readFile(file);
  const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
  const sha512 = crypto.createHash('sha512').update(buf).digest('hex');
  let uses = new Map();
  try {
    uses = await scanBuffer(buf);
  } catch {
    uses = new Map(); // not a zip: nothing to read
  }
  return {
    sha1,
    sha512,
    fingerprint: curseFingerprintBuffer ? curseFingerprintBuffer(buf) : null,
    size: buf.length,
    uses: PERM_IDS.filter((p) => uses.has(p)),
    why: Object.fromEntries(uses),
  };
}

// ------------------------------------------------------------ settings
// sandbox.allow: { [profile id]: { mic: true, … } }: what the person gave
// each profile. sandbox.ack: { [profile id]: { [perm]: [file names] } }: mods
// the person was told about and chose to leave without it.
function allowOf(sb, id) {
  const a = sb && sb.allow && typeof sb.allow === 'object' ? sb.allow[id] : null;
  const out = {};
  for (const p of PERM_IDS) out[p] = Boolean(a && a[p] === true);
  return out;
}

function cleanAllow(allow) {
  const out = {};
  for (const [id, a] of Object.entries(allow && typeof allow === 'object' ? allow : {})) {
    if (!id || !a || typeof a !== 'object') continue;
    const k = PERM_IDS.filter((p) => a[p] === true);
    if (k.length) out[id] = Object.fromEntries(k.map((p) => [p, true]));
  }
  return out;
}

// What a profile's game gets: what the person allowed, and what its verified
// mods need. mods: [{ uses, verified: { perms } | null, enabled }]
function grantsFor({ allow = {}, mods = [], platform = process.platform }) {
  const can = permsFor(platform);
  const out = new Set();
  for (const p of can) if (allow[p]) out.add(p);
  for (const m of mods) if (m && m.enabled !== false && m.verified) for (const p of m.verified.perms || []) if (can.includes(p)) out.add(p);
  return [...out].sort((a, b) => PERM_IDS.indexOf(a) - PERM_IDS.indexOf(b));
}

// The mods of a profile that use something the profile doesn't give them
// (not verified, not allowed): [{ perm, mods: [{ name, fileName }] }].
// ack: the ones the person already chose to leave as they are
function missing({ allow = {}, mods = [], ack = {}, platform = process.platform, only = null }) {
  const granted = new Set(grantsFor({ allow, mods, platform }));
  const out = [];
  for (const p of permsFor(platform)) {
    if (granted.has(p)) continue;
    const seen = new Set(Array.isArray(ack[p]) ? ack[p] : []);
    const list = mods.filter((m) => m && m.enabled !== false && !m.verified && (m.uses || []).includes(p) && !seen.has(m.fileName) && (!only || only.includes(m.fileName)));
    if (list.length) out.push({ perm: p, mods: list.map((m) => ({ name: m.name, fileName: m.fileName })) });
  }
  return out;
}

module.exports = { PERMS, PERM_IDS, permsFor, SIGNS, VERIFIED, verifiedProject, scanBuffer, inspectJar, allowOf, cleanAllow, grantsFor, missing, MAX_JAR };
