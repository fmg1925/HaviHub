// Windows: the firewall's rules for games without web pages
// (src/main/app/winfirewall.js). Only the scripts and the answers are tested
// here; the real rules, in CI on Windows (scripts/sandbox-test.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fw = require('../src/main/app/winfirewall');
const { WEB_PORTS } = require('../src/main/sandbox');

const SID = 'S-1-15-2-1234567890-123456789-1234567890-12345678-1234567890-123456789-1234567890';

test('only AppContainer SIDs are SIDs', () => {
  assert.ok(fw.SID.test(SID));
  for (const bad of ['S-1-5-21-1-2-3-4', `${SID}'; Remove-Item C:\\ -Recurse; '`, 'S-1-15-2-1-2-3', `${SID}\n`, '']) assert.equal(fw.SID.test(bad), false, bad);
});

test('the administrator script makes the rules for each SID, and nothing else gets into it', async () => {
  const text = fw.setupScript([SID]);
  assert.match(text, new RegExp(`-Protocol TCP -RemotePort ${WEB_PORTS.join(',')} -Package \\$sid`));
  assert.match(text, /-Protocol UDP -RemotePort 80,443 -Package \$sid/);
  assert.match(text, /-Direction Outbound -Action Block/);
  assert.match(text, /LoopbackExempt -a \("-p=" \+ \$sid\)/);
  assert.match(text, new RegExp(`\\$sids = @\\('${SID}'\\)`));
  // a value that isn't a SID never reaches Windows (setup leaves it out, with nothing to do)
  assert.equal(await fw.setup([`${SID}'; calc; '`, 'x']), true);
});

test("the check's answer: what is missing, and a firewall that is off", () => {
  const other = SID.replace(/0$/, '9');
  const ok = { firewallOff: [], sids: { [SID]: { rules: true, loopback: true }, [other]: { rules: true, loopback: false } } };
  assert.deepEqual(fw.parseCheck(JSON.stringify(ok), [SID, other]), { firewallOff: [], missing: [other] });
  // PowerShell gives one profile as a string, more as a list
  assert.deepEqual(fw.parseCheck(JSON.stringify({ firewallOff: 'Public', sids: ok.sids }), [SID]).firewallOff, ['Public']);
  assert.equal(fw.parseCheck('Get-NetFirewallRule : not recognized', [SID]), null, 'an answer that cannot be read is no answer');
  assert.match(fw.checkScript([SID]), /Get-NetFirewallProfile/);
});

test("both scripts use PowerShell's own modules only", () => {
  for (const script of [fw.checkScript([SID]), fw.setupScript([SID])]) assert.equal(script.split('\n')[0], '$env:PSModulePath = "$PSHOME\\Modules"');
});

// SIDs as long as they get
const many = (n, first = 1000000000) => Array.from({ length: n }, (_, i) => `S-1-15-2-${Array.from({ length: 7 }, () => first + i).join('-')}`);
const length = (file, args) => [file, ...args].reduce((n, a) => n + a.length + 3, 0);
const asked = (args) => [...new Set(Buffer.from(args.at(-1), 'base64').toString('utf16le').match(/S-1-15-2(?:-\d+){7}/g) || [])];
const ready = (sids) => JSON.stringify({ firewallOff: [], sids: Object.fromEntries(sids.map((s) => [s, { rules: true, loopback: true }])) });

function answer(t, fn) {
  const { run } = fw._system;
  t.after(() => (fw._system.run = run));
  const calls = [];
  fw._system.run = async (file, args) => {
    calls.push({ file, args });
    return { code: 0, out: fn(args, calls.length), err: '' };
  };
  return calls;
}

test('any number of profiles fits: each is asked about once, in as many turns as it takes', async (t) => {
  const sids = many(200);
  const calls = answer(t, (args) => ready(asked(args).filter((s) => s !== sids[150])));
  assert.deepEqual(await fw.check([...sids, sids[0]], { fresh: true }), { firewallOff: [], missing: [sids[150]] });
  assert.ok(calls.length > 1);
  for (const c of calls) assert.ok(length(c.file, c.args) < 32000, `${length(c.file, c.args)} characters`);
  assert.deepEqual(calls.flatMap((c) => asked(c.args)), sids);
});

test('one turn without an answer is no answer, and nothing is taken for ready', async (t) => {
  const sids = many(200, 2000000000);
  const calls = answer(t, (args, n) => (n === 3 ? '' : ready(asked(args))));
  assert.equal(await fw.check(sids, { fresh: true }), null);
  const before = calls.length;
  await fw.check([sids[0]]);
  assert.equal(calls.length, before + 1, 'the first one is asked about again');
});

test("the administrator's script fits in Windows' command line too", async (t) => {
  const sids = many(100, 3000000000);
  const calls = answer(t, (args) => ready(asked(args)));
  assert.equal(await fw.setup(sids), true);
  for (const c of calls) assert.ok(length(c.file, c.args) < 32000, `${length(c.file, c.args)} characters`);
});
