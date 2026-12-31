// The stage of the 3D skin viewer: a piece of Minecraft world to stand on.
// Grass blocks at the game's scale (the player is 1.875 blocks tall), small
// hills, grass, flowers and oak trees, the game's sky colours, sun, moon and
// its flat cloud layer. Walking or running, the world goes by under the feet.
// Textures are the game's own (lib/mc-textures.js); without the game on this
// computer, plain stand-ins are painted so there is always ground to stand on.
// In their season there are three more: Christmas (snow on the ground and on
// the spruces, and snowing), Halloween (a stormy night, with rain, lightning
// and someone watching from behind a tree) and New Year (fireworks).
import * as THREE from 'three';
import { PlayerObject } from 'skinview3d';
import { isQuiet, requestFrame, cancelFrame } from './quiet.js';
import { mcTex, onMcTextures } from './mc-textures.js';
import { DYE, randomRecipe, STAR, HEART } from './fireworks.js';
import { frameSeconds, sparkFrame } from './frametime.js';

export const BLOCK = 32 / 1.875; // one block, in the viewer's units (the player model is 32 units tall)
const R = 24; // blocks drawn around the player
const PATH = 2; // the strip the player walks on stays flat this many blocks to each side
// blocks per second, as in the game
export const SPEED = { walk: 4.317, run: 5.612, fly: 14 };

const SKY = {
  day: { top: '#78a7ff', horizon: '#c0d8ff', light: [1, 1, 1], cloud: [1, 1, 1] },
  night: { top: '#02030a', horizon: '#0a0f1f', light: [0.3, 0.34, 0.5], cloud: [0.16, 0.19, 0.3] },
  // a snowy evening: the grey sky of the game's bad weather
  christmas: { top: '#1d2433', horizon: '#4a5568', light: [0.56, 0.6, 0.72], cloud: [0.36, 0.39, 0.46], fog: [6, 18] },
  // a thunderstorm at night: no moon, no stars; the lightning lights it all up
  halloween: { top: '#020306', horizon: '#0b0d14', light: [0.22, 0.24, 0.32], cloud: [0.07, 0.08, 0.11], fog: [9, 22], flash: { top: '#3a4050', horizon: '#6a7284' } },
  newyear: { top: '#02030a', horizon: '#0a0f1f', light: [0.3, 0.34, 0.5], cloud: [0.16, 0.19, 0.3] },
};
// what each scene has
// What decorates each festive scene, all of it the game's own blocks, put
// here and there on the ground (chance: of a column having one):
//   cobwebs and dead bushes, mossy cobblestone graves, glowstone and lit
//   redstone lamps (Christmas has its snow golems: see SkyScene.buildGolems)
const PROPS = {
  halloween: [
    { cross: 'block/cobweb', chance: 0.01 },
    { cross: 'block/dead_bush', chance: 0.018 },
    { stack: ['block/mossy_cobblestone'], chance: 0.005 },
  ],
  newyear: [
    { stack: ['block/glowstone'], chance: 0.004, glow: true },
    { stack: ['block/redstone_lamp_on'], chance: 0.003, glow: true },
  ],
};

const SCENES = {
  day: { sun: true },
  night: { moon: true, stars: true },
  christmas: { snowy: true, weather: 'snow', golems: 2 },
  halloween: { weather: 'rain', storm: true, watcher: true, pumpkins: true, trees: 0.05 },
  newyear: { moon: true, stars: true, fireworks: true },
};
// the festive scenes: each one only in its season (lib/store.jsx's season)
export const FESTIVE_SCENES = ['christmas', 'halloween', 'newyear'];
// the spruce's crown, from the top down: how far its leaves reach on each layer
const SPRUCE = [0, 1, 2, 1, 2, 3, 2, 3];
const rand = (a, b) => a + Math.random() * (b - a);
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
// how lit each face of a block is, as the game shades them: +x, -x, top, bottom, +z, -z
const FACE = [0.6, 0.6, 1, 0.5, 0.8, 0.8];
const FW_MAX = 2500; // sparks of the fireworks, at most

// ---- small helpers
function hash(x, z, salt = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(salt | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smooth(x, z) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash(xi, zi, 3);
  const b = hash(xi + 1, zi, 3);
  const c = hash(xi, zi + 1, 3);
  const d = hash(xi + 1, zi + 1, 3);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// Two upright strips crossed at a column's middle, w wide and h tall, standing
// on y = 0: from any side, and from above, one of them shows its face
function crossedStrips(w, h) {
  const a = new THREE.PlaneGeometry(w, h);
  a.translate(0, h / 2, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const x = a.getAttribute(name);
    const y = b.getAttribute(name);
    const arr = new Float32Array(x.array.length + y.array.length);
    arr.set(x.array, 0);
    arr.set(y.array, x.array.length);
    geo.setAttribute(name, new THREE.BufferAttribute(arr, x.itemSize));
  }
  const n = a.getAttribute('position').count;
  geo.setIndex([...a.index.array, ...b.index.array].map((v, i) => (i < a.index.count ? v : v + n)));
  a.dispose();
  b.dispose();
  return geo;
}

// To the graphics card, only the first `count` of an attribute: the lists have
// room for the fullest ground there can be, and most of it is never drawn
function sendUsed(attr, count) {
  if (!count) return;
  attr.updateRange.count = count * attr.itemSize;
  attr.needsUpdate = true;
}

// ground height (in blocks) at a place of the world; flat along the path
function heightAt(x, z) {
  const ax = Math.abs(x);
  if (ax <= PATH) return 0;
  const n = smooth(x * 0.17, z * 0.17) * 0.7 + smooth(x * 0.41 + 9, z * 0.41) * 0.3;
  return Math.max(0, Math.min(3, Math.round(n * 4.4 * Math.min(1, (ax - PATH) / 6) - 0.8)));
}
const isTree = (x, z, p = 0.014) => Math.abs(x) >= 5 && hash(x, z, 7) < p && hash(x - 1, z, 7) >= p && hash(x, z - 1, 7) >= p;
// at Halloween, besides: a tree beside the path every few blocks, on both sides (someone always has one to hide behind)

function gradientTexture(top, horizon) {
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, top);
  g.addColorStop(0.5, horizon);
  g.addColorStop(1, horizon);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(cv);
  return tex;
}

// a 16×16 stand-in painted with a little noise (used only without the game's textures)
function painted(base, spread, extra) {
  const cv = document.createElement('canvas');
  cv.width = 16;
  cv.height = 16;
  const g = cv.getContext('2d');
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const k = 1 + (hash(x, y, base[0]) - 0.5) * spread;
      g.fillStyle = `rgb(${Math.round(base[0] * k)},${Math.round(base[1] * k)},${Math.round(base[2] * k)})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  if (extra) extra(g);
  return cv;
}

function pixelTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// A box of an entity's model, its faces cut from the texture as the game
// does (u, v: the corner of its part of the texture; w, h, d in pixels; the
// front at +z, as skinview3d lays the player out)
function entityBox(w, h, d, u, v, tw, th, shrink = 0) {
  const g = new THREE.BoxGeometry(w - 2 * shrink, h - 2 * shrink, d - 2 * shrink);
  const face = (x1, y1, x2, y2) => [
    [x1 / tw, 1 - y2 / th],
    [x2 / tw, 1 - y2 / th],
    [x2 / tw, 1 - y1 / th],
    [x1 / tw, 1 - y1 / th],
  ];
  const top = face(u + d, v, u + w + d, v + d);
  const bottom = face(u + w + d, v, u + w * 2 + d, v + d);
  const left = face(u, v + d, u + d, v + d + h);
  const front = face(u + d, v + d, u + w + d, v + d + h);
  const right = face(u + w + d, v + d, u + w + d * 2, v + h + d);
  const back = face(u + w + d * 2, v + d, u + w * 2 + d * 2, v + h + d);
  const order = (f, a, b, c, e) => [f[a], f[b], f[c], f[e]];
  const uv = [order(right, 3, 2, 0, 1), order(left, 3, 2, 0, 1), order(top, 3, 2, 0, 1), order(bottom, 0, 1, 3, 2), order(front, 3, 2, 0, 1), order(back, 3, 2, 0, 1)].flat(2);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// See the end of SkyScene.build
function edgeFog(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vEdge;').replace(
    '#include <fog_vertex>',
    `#include <fog_vertex>
  vec4 edgeAt = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  edgeAt = instanceMatrix * edgeAt;
#endif
  vEdge = length( ( modelMatrix * edgeAt ).xz );`,
  );
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vEdge;').replace(
    '#include <fog_fragment>',
    `#ifdef USE_FOG
  float fogFactor = max( smoothstep( fogNear, fogFar, vFogDepth ), smoothstep( ${(BLOCK * (R - 9)).toFixed(1)}, ${(BLOCK * (R - 1)).toFixed(1)}, vEdge ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,
  );
}

export class SkyScene {
  constructor(viewer) {
    this.viewer = viewer;
    this.mode = 'none';
    this.motion = 'idle';
    this.paused = false;
    this.scroll = 0; // blocks walked
    this.cell = null; // the whole block the terrain was last laid out for
    this.cloudDrift = 0;
    // what is heard: (kind, { gain, pan, delay }), kinds as lib/skysound.js has them
    this.onSound = null;
    this.stride = 0; // to the next footstep (the game: one each 1/0.6 blocks walked)
    this.rainNext = 0;
    this.last = performance.now();
    this.saved = { far: viewer.camera.far, near: viewer.camera.near, polar: viewer.controls.maxPolarAngle, global: viewer.globalLight.intensity, distance: viewer.controls.maxDistance };
    // where the feet are (the model at rest)
    viewer.playerObject.updateMatrixWorld(true);
    this.feet = new THREE.Box3().setFromObject(viewer.playerObject.skin).min.y;
    this.build();
    this.offTextures = onMcTextures(() => this.rebuild());
    this.tick = (now) => {
      const dt = frameSeconds(now, this.last);
      this.last = now;
      if (this.mode !== 'none' && !isQuiet() && !viewer.renderPaused) this.safeStep(this.paused ? 0 : dt);
      this.raf = requestFrame(this.tick, false);
    };
    this.raf = requestFrame(this.tick, false);
  }

  // The scene is only the background of a skin: whatever goes wrong in it is
  // built again once and, if it still does, left out, and the skin stays there
  // (this view is kept between visits: what breaks it would break them all)
  safeStep(dt) {
    try {
      this.step(dt);
    } catch (e) {
      console.error('sky scene', e);
      if (this.failed) return this.setMode('none', this.noneColor);
      this.failed = true;
      try {
        this.rebuild();
        this.step(0);
      } catch {
        this.setMode('none', this.noneColor);
      }
    }
    return undefined;
  }

  // put away (the 3D view kept while its page is closed): no frames at all
  sleep() {
    cancelFrame(this.raf);
    this.raf = null;
  }

  wake() {
    if (this.raf || this.disposed) return;
    this.last = performance.now();
    this.raf = requestFrame(this.tick, false);
  }

  tex(name, fallback) {
    const t = mcTex(name);
    return pixelTexture(t ? t.canvas : fallback());
  }

  // one material per face of a block, shaded as the game does
  blockMaterials(faces, opts = {}) {
    return faces.map((map, i) => {
      const m = new THREE.MeshBasicMaterial({ map, ...opts });
      m.userData.shade = FACE[i];
      this.lit.push(m);
      return m;
    });
  }

  instanced(geometry, material, max) {
    const mesh = new THREE.InstancedMesh(geometry, material, max);
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.world.add(mesh);
    return mesh;
  }

  build() {
    this.group = new THREE.Group(); // sky: does not turn with the player
    this.world = new THREE.Group(); // ground: laid along the way the player faces
    this.viewer.scene.add(this.group);
    this.viewer.scene.add(this.world);
    this.lit = [];
    const real = Boolean(mcTex('block/dirt'));
    this.real = real;
    // the ground and the trees of the scene shown (snow and spruces at Christmas)
    const scene = SCENES[this.mode] || {};
    this.kind = this.mode;
    this.snowy = Boolean(scene.snowy && mcTex('block/snow') && mcTex('block/grass_block_snow') && mcTex('block/spruce_log'));
    this.treeChance = scene.trees || 0.014;

    // ---- textures
    const dirt = this.tex('block/dirt', () => painted([134, 96, 67], 0.22));
    const top = this.snowy ? this.tex('block/snow') : this.tex('block/grass_block_top#tint', () => painted([124, 176, 78], 0.2));
    const side = this.snowy
      ? this.tex('block/grass_block_snow')
      : this.tex('block/grass_block_side#grass', () =>
          painted([134, 96, 67], 0.22, (g) => {
            for (let x = 0; x < 16; x++) {
              g.fillStyle = `rgb(${110 + Math.round(hash(x, 1, 5) * 30)},${165 + Math.round(hash(x, 2, 5) * 25)},70)`;
              g.fillRect(x, 0, 1, 2 + Math.round(hash(x, 3, 5) * 2));
            }
          }),
        );
    const wood = this.snowy ? 'spruce' : 'oak';
    const log = this.tex(`block/${wood}_log`, () => painted([102, 81, 50], 0.2));
    const logTop = this.tex(`block/${wood}_log_top`, () => painted([160, 130, 78], 0.15));
    const leaves = this.tex(this.snowy && mcTex('block/spruce_leaves#tint') ? 'block/spruce_leaves#tint' : 'block/oak_leaves#tint', () => painted([72, 130, 40], 0.45));

    // ---- blocks
    const cube = new THREE.BoxGeometry(BLOCK, BLOCK, BLOCK);
    const columns = (2 * R + 1) ** 2;
    this.grass = this.instanced(cube, this.blockMaterials([side, side, top, dirt, side, side]), columns);
    this.dirt = this.instanced(cube, this.blockMaterials([dirt, dirt, dirt, dirt, dirt, dirt]), columns * 2);
    this.logs = this.instanced(cube, this.blockMaterials([log, log, logTop, logTop, log, log]), 800);
    this.leaves = this.instanced(cube, this.blockMaterials([leaves, leaves, leaves, leaves, leaves, leaves], { alphaTest: 0.5 }), 9000);
    // the snow that settles on the spruces: a layer two pixels thick
    this.snowLayers = null;
    if (this.snowy) {
      const layer = new THREE.BoxGeometry(BLOCK, BLOCK / 8, BLOCK);
      const snow = this.tex('block/snow');
      this.snowLayers = this.instanced(layer, this.blockMaterials([snow, snow, snow, snow, snow, snow]), 4000);
    }
    // pumpkins about the place at Halloween, some of them lit
    this.pumpkins = null;
    if (scene.pumpkins && mcTex('block/pumpkin_side') && mcTex('block/pumpkin_top')) {
      const pSide = this.tex('block/pumpkin_side');
      const pTop = this.tex('block/pumpkin_top');
      const faces = (front) => this.blockMaterials([pSide, pSide, pTop, pTop, front, pSide]);
      this.pumpkins = [];
      for (const name of ['block/carved_pumpkin', 'block/jack_o_lantern']) {
        if (!mcTex(name)) continue;
        const mats = faces(this.tex(name));
        // a jack o'lantern glows: its face is not darkened by the night
        if (name === 'block/jack_o_lantern') mats[4].userData.glow = true;
        this.pumpkins.push(this.instanced(cube, mats, 300));
      }
    }

    // ---- grass and flowers: two crossed squares, as the game draws them
    const cross = new THREE.BufferGeometry();
    const h = BLOCK / 2;
    const d = h * 0.9;
    cross.setAttribute('position', new THREE.Float32BufferAttribute([-d, 0, -d, d, 0, d, d, BLOCK, d, -d, BLOCK, -d, -d, 0, d, d, 0, -d, d, BLOCK, -d, -d, BLOCK, d], 3));
    cross.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
    cross.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    this.plants = [];
    for (const name of this.snowy ? [] : ['block/short_grass#tint', 'block/poppy', 'block/dandelion', 'block/oxeye_daisy', 'block/cornflower', 'block/azure_bluet']) {
      const t = mcTex(name);
      if (!t) continue;
      const m = new THREE.MeshBasicMaterial({ map: pixelTexture(t.canvas), alphaTest: 0.5, side: THREE.DoubleSide });
      m.userData.shade = 1;
      this.lit.push(m);
      this.plants.push(this.instanced(cross, m, 1400));
    }

    // ---- the scene's decorations (PROPS): only those whose blocks the
    // game's files have
    this.props = [];
    for (const p of PROPS[this.kind] || []) {
      if (p.cross) {
        const t = mcTex(p.cross);
        if (!t) continue;
        const m = new THREE.MeshBasicMaterial({ map: pixelTexture(t.canvas), alphaTest: 0.5, side: THREE.DoubleSide });
        m.userData.shade = 1;
        this.lit.push(m);
        this.props.push({ ...p, meshes: [this.instanced(cross, m, 200)] });
        continue;
      }
      const names = p.stack.map((n) => n.replace(/^pumpkin:/, ''));
      if (!names.every((n) => mcTex(n)) || (p.stack.some((n) => n.startsWith('pumpkin:')) && !(mcTex('block/pumpkin_side') && mcTex('block/pumpkin_top')))) continue;
      const meshes = p.stack.map((n) => {
        const name = n.replace(/^pumpkin:/, '');
        const t = this.tex(name);
        const mats = n.startsWith('pumpkin:')
          ? this.blockMaterials([this.tex('block/pumpkin_side'), this.tex('block/pumpkin_side'), this.tex('block/pumpkin_top'), this.tex('block/pumpkin_top'), t, this.tex('block/pumpkin_side')])
          : this.blockMaterials([t, t, t, t, t, t]);
        if (p.glow) for (const m of mats) m.userData.glow = true;
        return this.instanced(cube, mats, 200);
      });
      this.props.push({ ...p, meshes });
    }

    // ---- everything beyond the blocks: the same ground, lost in the distance
    const farColor = this.snowy ? 0xdce6ee : 0x6f9f4c;
    this.far = new THREE.Mesh(new THREE.PlaneGeometry(BLOCK * 400, BLOCK * 400), new THREE.MeshBasicMaterial({ color: farColor }));
    this.far.material.userData.shade = 1;
    this.far.material.userData.base = new THREE.Color(farColor);
    this.lit.push(this.far.material);
    this.far.rotation.x = -Math.PI / 2;
    this.far.position.y = this.feet - 1;
    this.world.add(this.far);

    // ---- the shadow under the player
    const shadowTex = mcTex('misc/shadow');
    let shadowMap;
    if (shadowTex) {
      shadowMap = new THREE.CanvasTexture(shadowTex.canvas);
    } else {
      const cv = document.createElement('canvas');
      cv.width = 64;
      cv.height = 64;
      const g = cv.getContext('2d');
      const rg = g.createRadialGradient(32, 32, 4, 32, 32, 32);
      rg.addColorStop(0, 'rgba(0,0,0,.9)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, 64, 64);
      shadowMap = new THREE.CanvasTexture(cv);
    }
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(BLOCK, BLOCK), new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, opacity: 0.55, depthWrite: false, color: 0x000000, alphaMap: shadowMap }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = this.feet + 0.15;
    this.shadow.renderOrder = 2;
    this.world.add(this.shadow);

    // ---- sun and moon (drawn added to the sky, as the game does)
    const body = (name, old, size, paint) => {
      let canvas = (mcTex(name) || {}).canvas;
      const atlas = !canvas && (mcTex(old) || {}).canvas;
      if (atlas) {
        // older versions keep the eight moon phases in one picture: the full moon is the first
        const cell = atlas.width >= atlas.height * 2 ? atlas.height / 2 : atlas.width;
        canvas = document.createElement('canvas');
        canvas.width = cell;
        canvas.height = cell;
        canvas.getContext('2d').drawImage(atlas, 0, 0, cell, cell, 0, 0, cell, cell);
      }
      if (!canvas) canvas = paint();
      const map = new THREE.CanvasTexture(canvas);
      map.magFilter = THREE.NearestFilter;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
      this.group.add(mesh);
      return mesh;
    };
    const square = (color, inset) => () => {
      const cv = document.createElement('canvas');
      cv.width = 32;
      cv.height = 32;
      const g = cv.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, 32, 32);
      g.fillStyle = color;
      g.fillRect(inset, inset, 32 - inset * 2, 32 - inset * 2);
      return cv;
    };
    const DIST = 5200;
    const place = (mesh, elevation, azimuth) => {
      mesh.position.set(Math.sin(azimuth) * Math.cos(elevation) * DIST, Math.sin(elevation) * DIST, -Math.cos(azimuth) * Math.cos(elevation) * DIST);
      mesh.lookAt(0, 0, 0);
    };
    this.sun = body('environment/celestial/sun', 'environment/sun', DIST * 0.6, square('#fff6c8', 10));
    this.moon = body('environment/celestial/moon/full_moon', 'environment/moon_phases', DIST * 0.4, square('#d8dde8', 10));
    // behind the player and a little to the left, low enough to be in the picture
    place(this.sun, 0.3, -0.2);
    place(this.moon, 0.3, -0.2);

    // ---- stars
    const r = (() => {
      let s = 42;
      return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    })();
    const pos = [];
    for (let i = 0; i < 1500; i++) {
      const u = r();
      const th = r() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      pos.push(Math.cos(th) * s * 6000, u * 6000 + 60, Math.sin(th) * s * 6000);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, fog: false }));
    this.group.add(this.stars);

    // ---- clouds: the game's cloud map, one flat slab per dot of it
    const CELL = BLOCK * 12;
    const N = 40;
    const cloudMap = (mcTex('environment/clouds') || {}).canvas;
    let filled;
    if (cloudMap) {
      const px = cloudMap.getContext('2d').getImageData(0, 0, Math.min(N, cloudMap.width), Math.min(N, cloudMap.height));
      filled = (x, z) => px.data[(z * px.width + x) * 4 + 3] > 127;
    } else filled = (x, z) => smooth(x * 0.35, z * 0.35) > 0.56;
    const slab = new THREE.BoxGeometry(CELL, BLOCK * 4, CELL);
    const cloudMats = [0.9, 0.9, 1, 0.7, 0.8, 0.8].map((shade) => {
      const m = new THREE.MeshBasicMaterial({ fog: false });
      m.userData.cloud = shade;
      return m;
    });
    this.cloudMats = cloudMats;
    const spots = [];
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) if (filled(x, z)) spots.push([x, z]);
    this.clouds = new THREE.InstancedMesh(slab, cloudMats, spots.length * 2);
    this.clouds.frustumCulled = false;
    const m4 = new THREE.Matrix4();
    let n = 0;
    // twice side by side, so the layer can drift and wrap without a seam
    for (const copy of [0, 1]) for (const [x, z] of spots) this.clouds.setMatrixAt(n++, m4.makeTranslation((x - N / 2 + copy * N) * CELL, 0, (z - N / 2) * CELL));
    this.clouds.userData.span = N * CELL;
    this.clouds.position.y = this.feet + BLOCK * 46;
    this.group.add(this.clouds);

    this.skyTex = {};
    for (const [name, sky] of Object.entries(SKY)) {
      this.skyTex[name] = gradientTexture(sky.top, sky.horizon);
      if (sky.flash) this.skyTex[`${name}:flash`] = gradientTexture(sky.flash.top, sky.flash.horizon);
    }

    // ---- snow or rain, as the game draws its weather: on every column of
    // blocks around, a strip of its picture standing on the highest block
    // (the ground or a tree's crown), two of them crossed, sliding down at
    // its own pace (snow slowly, drifting aside, rain fast). The strips belong to
    // the blocks: they only fall; moving the camera or the skin, they stay
    // where they are, and they show from any side, from above too. Far away
    // they fade out, as the game's do.
    this.weather = null;
    const weatherTex = scene.weather && mcTex(`environment/${scene.weather}`);
    if (weatherTex) {
      const snow = scene.weather === 'snow';
      const H = 24; // blocks
      const map = pixelTexture(weatherTex.canvas);
      // one picture is a block wide and four tall
      map.repeat.set(1, H / 4);
      const m = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: snow ? 0.95 : 0.75 });
      m.userData.shade = snow ? 1.6 : 1.3;
      this.lit.push(m);
      const clock = { value: 0 };
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uClock = clock;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', `#include <common>\nattribute vec4 drop;\nattribute float span;\nuniform float uClock;\nvarying float vFade;`)
          .replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = ( mapTransform * vec3( uv.x, uv.y * span, 1.0 ) ).xy;
  vMapUv.y += fract(drop.x + uClock * drop.y);
  vMapUv.x += uClock * drop.z;
#endif
  vFade = drop.w * smoothstep(1.0, 0.55, uv.y);`,
          );
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying float vFade;`)
          .replace('#include <map_fragment>', `#include <map_fragment>\n  diffuseColor.a *= vFade;`);
      };
      const geo = crossedStrips(BLOCK, H * BLOCK);
      const n = (2 * R + 1) * (2 * R + 1);
      const drops = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      drops.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('drop', drops);
      const spans = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      spans.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('span', spans);
      const mesh = new THREE.InstancedMesh(geo, m, n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.world.add(mesh);
      this.weather = { mesh, drops, spans, clock, snow, H };
    }
    this.clock = 0;

    // ---- the storm: lightning far away, and the flash that lights everything up
    this.storm = Boolean(scene.storm);
    this.flash = 0;
    this.strikes = [];
    this.nextStrike = rand(2, 5);
    this.bolt = null;
    if (this.storm) {
      this.bolt = new THREE.InstancedMesh(new THREE.BoxGeometry(BLOCK * 0.32, BLOCK, BLOCK * 0.32), new THREE.MeshBasicMaterial({ color: 0xc9d6ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), 160);
      this.bolt.count = 0;
      this.bolt.frustumCulled = false;
      this.bolt.visible = false;
      this.group.add(this.bolt);
    }

    // ---- Christmas: snow golems wandering about
    this.buildGolems(scene.golems || 0);

    // ---- the one watching from behind a tree: the game's default player with
    // blank white eyes (the figure of the old Minecraft legend, as in the
    // Halloween scare)
    this.watcher = null;
    const blank = scene.watcher && mcTex('entity/steve#blank-eyes');
    if (blank) {
      const w = new PlayerObject();
      const map = new THREE.CanvasTexture(blank.canvas);
      map.magFilter = THREE.NearestFilter;
      map.minFilter = THREE.NearestFilter;
      w.skin.map = map;
      w.skin.modelType = 'default';
      // only his white eyes shine, through the rain and the fog too (the rest
      // is lit as the night is: hard to make out, until lightning shows him):
      // the eyes of his own face, on the front of his head
      const face = blank.canvas.getContext('2d').getImageData(8, 8, 8, 8);
      const px = face.data;
      for (let i = 0; i < px.length; i += 4) {
        if (!(px[i + 3] > 0 && px[i] > 200 && px[i + 1] > 200 && px[i + 2] > 200)) px[i + 3] = 0;
      }
      const eyes = document.createElement('canvas');
      eyes.width = 8;
      eyes.height = 8;
      eyes.getContext('2d').putImageData(face, 0, 0);
      const glow = new THREE.CanvasTexture(eyes);
      glow.magFilter = THREE.NearestFilter;
      glow.minFilter = THREE.NearestFilter;
      const shine = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshBasicMaterial({ map: glow, transparent: true, alphaTest: 0.5, fog: false }));
      shine.position.set(0, 4, 4.03);
      w.skin.head.add(shine);
      w.cape.visible = false;
      w.elytra.visible = false;
      w.ears.visible = false;
      w.updateMatrixWorld(true);
      w.userData.feet = new THREE.Box3().setFromObject(w.skin).min.y;
      w.userData.map = map;
      w.visible = false;
      this.world.add(w);
      this.watcher = w;
    }
    // he shows up now and then (a while after the scene opens, then every
    // few minutes), and not for long
    this.seen = { next: rand(40, 80), left: 0, at: null, stare: 0, force: false, inView: false, waited: 0 };

    // ---- fireworks: the game's sparks, in its dye colours
    this.fireworks = null;
    if (scene.fireworks && Array.from({ length: 8 }, (_, i) => mcTex(`particle/spark_${i}`)).every(Boolean)) {
      const frames = [];
      for (let i = 0; i < 8; i++) {
        const canvas = mcTex(`particle/spark_${i}`).canvas;
        const map = new THREE.CanvasTexture(canvas);
        map.magFilter = THREE.NearestFilter;
        map.minFilter = THREE.NearestFilter;
        const geo = new THREE.BufferGeometry();
        const pos = new THREE.BufferAttribute(new Float32Array(FW_MAX * 3), 3);
        const col = new THREE.BufferAttribute(new Float32Array(FW_MAX * 3), 3);
        pos.setUsage(THREE.DynamicDrawUsage);
        col.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', pos);
        geo.setAttribute('color', col);
        geo.setDrawRange(0, 0);
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map, size: BLOCK * 1.7, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, sizeAttenuation: true }));
        pts.frustumCulled = false;
        this.group.add(pts);
        frames.push(pts);
      }
      this.fireworks = { frames, parts: [], rockets: [], next: 0.4 };
    }

    // the world comes out of the mist as the game's does at its view
    // distance: the further from the player, the more of the fog's colour,
    // all of it at the edge of what is laid out (so nothing shows up there
    // all at once, walking or turning)
    this.world.traverse((o) => {
      if (!o.isMesh || o === this.weather?.mesh) return;
      for (const m of [].concat(o.material || [])) {
        if (m.fog === false || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) continue;
        m.onBeforeCompile = edgeFog;
      }
    });

    this.cell = null;
    this.setMode(this.mode, this.noneColor);
  }

  // lay the blocks out for the part of the world around the player
  layout(cell) {
    const m = new THREE.Matrix4();
    const base = this.feet - BLOCK / 2;
    let g = 0;
    let dn = 0;
    let lg = 0;
    let lv = 0;
    let sl = 0;
    const pk = [0, 0];
    const trees = [];
    const roof = new Map(); // the highest block of each column with something on the ground (where the weather stops)
    const lift = (x, z, y) => {
      const k = x * 1000 + z;
      if (!(roof.get(k) >= y)) roof.set(k, y);
    };
    const counts = this.plants.map(() => 0);
    for (const p of this.props) p.count = 0;
    const put = (mesh, i, x, y, z) => mesh.setMatrixAt(i, m.makeTranslation(x * BLOCK, base + y * BLOCK, z * BLOCK));
    for (let iz = -R; iz <= R; iz++) {
      const wz = iz + cell;
      for (let ix = -R; ix <= R; ix++) {
        const top = heightAt(ix, wz);
        put(this.grass, g++, ix, top, iz);
        // no holes on a slope: earth down to the lowest neighbour
        const low = Math.min(heightAt(ix - 1, wz), heightAt(ix + 1, wz), heightAt(ix, wz - 1), heightAt(ix, wz + 1));
        for (let y = top - 1; y >= low && dn < this.dirt.instanceMatrix.count; y--) put(this.dirt, dn++, ix, y, iz);
        if (isTree(ix, wz, this.treeChance) || (this.planted && this.planted.x === ix && this.planted.z === wz)) {
          // (in the storm, tall oaks: someone may stand behind one, under its crown)
          const tall = this.snowy || this.watcher ? 6 + Math.floor(hash(ix, wz, 11) * 2) : 4 + Math.floor(hash(ix, wz, 11) * 2);
          trees.push({ x: ix, z: wz, top });
          for (let y = 1; y <= tall && lg < 800; y++) put(this.logs, lg++, ix, top + y, iz);
          const leaf = (dx, dz, ly) => {
            if (lv >= 9000) return;
            put(this.leaves, lv++, ix + dx, top + ly, iz + dz);
            lift(ix + dx, iz + dz, top + ly);
            // the topmost leaf of each column gets the snow
            const k = `${dx},${dz}`;
            if (this.snowLayers && !capped.has(k) && sl < 4000) {
              capped.add(k);
              this.snowLayers.setMatrixAt(sl++, m.makeTranslation((ix + dx) * BLOCK, base + (top + ly) * BLOCK + BLOCK / 2 + BLOCK / 16, (iz + dz) * BLOCK));
            }
          };
          const capped = new Set();
          if (this.snowy) {
            // a spruce: a narrow cone of layers, wider and narrower in turn
            for (let i = 0; i < tall - 1 && i < SPRUCE.length; i++) {
              const ly = tall + 1 - i;
              const w = SPRUCE[i];
              for (let dx = -w; dx <= w; dx++) {
                for (let dz = -w; dz <= w; dz++) {
                  if (w > 0 && Math.abs(dx) === w && Math.abs(dz) === w) continue;
                  if (dx === 0 && dz === 0 && ly <= tall) continue;
                  leaf(dx, dz, ly);
                }
              }
            }
          } else {
            // an oak's crown: two wide layers, two narrow ones (from the top down)
            for (let ly = tall + 1; ly >= tall - 2; ly--) {
              const wide = ly <= tall - 1 ? 2 : 1;
              for (let dx = -wide; dx <= wide; dx++) {
                for (let dz = -wide; dz <= wide; dz++) {
                  const corner = Math.abs(dx) === wide && Math.abs(dz) === wide;
                  if (corner && (wide === 1 || hash(ix + dx, wz + dz, ly) < 0.6)) continue;
                  if (dx === 0 && dz === 0 && ly <= tall) continue;
                  leaf(dx, dz, ly);
                }
              }
            }
          }
        } else if (Math.abs(ix) > 2 && this.props.some((p, k) => hash(ix, wz, 40 + k) < p.chance)) {
          const p = this.props.find((q, k) => hash(ix, wz, 40 + k) < q.chance);
          if (p.cross) {
            if (p.count < 200) p.meshes[0].setMatrixAt(p.count++, m.makeTranslation(ix * BLOCK, base + top * BLOCK + BLOCK / 2, iz * BLOCK));
          } else if (p.count < 200) {
            p.meshes.forEach((mesh, y) => put(mesh, p.count, ix, top + 1 + y, iz));
            p.count++;
            lift(ix, iz, top + p.meshes.length);
          }
        } else if (this.pumpkins && this.pumpkins.length && Math.abs(ix) > 2 && hash(ix, wz, 13) < 0.006) {
          const which = this.pumpkins.length > 1 && hash(ix, wz, 14) < 0.55 ? 1 : 0;
          if (pk[which] < 300) {
            put(this.pumpkins[which], pk[which]++, ix, top + 1, iz);
            lift(ix, iz, top + 1);
          }
        } else if (this.plants.length && Math.abs(ix) > 1) {
          const p = hash(ix, wz, 1);
          const kind = p < 0.2 ? 0 : p < 0.235 && this.plants.length > 1 ? 1 + Math.floor(hash(ix, wz, 2) * (this.plants.length - 1)) : -1;
          if (kind >= 0 && counts[kind] < 1400) {
            this.plants[kind].setMatrixAt(counts[kind]++, m.makeTranslation(ix * BLOCK, base + top * BLOCK + BLOCK / 2, iz * BLOCK));
          }
        }
      }
    }
    const done = (mesh, count) => {
      mesh.count = count;
      sendUsed(mesh.instanceMatrix, count);
    };
    done(this.grass, g);
    done(this.dirt, dn);
    done(this.logs, lg);
    done(this.leaves, lv);
    if (this.snowLayers) done(this.snowLayers, sl);
    if (this.pumpkins) this.pumpkins.forEach((mesh, i) => done(mesh, pk[i]));
    this.plants.forEach((mesh, i) => done(mesh, counts[i]));
    for (const p of this.props) for (const mesh of p.meshes) done(mesh, p.count);
    this.trees = trees;
    this.roof = roof;
  }

  step(dt) {
    const speed = SPEED[this.motion] || 0;
    this.scroll += speed * dt;
    // the player's own steps, on the block underfoot (none flying)
    if (speed && this.motion !== 'fly' && dt > 0) {
      this.stride += speed * dt * 0.6;
      if (this.stride >= 1) {
        this.stride -= 1;
        this.onSound?.(this.snowy ? 'snow' : 'grass', { gain: 1, pan: 0 });
      }
    }
    const cell = Math.floor(this.scroll);
    if (cell !== this.cell) {
      this.cell = cell;
      this.layout(cell);
    }
    // the ground follows the way the player faces, and slides back under the feet
    const yaw = this.viewer.playerWrapper.rotation.y;
    const back = (this.scroll - cell) * BLOCK;
    this.world.rotation.y = yaw;
    this.world.position.set(-Math.sin(yaw) * back, this.motion === 'fly' ? -BLOCK * 7 : 0, -Math.cos(yaw) * back);
    this.shadow.position.z = back;
    // the camera never goes into the ground (a hill behind it, far out)
    this.world.updateMatrixWorld(true);
    const lens = this.world.worldToLocal(this.viewer.camera.position.clone());
    const cx = Math.round(lens.x / BLOCK);
    const cz = Math.round(lens.z / BLOCK);
    let ground = -Infinity;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) ground = Math.max(ground, heightAt(cx + dx, cz + dz + cell));
    const floor = this.feet + ground * BLOCK + BLOCK;
    if (lens.y < floor) {
      lens.y = floor;
      this.viewer.camera.position.copy(this.world.localToWorld(lens));
      this.viewer.camera.lookAt(this.viewer.controls.target);
    }
    this.shadow.visible = this.motion !== 'fly';
    // clouds drift west, slowly (0.6 blocks per second in the game)
    const span = this.clouds.userData.span;
    this.cloudDrift = (this.cloudDrift + dt * BLOCK * 0.6) % span;
    this.clouds.position.x = -this.cloudDrift;
    this.clock += dt;
    if (this.weather) this.stepWeather();
    // the rain on the ground about the player, a drop here and there, as the game plays it
    if (this.weather && !this.weather.snow && dt > 0 && (this.rainNext -= dt) <= 0) {
      this.rainNext = rand(0.15, 0.25);
      this.hear('rain', new THREE.Vector3(rand(-10, 10) * BLOCK, this.feet, rand(-10, 10) * BLOCK));
    }
    if (this.storm) this.stepStorm(dt);
    if (this.watcher) this.stepWatcher(dt);
    if (this.golems.length) this.stepGolems(dt);
    if (this.planted && this.planted.z - this.cell < -R) this.planted = null;
    if (this.fireworks) this.stepFireworks(dt);
  }

  // The weather's strips, as the game lays them: on every column of blocks
  // of the ground, standing on its highest block, still: they only fall,
  // straight down, wherever the camera looks from. They fade out with the
  // ground at its far edge (into the mist), nowhere else. A strip right at
  // the camera ends below it (none goes through the lens).
  stepWeather() {
    const wt = this.weather;
    wt.clock.value = this.clock % 1000;
    this.world.updateMatrixWorld(true);
    const cam = this.world.worldToLocal(this.viewer.camera.position.clone());
    const roof = this.roof || new Map();
    const camX = Math.round(cam.x / BLOCK);
    const camZ = Math.round(cam.z / BLOCK);
    const camY = Math.floor(cam.y / BLOCK);
    // laid out again only when something they stand on or by has moved
    const key = `${this.cell}|${camX}|${camZ}|${camY}`;
    if (wt.key === key && wt.roof === roof) return;
    wt.key = key;
    wt.roof = roof;
    const m = new THREE.Matrix4();
    const one = new THREE.Vector3();
    const q = new THREE.Quaternion(); // they never turn
    const at = new THREE.Vector3();
    const base = this.feet - BLOCK / 2;
    const d = wt.drops.array;
    const sp = wt.spans.array;
    let i = 0;
    for (let iz = -R; iz <= R; iz++) {
      const wz = iz + this.cell;
      for (let ix = -R; ix <= R; ix++) {
        const fade = 1 - THREE.MathUtils.smoothstep(Math.hypot(ix, iz), R - 9, R - 1);
        if (fade <= 0.01) continue;
        const top = roof.get(ix * 1000 + iz) ?? heightAt(ix, wz);
        const y0 = base + top * BLOCK + BLOCK / 2;
        let h = wt.H;
        if (Math.abs(ix - camX) <= 1 && Math.abs(iz - camZ) <= 1 && cam.y > y0) h = Math.min(h, (cam.y - y0) / BLOCK - 1);
        if (h < 1) continue;
        one.set(1, h / wt.H, 1);
        m.compose(at.set(ix * BLOCK, y0, iz * BLOCK), q, one);
        wt.mesh.setMatrixAt(i, m);
        // each column its own start and pace (as the game's), from where it is
        const k = i * 4;
        d[k] = hash(ix, wz, 21);
        d[k + 1] = wt.snow ? 0.22 + hash(ix, wz, 22) * 0.16 : 1.9 + hash(ix, wz, 22) * 1.2;
        // snow drifts sideways, steadily, each column its own way (as the game's)
        d[k + 2] = wt.snow ? (hash(ix, wz, 23) - 0.5) * 0.3 : 0;
        d[k + 3] = fade;
        sp[i] = h / wt.H;
        i++;
      }
    }
    wt.mesh.count = i;
    for (const attr of [wt.mesh.instanceMatrix, wt.drops, wt.spans]) sendUsed(attr, i);
  }

  // Lightning now and then: one to three flashes close together, and the
  // bolt far away for as long as they last
  stepStorm(dt) {
    this.nextStrike -= dt;
    if (this.nextStrike <= 0 && dt > 0) {
      this.nextStrike = rand(5, 13);
      const n = 1 + Math.floor(Math.random() * 3);
      this.strikes = Array.from({ length: n }, (_, i) => this.clock + i * rand(0.12, 0.22));
      // (heard from anywhere: the game plays it at a volume of 10000)
      this.hear('thunder', this.makeBolt(), { space: this.group, volume: 10000 });
    }
    let f = 0;
    for (const at of this.strikes) if (this.clock >= at) f = Math.max(f, Math.exp(-(this.clock - at) * 9));
    if (this.strikes.length && f < 0.01 && this.clock > this.strikes[this.strikes.length - 1]) this.strikes = [];
    if (Math.abs(f - this.flash) > 0.01 || (f === 0 && this.flash !== 0)) {
      this.flash = f < 0.01 ? 0 : f;
      this.paint();
    }
    if (this.bolt) this.bolt.visible = this.flash > 0.08;
  }

  // the game's bolt: a column of thin boxes that zigzags down to the ground
  makeBolt() {
    const m = new THREE.Matrix4();
    const side = Math.random() < 0.5 ? -1 : 1;
    let x = side * rand(10, 22);
    let z = -rand(16, 26);
    const ground = this.feet / BLOCK;
    let i = 0;
    for (let y = ground + 44; y > ground && i < 160; y -= 1) {
      if (i % 3 === 0) {
        x += rand(-0.7, 0.7);
        z += rand(-0.7, 0.7);
      }
      this.bolt.setMatrixAt(i++, m.makeTranslation(x * BLOCK, y * BLOCK, z * BLOCK));
    }
    this.bolt.count = i;
    this.bolt.instanceMatrix.needsUpdate = true;
    return new THREE.Vector3(x * BLOCK, ground * BLOCK, z * BLOCK);
  }

  // A sound from a point of this.world (or of space), as the game lets it be
  // heard: quieter the farther from the camera, none past 16 blocks times its
  // volume, from the side it comes from
  hear(kind, point, { space = this.world, volume = 1, delay = 0 } = {}) {
    if (!this.onSound) return;
    const camera = this.viewer.camera;
    space.updateMatrixWorld(true);
    const v = space.localToWorld(point.clone()).applyMatrix4(camera.matrixWorldInverse);
    const d = v.length() / BLOCK;
    const gain = Math.min(1, volume) * Math.max(0, 1 - d / (16 * Math.max(1, volume)));
    if (gain < 0.02) return;
    const pan = THREE.MathUtils.clamp(v.x / Math.max(1e-3, Math.hypot(v.x, v.z)), -1, 1) * 0.7;
    this.onSound(kind, { gain, pan, delay });
  }

  // Someone behind a tree, now and then: he picks a tree in sight, not too
  // near, not in the middle of the view and not behind another tree or the
  // player, and stands behind it, leaning out, turned to where the camera was.
  // He stays by that tree (walking or turning the view, it is his tree),
  // only his head follows the camera. He is gone after half a minute, or
  // when the camera comes close, or when he is looked at for too long.
  stepWatcher(dt) {
    const w = this.watcher;
    const st = this.seen;
    this.world.updateMatrixWorld(true);
    const cam = this.world.worldToLocal(this.viewer.camera.position.clone());
    if (!st.at) {
      w.visible = false;
      if (dt <= 0) return;
      st.next -= dt;
      if (st.next > 0) return;
      if (!this.appear(cam, st.force)) {
        st.next = st.force ? 0.5 : rand(2, 4); // no tree that will do from here: soon again
        return;
      }
      st.force = false;
      st.inView = false;
      st.waited = 0;
    }
    const at = st.at;
    const x = at.x * BLOCK;
    const z = (at.z - this.cell) * BLOCK;
    const gone = () => {
      st.at = null;
      st.next = rand(120, 240); // every two to four minutes
      w.visible = false;
    };
    const ndc = this.world.localToWorld(new THREE.Vector3(x, this.feet + at.y * BLOCK + BLOCK * 1.5, z)).project(this.viewer.camera);
    const inView = ndc.z < 1 && Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1;
    if (!st.inView) {
      // on the way into the view (his tree still coming): turned to the
      // camera, and nothing else counts yet
      at.yaw = Math.atan2(cam.x - x, cam.z - z);
      st.waited += dt;
      if (st.waited > 15) return gone();
      if (inView) {
        st.inView = true;
        // and the caves' sound, one of the game's (it is heard as if from anywhere about)
        this.hear('cave', new THREE.Vector3(x, this.feet, z), { volume: 10000 });
      }
    } else {
      st.left -= dt;
      const rel = at.z - this.cell;
      const far = rel < -(R - 3) || Math.hypot(x - cam.x, z - cam.z) > BLOCK * 22;
      const close = Math.hypot(x - cam.x, z - cam.z) < BLOCK * 4;
      // looked at right in the middle, for a while
      if (ndc.z < 1 && Math.abs(ndc.x) < 0.12 && Math.abs(ndc.y) < 0.35) st.stare += dt;
      if (st.left <= 0 || far || close || st.stare > 2.5) return gone();
    }
    w.position.set(x, this.feet + at.y * BLOCK - w.userData.feet, z);
    w.rotation.set(0, at.yaw, at.side * -0.05);
    // the head turns to the camera, as far as a neck turns
    const want = THREE.MathUtils.clamp(Math.atan2(cam.x - x, cam.z - z) - at.yaw, -Math.PI, Math.PI);
    const turn = THREE.MathUtils.clamp(Math.atan2(Math.sin(want), Math.cos(want)), -0.9, 0.9);
    at.head += (turn - at.head) * Math.min(1, dt * 1.5);
    w.skin.head.rotation.set(0.08, at.head, at.side * -0.1);
    w.visible = true;
  }

  // Where he shows up: a tree that will do, at random (false if none).
  // Walking, the trees come past the camera and go off into the view: he
  // takes one that is about to come into sight (or one more tree, grown at
  // the edge of the ground behind the camera where the next row is laid
  // out, when none will do), so he is seen for a while as it goes away.
  // Standing, a tree in sight now. Always at a side of the view, neither too
  // near nor too far for the camera as it is (the usual zoom included).
  appear(cam, anyTree) {
    const trees = this.trees || [];
    const camera = this.viewer.camera;
    const speed = this.paused ? 0 : SPEED[this.motion] || 0;
    const moving = speed > 0 && this.motion !== 'fly';
    // where the player is on the screen (he would hide behind them)
    const box = new THREE.Box3().setFromObject(this.viewer.playerObject);
    const shown = new THREE.Box2();
    for (let c = 0; c < 8; c++) {
      const p = new THREE.Vector3(c & 1 ? box.max.x : box.min.x, c & 2 ? box.max.y : box.min.y, c & 4 ? box.max.z : box.min.z).project(camera);
      shown.expandByPoint(new THREE.Vector2(p.x, p.y));
    }
    shown.expandByScalar(0.05);
    const near = anyTree ? 3 : 4;
    const far = anyTree ? 19 : 15;
    // a tree's place on the stage after a while (walking, the ground goes back)
    const local = (x, z, ahead) => new THREE.Vector3(x * BLOCK, 0, (z - this.cell - speed * ahead) * BLOCK);
    // is he seen well there (his eyes over the ground at y), after a while?
    const seen = (x, z, y, ahead, self, aside = true) => {
      const at = local(x, z, ahead);
      const ax = at.x - cam.x;
      const az = at.z - cam.z;
      const d = Math.hypot(ax, az) / BLOCK;
      if (d < near || d > far) return false;
      const ndc = this.world.localToWorld(at.clone().setY(this.feet + y * BLOCK + BLOCK * 1.6)).project(camera);
      if (ndc.z >= 1 || Math.abs(ndc.x) > 0.9 || Math.abs(ndc.y) > 0.9) return false; // out of sight
      if (aside && !anyTree && Math.abs(ndc.x) < 0.3) return false; // right in the middle: too easy
      if (aside && shown.containsPoint(new THREE.Vector2(ndc.x, ndc.y))) return false;
      // nothing in the way: the player (once seen, only the body itself), another tree
      const blocked = (bx, bz, r) => {
        const k = THREE.MathUtils.clamp(((bx - cam.x) * ax + (bz - cam.z) * az) / (ax * ax + az * az), 0, 0.92);
        return Math.hypot(bx - cam.x - k * ax, bz - cam.z - k * az) < r * BLOCK;
      };
      if (blocked(0, 0, aside ? 1.2 : 0.45)) return false;
      return !trees.some((o) => o !== self && blocked(o.x * BLOCK, (o.z - this.cell - speed * ahead) * BLOCK, anyTree ? 0.8 : 1.1));
    };
    // when he will be seen: [from, to] seconds from now (null: not soon, or not long enough)
    const span = (x, z, y, self, within) => {
      if (!moving) return seen(x, z, y, 0, self) ? [0, Infinity] : null;
      // (coming into the view at one side; then it may cross it)
      let from = -1;
      for (let a = 0; a <= within + 3; a += 0.25) {
        if (from < 0) {
          if (a > within) return null;
          if (seen(x, z, y, a, self)) from = a;
          continue;
        }
        if (!seen(x, z, y, a, self, false) || a >= from + 2.5) return a - from >= 1 ? [from, a] : null;
      }
      return null;
    };
    // behind the trunk as the camera will see him, to one side; on the ground
    // where the tree is (a block higher or lower at most), with room to stand
    const spotBy = (t, when) => {
      const at = local(t.x, t.z, when);
      const dx = at.x - cam.x;
      const dz = at.z - cam.z;
      const len = Math.hypot(dx, dz) || 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const sx = t.x + (dx / len) * 0.9 - (dz / len) * side * 0.55;
      const sz = t.z + (dz / len) * 0.9 + (dx / len) * side * 0.55;
      const y = heightAt(Math.round(sx), Math.round(sz));
      if (Math.abs(y - t.top) > 1) return null;
      if (trees.some((o) => o !== t && Math.hypot(o.x - sx, o.z - sz) < 1.4)) return null;
      return { x: sx, z: sz, y, side };
    };
    const spots = [];
    for (const t of trees) {
      const when = span(t.x, t.z, t.top, t, 1.5);
      if (!when) continue;
      const spot = spotBy(t, moving ? when[0] + 0.75 : 0);
      if (spot) spots.push(spot);
    }
    let at = spots.length ? spots[Math.floor(Math.random() * spots.length)] : null;
    if (!at && moving) {
      // one more tree where the ground is laid out next, out of sight
      const z = this.cell + R - 1;
      const tries = [];
      for (let x = -14; x <= 14; x++) {
        if (Math.abs(x) < 3) continue;
        const top = heightAt(x, z);
        if ([-1, 0, 1].some((dx) => [-1, 0, 1].some((dz) => (dx || dz) && (heightAt(x + dx, z + dz) !== top || isTree(x + dx, z + dz, this.treeChance))))) continue;
        const t = { x, z, top };
        const when = span(x, z, top, t, 9);
        if (when) tries.push({ t, when });
      }
      for (const { t, when } of tries.sort(() => Math.random() - 0.5)) {
        const spot = spotBy(t, when[0] + 0.75);
        if (!spot) continue;
        this.planted = { x: t.x, z: t.z };
        this.layout(this.cell);
        at = spot;
        break;
      }
    }
    if (!at) return false;
    const px = at.x * BLOCK;
    const pz = (at.z - this.cell) * BLOCK;
    at.yaw = Math.atan2(cam.x - px, cam.z - pz);
    at.head = 0;
    Object.assign(this.seen, { at, left: rand(25, 40), stare: 0 });
    return true;
  }

  // The game's snow golem, as its model is made: two balls of snow, the
  // stick arms and the head with a carved pumpkin on it (all from the game's
  // textures; none if they are missing)
  buildGolems(n) {
    this.golems = [];
    const skin = mcTex('entity/snow_golem') || mcTex('entity/snowman');
    if (!n || !skin || !mcTex('block/carved_pumpkin') || !mcTex('block/pumpkin_side') || !mcTex('block/pumpkin_top')) return;
    const px = BLOCK / 16;
    const map = pixelTexture(skin.canvas);
    map.minFilter = THREE.NearestFilter;
    const th = skin.canvas.height;
    const mats = this.blockMaterials([map, map, map, map, map, map], { alphaTest: 0.1 });
    const side = this.tex('block/pumpkin_side');
    const pTop = this.tex('block/pumpkin_top');
    const pumpkinMats = this.blockMaterials([side, side, pTop, pTop, this.tex('block/carved_pumpkin'), side]);
    for (let i = 0; i < n; i++) {
      const root = new THREE.Group();
      const model = new THREE.Group();
      model.scale.setScalar(px);
      root.add(model);
      // (in the model's pixels, the feet at 0; the game's parts with their
      // pivots: lower body on the ground, upper body at 11, head at 20)
      const lower = new THREE.Mesh(entityBox(12, 12, 12, 0, 36, 64, th, 0.5), mats);
      lower.position.y = 6;
      model.add(lower);
      const upper = new THREE.Group();
      upper.position.y = 11;
      const upperBox = new THREE.Mesh(entityBox(10, 10, 10, 0, 16, 64, th, 0.5), mats);
      upperBox.position.y = 5;
      upper.add(upperBox);
      model.add(upper);
      const head = new THREE.Group();
      head.position.y = 20;
      const headBox = new THREE.Mesh(entityBox(8, 8, 8, 0, 0, 64, th, 0.5), mats);
      headBox.position.y = 4;
      head.add(headBox);
      // the pumpkin: a block at 0.625 of its size, its face to the front
      const pumpkin = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), pumpkinMats);
      pumpkin.position.y = 5.5;
      head.add(pumpkin);
      model.add(head);
      const arm = (sideSign) => {
        const pivot = new THREE.Group();
        pivot.position.set(5 * sideSign, 18, 0);
        const stick = new THREE.Mesh(entityBox(12, 2, 2, 32, 0, 64, th, 0.5), mats);
        stick.position.set(5, -1, 0);
        const tilt = new THREE.Group();
        tilt.rotation.z = -1; // out and down, as the game holds them
        tilt.add(stick);
        pivot.add(tilt);
        if (sideSign < 0) pivot.rotation.y = Math.PI;
        model.add(pivot);
        return pivot;
      };
      const golem = { root, upper, head, arms: [arm(1), arm(-1)], at: null, to: null, wait: rand(0.5, 3), yaw: rand(-Math.PI, Math.PI), look: 0, y: 0 };
      this.world.add(root);
      this.golems.push(golem);
    }
  }

  // Where a snow golem may stand: on the ground, off the player's way, not in a tree
  golemFree(x, z) {
    const ix = Math.round(x);
    const iz = Math.round(z);
    if (Math.abs(x) < 2.5) return false;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (isTree(ix + dx, iz + dz, this.treeChance)) return false;
    return true;
  }

  // As they do in the game: they stroll here and there at a walk, stop a
  // while, and turn their head to the player (the body a little with it);
  // one left behind (walking) comes back from the other side
  stepGolems(dt) {
    const near = (z) => z - this.cell;
    for (const g of this.golems) {
      if (!g.at || near(g.at.z) < -R + 4 || near(g.at.z) > R - 4) {
        // a new place: at first anywhere about; later where the stage comes from
        let tries = 0;
        do {
          const x = (Math.random() < 0.5 ? -1 : 1) * rand(3, 10);
          const z = this.cell + (g.at ? rand(10, 18) : rand(-12, 8));
          g.at = { x, z };
          tries++;
        } while (!this.golemFree(g.at.x, g.at.z) && tries < 20);
        g.to = null;
        g.y = heightAt(Math.round(g.at.x), Math.round(g.at.z));
      }
      if (dt > 0) {
        if (!g.to) {
          g.wait -= dt;
          if (g.wait <= 0) {
            const a = rand(-Math.PI, Math.PI);
            const d = rand(3, 7);
            const to = { x: g.at.x + Math.sin(a) * d, z: g.at.z + Math.cos(a) * d };
            if (this.golemFree(to.x, to.z) && Math.abs(to.x) < 12) g.to = to;
            else g.wait = 0.5;
          }
        } else {
          const dx = g.to.x - g.at.x;
          const dz = g.to.z - g.at.z;
          const left = Math.hypot(dx, dz);
          // the body turns towards where it goes (at most 10° a tick, as the game's)
          const want = Math.atan2(dx, dz);
          let turn = Math.atan2(Math.sin(want - g.yaw), Math.cos(want - g.yaw));
          turn = THREE.MathUtils.clamp(turn, -dt * 3.5, dt * 3.5);
          g.yaw += turn;
          const step = Math.min(left, dt * 1.6);
          const nx = g.at.x + Math.sin(g.yaw) * step;
          const nz = g.at.z + Math.cos(g.yaw) * step;
          if (left < 0.15 || !this.golemFree(nx, nz)) {
            g.to = null;
            g.wait = rand(1, 5);
          } else {
            g.at.x = nx;
            g.at.z = nz;
            // its steps on the snow, as anyone's
            g.stride = (g.stride || 0) + step * 0.6;
            if (g.stride >= 1) {
              g.stride -= 1;
              this.hear(this.snowy ? 'snow' : 'grass', new THREE.Vector3(nx * BLOCK, this.feet + g.y * BLOCK, (nz - this.cell) * BLOCK));
            }
          }
        }
        // up and down the ground as it goes (a step up is quick)
        const ground = heightAt(Math.round(g.at.x), Math.round(g.at.z));
        g.y += THREE.MathUtils.clamp(ground - g.y, -dt * 6, dt * 6);
      }
      const x = g.at.x * BLOCK;
      const z = near(g.at.z) * BLOCK;
      g.root.position.set(x, this.feet + g.y * BLOCK, z);
      g.root.rotation.y = g.yaw;
      // the head turns to the player (who is where the stage is centred)
      const toPlayer = Math.atan2(-x, -z) - g.yaw;
      const close = Math.hypot(x, z) < BLOCK * 8;
      const want = close ? THREE.MathUtils.clamp(Math.atan2(Math.sin(toPlayer), Math.cos(toPlayer)), -1.3, 1.3) : 0;
      g.look += (want - g.look) * Math.min(1, dt * 4);
      g.head.rotation.y = g.look;
      g.upper.rotation.y = g.look * 0.25;
      const s = Math.sin(g.upper.rotation.y);
      const c = Math.cos(g.upper.rotation.y);
      g.arms[0].position.set(c * 5, 18, -s * 5);
      g.arms[0].rotation.y = g.upper.rotation.y;
      g.arms[1].position.set(-c * 5, 18, s * 5);
      g.arms[1].rotation.y = g.upper.rotation.y + Math.PI;
    }
  }

  // the hidden way to call him (Skins page): he shows up at once
  summon() {
    if (!this.watcher || !this.seen || this.seen.at) return false;
    this.seen.next = 0;
    this.seen.force = true;
    return true;
  }

  // New Year: rockets from far behind, one after another, bursting into the
  // game's shapes (balls, a star, a burst, a heart in place of the creeper face)
  stepFireworks(dt) {
    const fw = this.fireworks;
    fw.next -= dt;
    if (fw.next <= 0 && dt > 0) {
      fw.next = rand(0.5, 1.5);
      const salvo = Math.random() < 0.15 ? 3 : 1;
      for (let i = 0; i < salvo; i++) {
        const T = rand(1, 1.6);
        const k = { x: rand(-22, 22), y: this.feet / BLOCK, z: -rand(28, 44), vy: rand(7, 12.5) / T, vx: rand(-1, 1), t: T, recipe: randomRecipe() };
        fw.rockets.push(k);
        this.hear('launch', new THREE.Vector3(k.x * BLOCK, k.y * BLOCK, k.z * BLOCK), { space: this.group, volume: 3, delay: i * 0.05 });
      }
    }
    const parts = fw.parts;
    for (const k of fw.rockets) {
      k.t -= dt;
      k.x += k.vx * dt;
      k.y += k.vy * dt;
      if (parts.length < FW_MAX && Math.random() < 0.7) parts.push({ x: k.x, y: k.y - 0.3, z: k.z, vx: rand(-0.3, 0.3), vy: -rand(0.5, 1.5), vz: 0, age: 0, life: rand(0.25, 0.45), col: [1, 0.93, 0.75], g: 0 });
      if (k.t <= 0) this.burst(k);
    }
    fw.rockets = fw.rockets.filter((k) => k.t > 0);
    const drag = 0.969 ** (dt * 60);
    const add = [];
    for (const p of parts) {
      p.age += dt;
      p.vx *= drag;
      p.vy = p.vy * drag - p.g * dt;
      p.vz *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.fade && p.age > p.life / 2) {
        const k = 1 - 0.0001 ** dt;
        for (let i = 0; i < 3; i++) p.col[i] += (p.fade[i] - p.col[i]) * k;
      }
      if (p.trail && Math.random() < 0.3 && parts.length + add.length < FW_MAX) add.push({ x: p.x, y: p.y, z: p.z, vx: 0, vy: -0.5, vz: 0, age: 0, life: 0.4, col: [...p.col], g: 0 });
    }
    fw.parts = parts.filter((p) => p.age < p.life).concat(add);
    // each spark in the picture of its age (the game's eight, from big to a glimmer)
    const fill = fw.frames.map(() => 0);
    for (const p of fw.parts) {
      const life = p.age / p.life;
      if (p.twinkle && life > 0.33 && Math.floor(p.age * 20) % 2 === 1) continue;
      const frame = sparkFrame(life);
      const pts = fw.frames[frame];
      const n = fill[frame]++;
      const a = life < 0.5 ? 1 : Math.max(0, 1 - (life - 0.5) / 0.5);
      pts.geometry.attributes.position.setXYZ(n, p.x * BLOCK, p.y * BLOCK, p.z * BLOCK);
      pts.geometry.attributes.color.setXYZ(n, p.col[0] * a, p.col[1] * a, p.col[2] * a);
    }
    fw.frames.forEach((pts, i) => {
      pts.geometry.setDrawRange(0, fill[i]);
      pts.geometry.attributes.position.needsUpdate = true;
      pts.geometry.attributes.color.needsUpdate = true;
    });
  }

  burst(k) {
    const fw = this.fireworks;
    const r = k.recipe;
    // the game's: the far ones past 16 blocks, the large for the big ball
    const at = new THREE.Vector3(k.x * BLOCK, k.y * BLOCK, k.z * BLOCK);
    this.group.updateMatrixWorld(true);
    const far = this.group.localToWorld(at.clone()).distanceTo(this.viewer.camera.position) > BLOCK * 16 ? 'Far' : '';
    this.hear(`${r.shape === 'large' ? 'largeBlast' : 'blast'}${far}`, at, { space: this.group, volume: 20 });
    if (r.twinkle) this.hear(`twinkle${far}`, at, { space: this.group, volume: 20, delay: 0.85 });
    const colors = r.colors.map((c) => hexRgb(DYE[c] || DYE.white));
    const fade = r.fade && r.fade.length ? hexRgb(DYE[r.fade[0]] || DYE.white) : null;
    const spark = (vx, vy, vz, extra = {}) => {
      if (fw.parts.length >= FW_MAX) return;
      fw.parts.push({ x: k.x, y: k.y, z: k.z, vx, vy, vz, age: 0, life: rand(1.5, 2.1), col: [...colors[Math.floor(Math.random() * colors.length)]], fade, twinkle: r.twinkle, trail: r.trail, g: 1.2, ...extra });
    };
    if (r.shape === 'small' || r.shape === 'large') {
      const n = r.shape === 'small' ? 2 : 3;
      const speed = r.shape === 'small' ? 7 : 12;
      for (let i = -n; i <= n; i++)
        for (let j = -n; j <= n; j++)
          for (let l = -n; l <= n; l++) {
            if (Math.max(Math.abs(i), Math.abs(j), Math.abs(l)) !== n) continue;
            const a = i + rand(-0.5, 0.5);
            const b = j + rand(-0.5, 0.5);
            const c = l + rand(-0.5, 0.5);
            const len = Math.hypot(a, b, c) || 1;
            const v = speed * rand(0.94, 1.06);
            spark((a / len) * v, (b / len) * v, (c / len) * v);
          }
    } else if (r.shape === 'star' || r.shape === 'heart') {
      // flat, facing the player
      const pts = r.shape === 'star' ? STAR : HEART;
      const speed = r.shape === 'star' ? 13 : 12;
      for (const [px, py] of pts) spark(px * speed, -py * speed, rand(-0.4, 0.4));
    } else {
      for (let i = 0; i < 90; i++) spark(rand(-3, 3), rand(2, 12), rand(-3, 3), { g: 5 });
    }
  }

  // 'idle' | 'walk' | 'run' | 'fly': how fast the world goes by
  setMotion(motion) {
    this.motion = SPEED[motion] ? motion : 'idle';
  }

  setMode(mode, noneColor) {
    // a festive scene has its own ground, trees and weather: built anew
    if (mode !== this.kind && (FESTIVE_SCENES.includes(mode) || FESTIVE_SCENES.includes(this.kind))) {
      this.mode = mode;
      this.noneColor = noneColor;
      this.rebuild();
      return;
    }
    this.mode = mode;
    this.noneColor = noneColor;
    const v = this.viewer;
    const sky = SKY[mode];
    const scene = SCENES[mode] || {};
    const on = Boolean(sky);
    this.group.visible = on;
    this.world.visible = on;
    if (!on) {
      v.scene.background = new THREE.Color(noneColor || '#101010');
      v.scene.fog = null;
      v.camera.far = this.saved.far;
      v.camera.near = this.saved.near;
      v.controls.maxPolarAngle = this.saved.polar;
      v.controls.maxDistance = this.saved.distance;
      v.globalLight.intensity = this.saved.global;
      v.camera.updateProjectionMatrix();
      return;
    }
    const [near, far] = sky.fog || [8, R - 5];
    v.scene.fog = new THREE.Fog(sky.horizon, BLOCK * near, BLOCK * far);
    // the sky is far away; and the camera stays above the ground
    v.camera.far = 14000;
    v.camera.near = 1;
    v.camera.updateProjectionMatrix();
    v.controls.maxPolarAngle = Math.PI / 2 + 0.06;
    // not so far out that the edge of the world shows
    v.controls.maxDistance = Math.min(this.saved.distance, BLOCK * 14);
    this.paint();
    this.sun.visible = Boolean(scene.sun);
    this.moon.visible = Boolean(scene.moon);
    this.stars.visible = Boolean(scene.stars);
    this.safeStep(0);
  }

  // the light of the scene (brighter while lightning flashes)
  paint() {
    const v = this.viewer;
    const sky = SKY[this.mode];
    if (!sky) return;
    const f = this.flash || 0;
    const boost = 1 + f * 2.6;
    const dim = { day: 1, christmas: 0.85, halloween: 0.5 }[this.mode] || 0.55;
    v.globalLight.intensity = this.saved.global * Math.min(1.2, dim * (1 + f * 1.8));
    v.scene.background = f > 0.3 && this.skyTex[`${this.mode}:flash`] ? this.skyTex[`${this.mode}:flash`] : this.skyTex[this.mode];
    if (v.scene.fog) v.scene.fog.color.set(f > 0.3 && sky.flash ? sky.flash.horizon : sky.horizon);
    const [lr, lg, lb] = sky.light.map((c) => Math.min(1, c * boost));
    for (const m of this.lit) {
      const s = m.userData.shade;
      const k = m.userData.glow ? 1 / Math.max(0.05, Math.max(lr, lg, lb)) : 1;
      if (m.userData.base) m.color.copy(m.userData.base).multiply(new THREE.Color(lr * s, lg * s, lb * s));
      else m.color.setRGB(lr * s * k, lg * s * k, lb * s * k);
    }
    for (const m of this.cloudMats) m.color.setRGB(Math.min(1, sky.cloud[0] * boost) * m.userData.cloud, Math.min(1, sky.cloud[1] * boost) * m.userData.cloud, Math.min(1, sky.cloud[2] * boost) * m.userData.cloud);
  }

  // the game's textures arrived (or changed): build the stage again with them
  rebuild() {
    this.clear();
    this.build();
  }

  clear() {
    for (const root of [this.group, this.world]) {
      this.viewer.scene.remove(root);
      root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        for (const m of [].concat(o.material || [])) {
          if (m.map) m.map.dispose();
          if (m.emissiveMap) m.emissiveMap.dispose();
          m.dispose();
        }
      });
    }
  }

  dispose() {
    this.disposed = true;
    cancelFrame(this.raf);
    if (this.offTextures) this.offTextures();
    this.kind = 'none'; // no need to build the plain stage only to take it down
    this.setMode('none', this.noneColor);
    this.clear();
  }
}
