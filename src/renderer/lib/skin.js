// Skin helpers for the renderer: avatar faces, procedural placeholder textures.
import { paintSkin, paintCape } from '../../shared/skinpaint.js';
import { t } from './i18n.js';

const MAX_PICTURE = 100 * 1024 * 1024; // the biggest file read as a picture

function canvasFromRgba(c) {
  const cv = document.createElement('canvas');
  cv.width = c.w;
  cv.height = c.h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(c.w, c.h);
  img.data.set(c.data);
  ctx.putImageData(img, 0, 0);
  return cv;
}

let defaultSkin = null;
export function defaultSkinUrl() {
  if (!defaultSkin) defaultSkin = canvasFromRgba(paintSkin({ skin: '#d9b08c', hair: '#4a3426', shirt: '#4f8fd9', pants: '#30384d', eyes: '#2a4f8f' })).toDataURL('image/png');
  return defaultSkin;
}

let defaultCape = null;
export function defaultCapeUrl() {
  if (!defaultCape) defaultCape = canvasFromRgba(paintCape({ main: '#6b6f7a', accent: '#c9ccd4' })).toDataURL('image/png');
  return defaultCape;
}

const faceCache = new Map();
// Render the 8x8 face (+ hat layer) of a skin as a crisp avatar data URL.
export function skinFace(src, size = 32) {
  const key = `${src}|${size}`;
  if (faceCache.has(key)) return Promise.resolve(faceCache.get(key));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = size;
      cv.height = size;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 8, 8, 8, 8, 0, 0, size, size);
      ctx.drawImage(img, 40, 8, 8, 8, 0, 0, size, size);
      const url = cv.toDataURL('image/png');
      faceCache.set(key, url);
      resolve(url);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// Detect slim (Alex-style) arms: pixel (54, 20) is transparent on slim skins
export function detectSlim(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.height !== 64) return resolve(false);
      const cv = document.createElement('canvas');
      cv.width = 64;
      cv.height = 64;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const a = ctx.getImageData(54, 20, 1, 1).data[3];
      resolve(a === 0);
    };
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

// The picture in a file the person chose, as a data URL. An empty file, one
// far too big or one the browser can't draw is an error said in plain words.
export async function readPicture(file) {
  if (!file || !file.size) throw new Error(t('Esa imagen está vacía. Elige otra.'));
  if (file.size > MAX_PICTURE) throw new Error(t('Esa imagen es demasiado grande. Elige una más pequeña.'));
  const url = await readFileAsDataUrl(file);
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error(t('Ese archivo no es una imagen o está dañado. Usa un PNG, JPG, WebP o GIF.')));
    img.src = url;
  });
  return { url, img };
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    // moved or deleted since it was chosen, or a folder
    r.onerror = () => reject(new Error(t('No se pudo leer ese archivo.')));
    r.readAsDataURL(file);
  });
}

export function dataUrlToBytes(url) {
  const b64 = url.split(',')[1] || '';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
