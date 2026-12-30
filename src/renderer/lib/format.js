// Formatting helpers (dates, durations, sizes, numbers)
import { t, getLanguage } from './i18n.js';
import { LIMITS } from '../../shared/limits.js';

const loc = () => (getLanguage() === 'es' ? 'es-CL' : 'en-US');

export function formatDate(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toLocaleDateString(loc(), { month: '2-digit', day: '2-digit', year: 'numeric' });
}

export function formatDateTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' });
}

// the name offered for a copy of a profile: a long one is cut, so that
// "(copia)" still fits and tells them apart
export function copyName(name) {
  const over = Array.from(t('{name} (copia)', { name })).length - LIMITS.instanceName;
  return t('{name} (copia)', { name: over > 0 ? Array.from(name).slice(0, -over).join('').trimEnd() : name });
}

// only the time, written as formatDateTime writes it
export function formatTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString(loc(), { timeStyle: 'short' });
}

export function timeAgo(input) {
  const ms = typeof input === 'number' ? input : Date.parse(input);
  if (!ms) return '—';
  const diff = Date.now() - ms;
  const min = 60000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < hour) return t('Hace {n} min', { n: Math.max(1, Math.round(diff / min)) });
  if (diff < day) return t('Hace {n} h', { n: Math.round(diff / hour) });
  if (diff < 30 * day) return Math.round(diff / day) === 1 ? t('Ayer') : t('Hace {n} días', { n: Math.round(diff / day) });
  if (diff < 365 * day) return Math.round(diff / (30 * day)) === 1 ? t('Hace 1 mes') : t('Hace {n} meses', { n: Math.round(diff / (30 * day)) });
  return Math.round(diff / (365 * day)) === 1 ? t('Hace 1 año') : t('Hace {n} años', { n: Math.round(diff / (365 * day)) });
}

export function formatPlaytime(seconds) {
  if (!seconds) return '0m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h >= 1) return `${h}h${m && h < 10 ? ` ${m}m` : ''}`;
  return `${Math.max(1, m)}m`;
}

export function formatSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${number(v, i === 0 ? 0 : 1, 1)} ${units[i]}`;
}

// with the language's own decimal mark: 1,5 in Spanish, 1.5 in English
const number = (v, max, min = 0) => v.toLocaleString(loc(), { maximumFractionDigits: max, minimumFractionDigits: Math.min(min, max), useGrouping: false });

export function formatCount(n) {
  if (!n) return '0';
  // in Spanish a "billón" is a million millions: from there on, still millions
  if (n >= 1e9) return getLanguage() === 'es' ? `${number(n / 1e6, 0)}M` : `${number(n / 1e9, 1)}B`;
  if (n >= 1e6) return `${number(n / 1e6, 1)}M`;
  if (n >= 1e3) return `${number(n / 1e3, 1)}K`;
  return String(n);
}

const HIDDEN = '••••••';

// The account's name where it is shown: nothing of it in streamer mode
export function shownName(account, config) {
  if (!account) return '';
  return config && config.privacy && config.privacy.streamerMode ? HIDDEN : account.name;
}

// A saved skin's name: one put on elsewhere is kept with the account's name,
// which streamer mode hides
export function shownSkinName(name, accounts, config) {
  const lower = String(name || '').toLowerCase();
  const own = (accounts || []).find((a) => a.name && lower.includes(a.name.toLowerCase()));
  return own && shownName(own, config) !== own.name ? HIDDEN : name;
}

// A server's address without what says whose it is: 2*.***.**.151 for an
// IPv4, only the ending of a name (casa.example.org is ••••••.org), nothing of
// an IPv6. The port stays.
export function maskIp(ip) {
  if (!ip) return '';
  const s = String(ip).trim();
  const v6 = /^\[.*\](?::(\d+))?$/.exec(s);
  if (v6) return HIDDEN + (v6[1] ? `:${v6[1]}` : '');
  if (s.split(':').length > 2) return HIDDEN;
  const [host, port] = s.split(':');
  const end = port ? `:${port}` : '';
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((p) => /^\d+$/.test(p))) {
    return `${parts[0][0]}${'*'.repeat(Math.max(0, parts[0].length - 1))}.${'*'.repeat(parts[1].length)}.${'*'.repeat(parts[2].length)}.${parts[3]}${end}`;
  }
  const named = parts.filter(Boolean); // a name may end in a dot of its own
  return HIDDEN + (named.length > 1 ? `.${named[named.length - 1]}` : '') + end;
}

// A saved server's name, masked like its address when it is the address (one
// saved with no name) or has it inside.
export function maskServerName(name, ip) {
  const address = String(ip || '').trim().toLowerCase();
  const host = /:.*:/.test(address) && !address.startsWith('[') ? address : address.replace(/:\d+$/, '');
  return host && String(name || '').toLowerCase().includes(host) ? maskIp(ip) : name;
}

export function compareVersions(a, b) {
  const pa = String(a).split(/[.\-+]/);
  const pb = String(b).split(/[.\-+]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || '0';
    const y = pb[i] || '0';
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// what is different in a point of a profile's history (HistoryTab)
export function changesLabel(c) {
  const parts = [];
  const say = (n, one, many) => n && parts.push(n === 1 ? one : many);
  say(c.added.length, t('1 añadido'), t('{n} añadidos', { n: c.added.length }));
  say(c.removed.length, t('1 quitado'), t('{n} quitados', { n: c.removed.length }));
  say(c.changed.length, t('1 cambiado'), t('{n} cambiados', { n: c.changed.length }));
  say(c.disabled.length, t('1 desactivado'), t('{n} desactivados', { n: c.disabled.length }));
  say(c.enabled.length, t('1 activado'), t('{n} activados', { n: c.enabled.length }));
  say(c.settings, t('1 archivo de ajustes'), t('{n} archivos de ajustes', { n: c.settings }));
  return parts.length ? parts.join(' · ') : t('Sin cambios');
}

// the notice after reloading screenshots: what came and went, or nothing new
export function shotsChange(r) {
  if (!r) return t('Actualizado');
  const parts = [];
  if (r.added) parts.push(r.added === 1 ? t('1 captura nueva') : t('{n} capturas nuevas', { n: r.added }));
  if (r.gone) parts.push(r.gone === 1 ? t('1 captura ya no está') : t('{n} capturas ya no están', { n: r.gone }));
  return parts.length ? parts.join(' · ') : t('Capturas al día: no hay nuevas');
}

// the notice after looking for updates by hand
export function updatesFound(r) {
  if (!r) return null;
  if (r.updates) return r.updates === 1 ? t('1 actualización disponible') : t('{n} actualizaciones disponibles', { n: r.updates });
  return r.partial ? null : t('Todo está al día');
}

// a screenshot too big for a preview (thumbs.js) is shown from its own file
export const wholePicture = (url) => (e) => {
  const img = e.currentTarget;
  if (img.dataset.whole) return;
  img.dataset.whole = '1';
  img.src = url;
};
