// How proven a project is (src/shared/trust.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { trustOf } = require('../src/shared/trust');

const DAY = 24 * 3600 * 1000;
const now = Date.parse('2026-12-16T12:00:00Z');
const ago = (d) => new Date(now - d * DAY).toISOString();

test('trust: a mod everyone uses and that is kept up to date is high', () => {
  const r = trustOf({ downloads: 90e6, follows: 25000, updated: ago(5), created: ago(1500) }, now);
  assert.equal(r.level, 3);
  assert.ok(r.score >= 80);
  assert.deepEqual(r.reasons.map((x) => x.id), ['millions', 'updated']);
});

test('trust: popular but abandoned drops a level', () => {
  const kept = trustOf({ downloads: 300000, follows: 900, updated: ago(20), created: ago(900) }, now);
  const old = trustOf({ downloads: 300000, follows: 900, updated: ago(1200), created: ago(2000) }, now);
  assert.equal(kept.level, 3);
  assert.ok(old.level < kept.level);
  assert.ok(old.reasons.some((x) => x.id === 'stale' && !x.good));
});

test('trust: a brand new project with few downloads is "poco conocido", not a warning', () => {
  const r = trustOf({ downloads: 300, follows: 2, updated: ago(1), created: ago(6) }, now);
  assert.equal(r.level, 1);
  assert.deepEqual(r.reasons.map((x) => x.id), ['few', 'updated', 'new']);
});

test('trust: open code is a reason on the page, without changing the level', () => {
  const base = { downloads: 40000, follows: 300, updated: ago(40), created: ago(400) };
  const list = trustOf(base, now);
  const page = trustOf({ ...base, links: { source: 'https://github.com/x/y' } }, now);
  assert.equal(page.level, list.level);
  assert.equal(page.score, list.score);
  assert.ok(page.reasons.some((x) => x.id === 'open'));
});

test('trust: missing or odd data does not break it', () => {
  assert.equal(trustOf(null), null);
  const r = trustOf({ downloads: 'x', follows: -4, updated: 'nunca', created: null }, now);
  assert.equal(r.level, 1);
  assert.ok(r.score >= 0 && r.score <= 100);
  const max = trustOf({ downloads: 1e12, follows: 1e9, updated: now, created: 0 }, now);
  assert.ok(max.score <= 100);
});
