// Project descriptions and changelogs (Markdown from Modrinth, HTML from
// CurseForge), cleaned before they are shown.
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { t } from './i18n.js';

// A YouTube video's player address, whichever way the description gives it
// (a link to the video, youtu.be, without https, without "www"): the player
// at www.youtube.com, the only one the page lets in; null if it is no video
const YOUTUBE = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);
export function videoPlayer(src) {
  let u;
  try {
    u = new URL(String(src || '').trim().replace(/^\/\//, 'https://'));
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !YOUTUBE.has(u.hostname.toLowerCase())) return null;
  const host = u.hostname.toLowerCase();
  let id = '';
  if (host === 'youtu.be') id = u.pathname.slice(1);
  else if (u.pathname.startsWith('/embed/')) id = u.pathname.slice(7);
  else if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
  else if (u.pathname.startsWith('/shorts/')) id = u.pathname.slice(8);
  if (!/^[\w-]{6,}$/.test(id) && id !== 'videoseries') return null;
  const q = new URLSearchParams();
  for (const k of ['list', 'start', 't', 'si']) if (u.searchParams.get(k)) q.set(k === 't' ? 'start' : k, u.searchParams.get(k).replace(/s$/, ''));
  return `https://www.youtube.com/embed/${id}${q.toString() ? `?${q}` : ''}`;
}

// a video's address, made the player's before the check of addresses
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.tagName === 'IFRAME' && data.attrName === 'src') {
    const player = videoPlayer(data.attrValue);
    if (player) data.attrValue = player;
  }
  // a look that asks a server for something: nobody would see that it does
  if (data.attrName === 'style' && /\\|(?:url|src|var)\s*\(|image/i.test(data.attrValue)) data.keepAttr = false;
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
  if (node.tagName === 'IMG') node.setAttribute('loading', 'lazy');
  // a player says what it is
  if (node.tagName === 'IFRAME' && !node.getAttribute('title')) node.setAttribute('title', t('Video de YouTube'));
  // only YouTube's own player, checked by its address (not by text matching,
  // which "data-src=…youtube.com" or "youtube.com.example.net" would fool)
  if (node.tagName === 'IFRAME') {
    if (!isVideoPlayer(node.getAttribute('src'))) {
      node.removeAttribute('src');
      node.removeAttribute('srcdoc');
    } else {
      // the size is the page's (a full-width 16:9 player), not the description's
      node.removeAttribute('width');
      node.removeAttribute('height');
      node.removeAttribute('style');
      node.setAttribute('allowfullscreen', '');
      node.setAttribute('loading', 'lazy');
      node.setAttribute('class', 'video-player');
    }
  }
});

function isVideoPlayer(src) {
  try {
    const u = new URL(String(src || ''));
    return u.protocol === 'https:' && u.hostname === 'www.youtube.com' && u.pathname.startsWith('/embed/');
  } catch {
    return false;
  }
}

export function renderBody(body, format) {
  const html = format === 'markdown' ? marked.parse(body || '', { gfm: true, breaks: false }) : body || '';
  return DOMPurify.sanitize(html, {
    // (nothing of the page's own look or names, and no sound by itself)
    FORBID_ATTR: ['class', 'id', 'name', 'autoplay', 'background'],
    FORBID_TAGS: ['style', 'script', 'form', 'input', 'button', 'object', 'embed'],
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allowfullscreen'],
    ALLOWED_URI_REGEXP: /^(?:https?:|data:image\/)/i,
  }).replace(/<iframe(?![^>]*src="https:\/\/www\.youtube\.com\/embed\/)[^>]*>.*?<\/iframe>/gis, '');
}

// A click in one of these texts: its links open in the browser (open(url))
export function openLinks(open) {
  return (e) => {
    const a = e.target.closest('a');
    if (!a || !a.href) return;
    e.preventDefault();
    open(a.href);
  };
}
