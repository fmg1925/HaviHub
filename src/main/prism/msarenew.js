// Renewing a Microsoft account's Minecraft session without signing in again.
// Minecraft's access token lasts 24 hours; Microsoft's refresh token (kept in
// accounts.json by the engine when the person signed in) lasts much longer and
// is renewed with every use. With it Havi Hub gets a new Minecraft token the
// same way the engine does before a game (Prism Launcher's AuthFlow, Refresh):
//   1. Microsoft: a new access token (and refresh token) for the app the
//      account signed in with (its "msa-client-id")
//   2. Xbox Live: the user token (user.auth.xboxlive.com)
//   3. Xbox Live: the token for Minecraft's services (XSTS)
//   4. Minecraft: the access token (api.minecraftservices.com/launcher/login)
// and writes them where the engine reads them (accounts.json, format 3), so
// the session stays active without the person doing anything.
const http = require('../util/http');
const { tr, plain, textOf } = require('../../shared/usertext');

const MSA_TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const MSA_SCOPE = 'XboxLive.SignIn XboxLive.offline_access';
const XBL_URL = 'https://user.auth.xboxlive.com/user/authenticate';
const XSTS_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
const MC_RELYING_PARTY = 'rp://api.minecraftservices.com/';
const MC_LOGIN_URL = 'https://api.minecraftservices.com/launcher/login';

// A session is renewed when it has less than this left (seconds)
const RENEW_BEFORE = 2 * 60 * 60;

// Why a renewal failed: 'signin' (the person has to sign in again: the
// refresh token was refused or is missing, or Xbox refused the account) or
// 'network' (try again later)
class RenewError extends Error {
  constructor(kind, message) {
    super(plain(message));
    this.i18n = textOf(message); // what the interface translates (shared/usertext.js)
    this.kind = kind;
  }
}

const nowSec = (now) => Math.floor((now === undefined ? Date.now() : now) / 1000);
const secOf = (iso) => {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? Math.floor(t / 1000) : undefined;
};

// Whether an account (as in accounts.json) is one Havi Hub can renew, and
// needs to: a Microsoft account of this app, with a refresh token, whose
// Minecraft token ends within RENEW_BEFORE (or is missing)
function canRenew(acc, clientId) {
  if (!acc || (acc.type || 'MSA') !== 'MSA') return false;
  if (!acc.msa || typeof acc.msa.refresh_token !== 'string' || !acc.msa.refresh_token) return false;
  return !clientId || String(acc['msa-client-id'] || '').toLowerCase() === String(clientId).toLowerCase();
}

function needsRenewal(acc, now) {
  const exp = acc && acc.ygg && Number(acc.ygg.exp);
  return !(acc && acc.ygg && acc.ygg.token) || !Number.isFinite(exp) || exp < nowSec(now) + RENEW_BEFORE;
}

// fetch-like JSON request: the response's body (parsed) and status, without
// throwing for an HTTP error (each step says what its errors mean)
async function call(url, { form, json, headers = {} }) {
  let res;
  try {
    res = await http.request(url, {
      method: 'POST',
      headers: { Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...headers },
      body: form ? new URLSearchParams(form).toString() : undefined,
      json,
      timeout: 20000,
      retries: 1,
    });
  } catch (e) {
    if (e && e.status) return { status: e.status, body: null };
    throw new RenewError('network', String((e && e.message) || e));
  }
  const text = await res.text().catch(() => '');
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

// An Xbox Live answer ({ IssueInstant, NotAfter, Token, DisplayClaims.xui[{ uhs }] })
// as the engine keeps it
function xboxToken(body, what) {
  const xui = body && body.DisplayClaims && Array.isArray(body.DisplayClaims.xui) ? body.DisplayClaims.xui.find((x) => x && typeof x.uhs === 'string') : null;
  if (!body || typeof body.Token !== 'string' || !xui) throw new RenewError('network', tr('{what} no respondió bien. Prueba en unos minutos.', { what }));
  const extra = {};
  for (const [k, v] of Object.entries(xui)) if (typeof v === 'string') extra[k] = v;
  const out = { token: body.Token, extra };
  const iat = secOf(body.IssueInstant);
  const exp = secOf(body.NotAfter);
  if (iat !== undefined) out.iat = iat;
  if (exp !== undefined) out.exp = exp;
  return out;
}

// The account with a new Minecraft session (a copy: the one given is left
// as it was). Throws a RenewError.
// (once Microsoft answered, the error carries what it handed, .msa, not
// enumerable so that no log prints it)
async function renewAccount(acc, opts = {}) {
  const got = {};
  try {
    return await renewSteps(acc, opts, got);
  } catch (e) {
    if (got.msa && got.msa.refresh_token !== acc.msa.refresh_token) Object.defineProperty(e, 'msa', { value: got.msa, enumerable: false });
    throw e;
  }
}

async function renewSteps(acc, { clientId, now }, got) {
  const id = String(acc['msa-client-id'] || clientId || '');
  if (!canRenew(acc, clientId) || !id) throw new RenewError('signin', tr('La sesión de esta cuenta no se puede renovar sola. Inicia sesión de nuevo.'));

  // 1. Microsoft
  const t0 = nowSec(now);
  const msa = await call(MSA_TOKEN_URL, { form: { client_id: id, grant_type: 'refresh_token', refresh_token: acc.msa.refresh_token, scope: MSA_SCOPE } });
  if (msa.status === 400 || msa.status === 401) {
    // invalid_grant: the refresh token expired or was revoked (password
    // changed, the app's access removed): only signing in again helps
    const why = (msa.body && (msa.body.error_description || msa.body.error)) || `HTTP ${msa.status}`;
    const refused = Boolean(msa.body && /^(invalid_grant|invalid_client|unauthorized_client|interaction_required)$/.test(String(msa.body.error)));
    throw new RenewError(refused ? 'signin' : 'network', `Microsoft: ${String(why).split('\n')[0].slice(0, 300)}`);
  }
  if (msa.status !== 200 || !msa.body || typeof msa.body.access_token !== 'string') throw new RenewError('network', `Microsoft: HTTP ${msa.status}`);
  const msaToken = {
    iat: t0,
    exp: t0 + (Number(msa.body.expires_in) || 3600),
    token: msa.body.access_token,
    // Microsoft may hand a new refresh token: the old one stops being the one to use
    refresh_token: typeof msa.body.refresh_token === 'string' && msa.body.refresh_token ? msa.body.refresh_token : acc.msa.refresh_token,
    extra: { ...(acc.msa.extra || {}) },
  };
  for (const k of ['scope', 'token_type', 'ext_expires_in']) if (msa.body[k] !== undefined) msaToken.extra[k] = msa.body[k];
  got.msa = msaToken;

  // 2. Xbox Live user token
  const xbl = await call(XBL_URL, {
    json: { Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${msaToken.token}` }, RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT' },
    headers: { 'x-xbl-contract-version': '1' },
  });
  if (xbl.status === 401 || xbl.status === 403) throw new RenewError('signin', `Xbox Live: HTTP ${xbl.status}`);
  if (xbl.status !== 200) throw new RenewError('network', `Xbox Live: HTTP ${xbl.status}`);
  const utoken = xboxToken(xbl.body, 'Xbox Live');

  // 3. XSTS for Minecraft's services
  const xsts = await call(XSTS_URL, {
    json: { Properties: { SandboxId: 'RETAIL', UserTokens: [utoken.token] }, RelyingParty: MC_RELYING_PARTY, TokenType: 'JWT' },
    headers: { 'x-xbl-contract-version': '1' },
  });
  // 401 with an XErr: no Xbox profile, a child account, a banned one…: the
  // engine's own sign-in explains each one
  if (xsts.status === 401 || xsts.status === 403) throw new RenewError('signin', `Xbox Live (XSTS): ${(xsts.body && xsts.body.XErr) || `HTTP ${xsts.status}`}`);
  if (xsts.status !== 200) throw new RenewError('network', `Xbox Live (XSTS): HTTP ${xsts.status}`);
  const xrpMc = xboxToken(xsts.body, 'XSTS');
  if (xrpMc.extra.uhs !== utoken.extra.uhs) throw new RenewError('network', tr('Xbox Live no respondió bien. Prueba en unos minutos.'));

  // 4. Minecraft
  const mc = await call(MC_LOGIN_URL, { json: { xtoken: `XBL3.0 x=${xrpMc.extra.uhs};${xrpMc.token}`, platform: 'PC_LAUNCHER' } });
  if (mc.status !== 200 || !mc.body || typeof mc.body.access_token !== 'string') throw new RenewError(mc.status === 401 || mc.status === 403 ? 'signin' : 'network', `Minecraft: HTTP ${mc.status}`);
  const t1 = nowSec(now);
  const ygg = { ...(acc.ygg && typeof acc.ygg === 'object' ? acc.ygg : {}), iat: t1, exp: t1 + (Number(mc.body.expires_in) || 86400), token: mc.body.access_token };

  return { ...acc, 'msa-client-id': id, msa: msaToken, utoken, 'xrp-mc': xrpMc, ygg };
}

module.exports = { RENEW_BEFORE, RenewError, canRenew, needsRenewal, renewAccount, MSA_TOKEN_URL, XBL_URL, XSTS_URL, MC_LOGIN_URL };
