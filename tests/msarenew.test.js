// A Microsoft account's Minecraft session renewed with its refresh token
// (src/main/prism/msarenew.js, and Accounts.renew / renewDue), against a
// stand-in for Microsoft, Xbox Live and Minecraft.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('../src/main/util/http');
const msarenew = require('../src/main/prism/msarenew');
const { Accounts } = require('../src/main/prism/accounts');

const CLIENT = '10ba024d-897d-422d-bf41-2f818b9a1468';
const NOW = Date.parse('2026-12-14T12:00:00Z');

function account(over = {}) {
  return {
    type: 'MSA',
    'msa-client-id': CLIENT,
    msa: { iat: 1, exp: 2, token: 'old-msa', refresh_token: 'R1', extra: { scope: 'XboxLive.SignIn' } },
    utoken: { token: 'old-u', extra: { uhs: 'U' } },
    'xrp-mc': { token: 'old-x', extra: { uhs: 'U' } },
    ygg: { iat: 1, exp: Math.floor(Math.min(NOW, Date.now()) / 1000) - 10, token: 'old-mc' },
    profile: { id: 'p1', name: 'Havi', skin: { id: '', url: '', variant: '' }, capes: [] },
    entitlement: { ownsMinecraft: true, canPlayMinecraft: true },
    active: true,
    ...over,
  };
}

// the four services; each can be told to answer otherwise
function services({ msa, xbl, xsts, mc } = {}) {
  const calls = [];
  http.setFetch(async (url, opts) => {
    const body = typeof opts.body === 'string' ? opts.body : '';
    calls.push({ url, body, headers: opts.headers || {} });
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (url === msarenew.MSA_TOKEN_URL) return msa ? msa(body) : json({ access_token: 'new-msa', refresh_token: 'R2', expires_in: 3600, token_type: 'Bearer', scope: 'XboxLive.SignIn XboxLive.offline_access' });
    if (url === msarenew.XBL_URL) return xbl ? xbl(body) : json({ IssueInstant: '2026-12-14T12:00:00Z', NotAfter: '2026-12-28T12:00:00Z', Token: 'new-u', DisplayClaims: { xui: [{ uhs: 'U' }] } });
    if (url === msarenew.XSTS_URL) return xsts ? xsts(body) : json({ IssueInstant: '2026-12-14T12:00:00Z', NotAfter: '2026-12-15T04:00:00Z', Token: 'new-x', DisplayClaims: { xui: [{ uhs: 'U' }] } });
    if (url === msarenew.MC_LOGIN_URL) return mc ? mc(body) : json({ username: 'abc', access_token: 'new-mc', expires_in: 86400, token_type: 'Bearer' });
    return new Response('no', { status: 404 });
  });
  return calls;
}

test('a session is renewed through Microsoft, Xbox Live and Minecraft, as the engine does', async () => {
  const calls = services();
  const before = account();
  const r = await msarenew.renewAccount(before, { clientId: CLIENT, now: NOW });
  assert.deepEqual(
    calls.map((c) => c.url),
    [msarenew.MSA_TOKEN_URL, msarenew.XBL_URL, msarenew.XSTS_URL, msarenew.MC_LOGIN_URL],
  );
  const form = new URLSearchParams(calls[0].body);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('client_id'), CLIENT);
  assert.equal(form.get('refresh_token'), 'R1');
  assert.equal(form.get('scope'), 'XboxLive.SignIn XboxLive.offline_access');
  assert.equal(JSON.parse(calls[1].body).Properties.RpsTicket, 'd=new-msa');
  assert.deepEqual(JSON.parse(calls[2].body).Properties.UserTokens, ['new-u']);
  assert.equal(JSON.parse(calls[2].body).RelyingParty, 'rp://api.minecraftservices.com/');
  assert.deepEqual(JSON.parse(calls[3].body), { xtoken: 'XBL3.0 x=U;new-x', platform: 'PC_LAUNCHER' });
  assert.equal(r.msa.token, 'new-msa');
  assert.equal(r.msa.refresh_token, 'R2', 'the new refresh token is kept');
  assert.equal(r.ygg.token, 'new-mc');
  assert.equal(r.ygg.exp, Math.floor(NOW / 1000) + 86400);
  assert.equal(r.utoken.exp, Date.parse('2026-12-28T12:00:00Z') / 1000);
  assert.equal(r['xrp-mc'].extra.uhs, 'U');
  assert.deepEqual(r.profile, before.profile, 'the rest of the account stays');
  assert.equal(before.ygg.token, 'old-mc', 'the account given is left as it was');
});

test('without a new refresh token from Microsoft, the old one is kept', async () => {
  services({ msa: () => new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 }), { status: 200 }) });
  const r = await msarenew.renewAccount(account(), { clientId: CLIENT, now: NOW });
  assert.equal(r.msa.refresh_token, 'R1');
});

test('a refused refresh token means signing in again; a server that fails, trying later', async () => {
  services({ msa: () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'AADSTS70000: expired' }), { status: 400 }) });
  await assert.rejects(msarenew.renewAccount(account(), { clientId: CLIENT, now: NOW }), (e) => e.kind === 'signin');
  services({ msa: () => new Response('down', { status: 503 }) });
  await assert.rejects(msarenew.renewAccount(account(), { clientId: CLIENT, now: NOW }), (e) => e.kind === 'network');
  services({ xsts: () => new Response(JSON.stringify({ XErr: 2148916233 }), { status: 401 }) });
  await assert.rejects(msarenew.renewAccount(account(), { clientId: CLIENT, now: NOW }), (e) => e.kind === 'signin' && /2148916233/.test(e.message));
  http.setFetch(async () => {
    throw new Error('offline');
  });
  await assert.rejects(msarenew.renewAccount(account(), { clientId: CLIENT, now: NOW }), (e) => e.kind === 'network');
});

test('which accounts can and need to renew', () => {
  assert.equal(msarenew.canRenew(account(), CLIENT), true);
  assert.equal(msarenew.canRenew(account({ 'msa-client-id': 'someone-else' }), CLIENT), false, 'signed in with another app: only that app can renew it');
  assert.equal(msarenew.canRenew(account({ msa: { token: 'x' } }), CLIENT), false);
  assert.equal(msarenew.canRenew({ type: 'Offline', ygg: { token: '0' } }, CLIENT), false);
  const sec = Math.floor(NOW / 1000);
  assert.equal(msarenew.needsRenewal(account({ ygg: { token: 't', exp: sec + 23 * 3600 } }), NOW), false);
  assert.equal(msarenew.needsRenewal(account({ ygg: { token: 't', exp: sec + 3600 } }), NOW), true, 'less than two hours left');
  assert.equal(msarenew.needsRenewal(account({ ygg: undefined }), NOW), true);
});

async function withAccounts(list, fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-renew-'));
  const file = path.join(dir, 'accounts.json');
  await fsp.writeFile(file, JSON.stringify({ formatVersion: 3, accounts: list }));
  try {
    await fn(new Accounts({ accountsFile: () => file }, { msaClientId: () => CLIENT }), file);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

test('accounts.json gets the new session; other accounts and fields are left alone', async () => {
  services();
  const offline = { type: 'Offline', ygg: { token: '0' }, profile: { id: 'off', name: 'Offline' } };
  await withAccounts([account(), offline], async (accounts, file) => {
    const before = (await accounts.list()).find((a) => a.id === 'p1');
    assert.equal(before.tokenValid, false);
    assert.equal(before.renews, true);
    const r = await accounts.renewDue();
    assert.equal(r.renewed, 1);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.accounts[0].ygg.token, 'new-mc');
    assert.equal(data.accounts[0].msa.refresh_token, 'R2');
    assert.equal(data.accounts[0].active, true);
    assert.deepEqual(data.accounts[0].entitlement, { ownsMinecraft: true, canPlayMinecraft: true });
    assert.deepEqual(data.accounts[1], offline);
    assert.equal((await accounts.list()).find((a) => a.id === 'p1').tokenValid, true);
    // fresh now: nothing to do
    assert.equal((await accounts.renewDue()).renewed, 0);
  });
});

test('an expired session is renewed before a skin change instead of asking to sign in', async () => {
  services();
  await withAccounts([account()], async (accounts) => {
    assert.equal(await accounts.token('p1'), 'new-mc');
  });
});

test('with no internet a skin change does not say that the session expired', async () => {
  http.setFetch(async () => {
    throw new TypeError('fetch failed');
  });
  await withAccounts([account()], async (accounts) => {
    await assert.rejects(accounts.token('p1'), (e) => e.code === 'NETWORK' && Boolean(e.i18n) && !/expir/.test(e.message));
    assert.equal((await accounts.list())[0].renewRefused, false);
    services({ msa: () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }) });
    await assert.rejects(accounts.token('p1'), (e) => e.code === 'TOKEN_EXPIRED');
  });
});

test('several changes in a row: Mojang asking to wait is said so', async () => {
  let status = 429;
  http.setFetch(async () => new Response('', { status, headers: { 'retry-after': '0.01' } }));
  await withAccounts([account({ ygg: { iat: 1, exp: Date.now(), token: 'T' } })], async (accounts) => {
    await assert.rejects(accounts.setCape('p1', 'c'), (e) => Boolean(e.i18n) && /esperar un momento/.test(e.message));
    status = 503;
    await assert.rejects(accounts.setCape('p1', 'c'), (e) => Boolean(e.i18n) && /503/.test(e.message) && !/http/i.test(e.message));
  });
});

test('a refused account is shown as such and not tried again until it signs in again', async () => {
  let tries = 0;
  services({
    msa: () => {
      tries++;
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    },
  });
  await withAccounts([account()], async (accounts, file) => {
    const r = await accounts.renewDue();
    assert.equal(r.failed.length, 1);
    assert.equal(r.failed[0].kind, 'signin');
    const a = (await accounts.list())[0];
    assert.equal(a.renewRefused, true);
    assert.equal(a.needsLogin, false, 'a game can still start: the engine tries on its own');
    await accounts.renewDue();
    assert.equal(tries, 1);
    // signed in again: another refresh token
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.accounts[0].msa.refresh_token = 'R9';
    fs.writeFileSync(file, JSON.stringify(data));
    assert.equal((await accounts.list())[0].renewRefused, false);
  });
});

test('the refresh token Microsoft handed is kept when a later step fails, and a refused one is not asked again', async () => {
  let asked = 0;
  let xbox = 500;
  services({
    msa: () => new Response(JSON.stringify({ access_token: 'A', refresh_token: `NEW-${++asked}`, expires_in: 3600 })),
    xbl: () => new Response('{}', { status: xbox }),
  });
  await withAccounts([account()], async (accounts, file) => {
    const old = JSON.parse(fs.readFileSync(file, 'utf8')).accounts[0];
    const e = await accounts.renew('p1').catch((err) => err);
    assert.ok(!require('node:util').inspect(e).includes('NEW-') && !JSON.stringify(e).includes('NEW-'), 'no log prints it');
    const now = JSON.parse(fs.readFileSync(file, 'utf8')).accounts[0];
    assert.equal(now.msa.refresh_token, `NEW-${asked}`);
    assert.deepEqual(now.ygg, old.ygg);
    xbox = 401;
    await accounts.renew('p1').catch(() => {});
    assert.equal((await accounts.list())[0].renewRefused, true);
    const n = asked;
    await accounts.renewDue();
    assert.equal(asked, n);
  });
});
