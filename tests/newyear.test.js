// The New Year is greeted by the clock of each person's computer, in any time
// zone: at their midnight, once a year (src/shared/seasons.js newYearDue)
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { newYearDue, newYearWait, activeSeason } = require('../src/shared/seasons');

test('from midnight to six, once each year', () => {
  assert.equal(newYearDue(new Date(2026, 11, 31, 23, 59, 59, 999)), 0);
  assert.equal(newYearDue(new Date(2027, 0, 1, 0, 0, 0, 0)), 2027);
  assert.equal(newYearDue(new Date(2027, 0, 1, 5, 59)), 2027);
  assert.equal(newYearDue(new Date(2027, 0, 1, 6, 0)), 0);
  assert.equal(newYearDue(new Date(2027, 0, 2, 0, 0)), 0);
  assert.equal(newYearDue(new Date(2027, 0, 1, 1, 0), 2027), 0); // already greeted
  assert.equal(newYearDue(new Date(2028, 0, 1, 0, 0), 2027), 2028);
  assert.equal(newYearDue(new Date(2027, 0, 1, 0, 0), 'x'), 2027);
});

test('it never waits so long that a suspended computer or a trip leaves it late', () => {
  let d = new Date(2026, 11, 31, 23, 57, 0, 250);
  const midnight = new Date(2027, 0, 1).getTime();
  let looks = 0;
  while (d.getTime() < midnight) {
    const w = newYearWait(d);
    assert.ok(w > 0 && w <= 30000, String(w));
    assert.ok(d.getTime() + w <= midnight || midnight - d.getTime() > 60000 - 1, 'it doesn\'t go past midnight');
    d = new Date(d.getTime() + w);
    assert.ok(++looks < 200);
  }
  assert.ok(d.getTime() - midnight < 5, `${d.getTime() - midnight} ms late`);
});

// (the zones people have, the odd ones first: a day apart, with half hours and
// quarters, with summer time in December)
const ZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'Pacific/Marquesas', 'Australia/Lord_Howe', 'Pacific/Chatham', 'America/St_Johns', 'Asia/Kolkata', 'America/Santiago', 'America/Mexico_City', 'America/Argentina/Buenos_Aires', 'America/Sao_Paulo', 'Europe/Madrid', 'Atlantic/Canary', 'Asia/Tokyo', 'UTC'];
test('the same in every time zone', () => {
  const file = path.join(__dirname, '..', 'src', 'shared', 'seasons.js');
  const code = `const s = require(${JSON.stringify(file)});
    const out = {};
    for (const z of ${JSON.stringify(ZONES)}) {
      process.env.TZ = z;
      const m = new Date(2027, 0, 1, 0, 0, 0, 0);
      const at = (ms) => new Date(m.getTime() + ms);
      out[z] = [new Date(m).getTimezoneOffset(), s.newYearDue(at(-1)), s.newYearDue(at(0)), s.nextNewYear(at(-1)) - at(0), s.activeSeason(at(-1)), s.activeSeason(at(0)), s.newYearDue(at(6 * 3600000))];
    }
    console.log(JSON.stringify(out));`;
  const out = JSON.parse(execFileSync(process.execPath, ['-e', code], { encoding: 'utf8' }));
  for (const z of ZONES) assert.deepEqual(out[z].slice(1), [0, 2027, 0, 'newyear', 'newyear', 0], z);
  // and they are really other zones, not the same one sixteen times
  assert.ok(new Set(ZONES.map((z) => out[z][0])).size > 10);
  assert.equal(activeSeason(new Date(2026, 11, 31)), 'newyear');
});
