// Windows: what keeps a game without web pages (network "Solo servidores y
// LAN") off them. Each profile's game runs in an AppContainer of its own
// (build/helper/havihub-sandbox.c), another one without web pages, so the
// rules don't hold the same profile with the whole network; Windows' firewall gets, for each one:
//   - a rule that blocks its connections to the web's ports (TCP, and UDP 80
//     and 443 for QUIC), whatever the address: servers and LAN games, on
//     their own ports, work as always;
//   - leave to reach this computer's own address (a loopback exemption),
//     where Havi Hub's proxy to Mojang and Microsoft is (../gamesproxy.js).
// Making them needs an administrator, once per profile: Windows asks (UAC)
// when the game first starts that way, or for every profile at once when
// "Solo servidores y LAN" becomes the general network. What runs as
// administrator is a fixed script with only the AppContainers' SIDs in it
// (checked to be SIDs), passed on its command line, never a file another
// program could change first.
//
// Before every such start, Havi Hub checks that the rules are there and the
// firewall is on; if not, the game is not started (it never starts with the
// web open when the person asked for it closed).
const { execFile } = require('node:child_process');
const { sysExe } = require('../util/winsys');
const { WEB_PORTS, APPCONTAINER } = require('../sandbox');

const SID = /^S-1-15-2(-\d{1,10}){7}$/;
const GROUP = 'Havi Hub';
const ruleName = (sid, proto) => `HaviHub.NoWeb.${proto}.${sid}`;
const UDP_PORTS = [80, 443];
// (the check looks at a rule's name, package and action, not at its ports: a
// change of WEB_PORTS needs the rules' name to change too, or the ones made
// before stay as they were)

// Windows' command line has room for 32,767 characters, and each SID goes in
// it: how many at once in the administrator's script (which travels encoded
// twice) and in the check
const BATCH = 30;
const CHECK_BATCH = 40;

// PowerShell's own modules, and no others
const OWN_MODULES = '$env:PSModulePath = "$PSHOME\\Modules"';

const system = { run }; // (replaced in the tests)
function run(file, args, { timeout = 60000 } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || ''), err: String(stderr || '') }));
  });
}

const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
const psList = (list) => `@(${list.map((x) => `'${x}'`).join(',')})`;

// Each profile folder's AppContainer SID, from the helper (the same name it
// gives the container): Map folder → SID
async function sidsOf(helperExe, folders) {
  const out = new Map();
  if (!helperExe || !folders.length) return out;
  const r = await system.run(helperExe, ['--sids', APPCONTAINER, ...folders]);
  for (const line of r.out.split(/\r?\n/)) {
    const [dir, sid] = line.split('\t');
    if (dir && SID.test(sid || '')) out.set(dir, sid);
  }
  return out;
}

// The script that checks: for each SID, whether its rules and its loopback
// exemption are there; and whether the firewall is on in every profile
function checkScript(sids) {
  return `${OWN_MODULES}
$ErrorActionPreference = 'SilentlyContinue'
$sids = ${psList(sids)}
$off = @(Get-NetFirewallProfile | Where-Object { $_.Enabled -ne 'True' } | ForEach-Object { $_.Name })
$exempt = (& "$env:SystemRoot\\System32\\CheckNetIsolation.exe" LoopbackExempt -s | Out-String)
$res = @{}
foreach ($sid in $sids) {
  $ok = $true
  foreach ($p in 'TCP','UDP') {
    $r = Get-NetFirewallRule -Name ("HaviHub.NoWeb." + $p + "." + $sid)
    if (-not $r -or $r.Enabled -ne 'True' -or $r.Action -ne 'Block' -or $r.Direction -ne 'Outbound') { $ok = $false; continue }
    $f = $r | Get-NetFirewallApplicationFilter
    if ($f.Package -ne $sid) { $ok = $false }
  }
  $res[$sid] = @{ rules = $ok; loopback = ($exempt -match [regex]::Escape($sid)) }
}
@{ firewallOff = $off; sids = $res } | ConvertTo-Json -Depth 4 -Compress`;
}

// The script run as administrator: the rules and the exemption for each SID
function setupScript(sids) {
  return `${OWN_MODULES}
$ErrorActionPreference = 'Stop'
$sids = ${psList(sids)}
foreach ($sid in $sids) {
  Remove-NetFirewallRule -Name ("HaviHub.NoWeb.TCP." + $sid), ("HaviHub.NoWeb.UDP." + $sid) -ErrorAction SilentlyContinue
  New-NetFirewallRule -Name ("HaviHub.NoWeb.TCP." + $sid) -DisplayName "Havi Hub: juego sin páginas web (TCP)" -Group '${GROUP}' -Direction Outbound -Action Block -Protocol TCP -RemotePort ${WEB_PORTS.join(',')} -Package $sid -Profile Any | Out-Null
  New-NetFirewallRule -Name ("HaviHub.NoWeb.UDP." + $sid) -DisplayName "Havi Hub: juego sin páginas web (UDP)" -Group '${GROUP}' -Direction Outbound -Action Block -Protocol UDP -RemotePort ${UDP_PORTS.join(',')} -Package $sid -Profile Any | Out-Null
  & "$env:SystemRoot\\System32\\CheckNetIsolation.exe" LoopbackExempt -a ("-p=" + $sid) | Out-Null
}`;
}

function parseCheck(text, sids) {
  let j;
  try {
    j = JSON.parse(text.trim());
  } catch {
    return null;
  }
  const off = [].concat(j.firewallOff || []).filter(Boolean);
  const per = j.sids || {};
  const missing = sids.filter((s) => !(per[s] && per[s].rules && per[s].loopback));
  return { firewallOff: off, missing };
}

// { firewallOff: [profiles off], missing: [SIDs without their rules] }, or null when it can't be told
const recent = new Map(); // sid → when it was last seen ready
async function check(sids, { fresh = false } = {}) {
  const want = [...new Set(sids.filter((s) => SID.test(s)))];
  const now = Date.now();
  const unknown = fresh ? want : want.filter((s) => !(recent.get(s) > now - 2 * 60 * 1000));
  if (!unknown.length) return { firewallOff: [], missing: [] };
  const res = { firewallOff: [], missing: [] };
  for (let i = 0; i < unknown.length; i += CHECK_BATCH) {
    const some = unknown.slice(i, i + CHECK_BATCH);
    const r = await system.run(sysExe('powershell.exe'), psArgs(checkScript(some)));
    const part = parseCheck(r.out, some);
    // (part of the answer is no answer)
    if (!part) return null;
    res.missing.push(...part.missing);
    res.firewallOff = [...new Set([...res.firewallOff, ...part.firewallOff])];
  }
  if (!res.firewallOff.length) for (const s of unknown) if (!res.missing.includes(s)) recent.set(s, now);
  return res;
}

// Windows asks the person (UAC); true when the rules are there afterwards
async function setup(sids) {
  const want = [...new Set(sids.filter((s) => SID.test(s)))];
  if (!want.length) return true;
  // (more than fit in one command line: more than one question)
  for (let i = 0; i < want.length; i += BATCH) await setupSome(want.slice(i, i + BATCH));
  const after = await check(want, { fresh: true });
  return Boolean(after && !after.missing.length);
}

async function setupSome(want) {
  const inner = psArgs(setupScript(want))
    .map((a) => `'${a}'`)
    .join(',');
  // (the outer PowerShell only asks Windows to start the inner one as administrator)
  const outer = `$p = Start-Process -FilePath "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList ${inner}; exit $p.ExitCode`;
  await system.run(sysExe('powershell.exe'), psArgs(outer), { timeout: 10 * 60 * 1000 });
  for (const s of want) recent.delete(s);
}

module.exports = { sidsOf, check, setup, checkScript, setupScript, parseCheck, SID, ruleName, _system: system };
