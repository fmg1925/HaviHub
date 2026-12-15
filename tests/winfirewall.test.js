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
