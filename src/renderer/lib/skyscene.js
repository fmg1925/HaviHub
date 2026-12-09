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
const SCENES = {
  day: { sun: true },
  night: { moon: true, stars: true },
  christmas: { snowy: true, weather: 'snow' },
  halloween: { weather: 'rain', storm: true, watcher: true, pumpkins: true, trees: 0.03 },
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
// ground height (in blocks) at a place of the world; flat along the path
function heightAt(x, z) {
  const ax = Math.abs(x);
  if (ax <= PATH) return 0;
  const n = smooth(x * 0.17, z * 0.17) * 0.7 + smooth(x * 0.41 + 9, z * 0.41) * 0.3;
  return Math.max(0, Math.min(3, Math.round(n * 4.4 * Math.min(1, (ax - PATH) / 6) - 0.8)));
}
const isTree = (x, z, p = 0.014) => Math.abs(x) >= 5 && hash(x, z, 7) < p && hash(x - 1, z, 7) >= p && hash(x, z - 1, 7) >= p;
// at Halloween, besides: a tree beside the path every few blocks, on both sides (someone always has one to hide behind)
const mod = (a, n) => ((a % n) + n) % n;
const isWatchTree = (x, z) => (x === 6 && mod(z, 9) === 0) || (x === -6 && mod(z, 9) === 4);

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

export class SkyScene {
  constructor(viewer) {
    this.viewer = viewer;
    this.mode = 'none';
    this.motion = 'idle';
    this.paused = false;
    this.scroll = 0; // blocks walked
    this.cell = null; // the whole block the terrain was last laid out for
    this.cloudDrift = 0;
    this.last = performance.now();
    this.saved = { far: viewer.camera.far, near: viewer.camera.near, polar: viewer.controls.maxPolarAngle, global: viewer.globalLight.intensity };
    // where the feet are (the model at rest)
    viewer.playerObject.updateMatrixWorld(true);
    this.feet = new THREE.Box3().setFromObject(viewer.playerObject.skin).min.y;
    this.build();
    this.offTextures = onMcTextures(() => this.rebuild());
    const tick = (now) => {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (this.mode !== 'none' && !isQuiet() && !viewer.renderPaused) this.step(this.paused ? 0 : dt);
      this.raf = requestFrame(tick);
    };
    this.raf = requestFrame(tick);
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

    // ---- snow or rain, as the game draws its weather: its own picture on
    // walls around the player that slide down (a few rings, near to far)
    this.weather = [];
    const weatherTex = scene.weather && mcTex(`environment/${scene.weather}`);
    if (weatherTex) {
      const H = 26; // blocks
      // (none right in front of the lens: the camera is some 3½ blocks from the player)
      for (const [r, speed] of [[1.8, 1], [7, 0.9], [12, 0.8]]) {
        const around = Math.max(8, Math.round(2 * Math.PI * r));
        const map = pixelTexture(weatherTex.canvas);
        // one picture is a block wide and four tall
        map.repeat.set(around, H / 4);
        const m = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: scene.weather === 'snow' ? 0.95 : 0.7 });
        m.userData.shade = scene.weather === 'snow' ? 1.6 : 1.3;
        this.lit.push(m);
        const wall = new THREE.Mesh(new THREE.CylinderGeometry(r * BLOCK, r * BLOCK, H * BLOCK, around, 1, true), m);
        wall.position.y = this.feet + (H / 2 - 2) * BLOCK;
        wall.userData.speed = speed;
        wall.userData.phase = r * 0.37;
        wall.renderOrder = 3;
        this.group.add(wall);
        this.weather.push(wall);
      }
    }
    this.weatherKind = weatherTex ? scene.weather : null;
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

    // ---- the one watching from behind a tree: the game's default player with
    // blank white eyes (the figure of the old Minecraft legend, as in the
    // Halloween scare)
    this.watcher = null;
    this.watching = null;
    const blank = scene.watcher && mcTex('entity/steve#blank-eyes');
    if (blank) {
      const w = new PlayerObject();
      const map = new THREE.CanvasTexture(blank.canvas);
      map.magFilter = THREE.NearestFilter;
      map.minFilter = THREE.NearestFilter;
      w.skin.map = map;
      w.skin.modelType = 'default';
      // faintly lit by himself, so his white eyes show through the storm
      w.skin.traverse((o) => {
        for (const m of [].concat(o.material || [])) {
          if (!m.emissive) continue;
          m.emissive.set(0xffffff);
          m.emissiveMap = map;
          m.emissiveIntensity = 0.32;
          m.needsUpdate = true;
        }
      });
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
    const counts = this.plants.map(() => 0);
    const put = (mesh, i, x, y, z) => mesh.setMatrixAt(i, m.makeTranslation(x * BLOCK, base + y * BLOCK, z * BLOCK));
    for (let iz = -R; iz <= R; iz++) {
      const wz = iz + cell;
      for (let ix = -R; ix <= R; ix++) {
        const top = heightAt(ix, wz);
        put(this.grass, g++, ix, top, iz);
        // no holes on a slope: earth down to the lowest neighbour
        const low = Math.min(heightAt(ix - 1, wz), heightAt(ix + 1, wz), heightAt(ix, wz - 1), heightAt(ix, wz + 1));
        for (let y = top - 1; y >= low && dn < this.dirt.instanceMatrix.count; y--) put(this.dirt, dn++, ix, y, iz);
        const watch = Boolean(this.watcher) && isWatchTree(ix, wz);
        if (watch || isTree(ix, wz, this.treeChance)) {
          // (the ones someone hides behind are tall oaks: their crown is above his head)
          const tall = watch ? 7 : this.snowy ? 6 + Math.floor(hash(ix, wz, 11) * 2) : 4 + Math.floor(hash(ix, wz, 11) * 2);
          if (watch) trees.push({ x: ix, z: wz, top, side: hash(ix, wz, 17) < 0.5 ? -1 : 1 });
          for (let y = 1; y <= tall && lg < 800; y++) put(this.logs, lg++, ix, top + y, iz);
          const leaf = (dx, dz, ly) => {
            if (lv >= 9000) return;
            put(this.leaves, lv++, ix + dx, top + ly, iz + dz);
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
        } else if (this.pumpkins && this.pumpkins.length && Math.abs(ix) > 2 && hash(ix, wz, 13) < 0.006) {
          const which = this.pumpkins.length > 1 && hash(ix, wz, 14) < 0.55 ? 1 : 0;
          if (pk[which] < 300) put(this.pumpkins[which], pk[which]++, ix, top + 1, iz);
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
      mesh.instanceMatrix.needsUpdate = true;
    };
    done(this.grass, g);
    done(this.dirt, dn);
    done(this.logs, lg);
    done(this.leaves, lv);
    if (this.snowLayers) done(this.snowLayers, sl);
    if (this.pumpkins) this.pumpkins.forEach((mesh, i) => done(mesh, pk[i]));
    this.plants.forEach((mesh, i) => done(mesh, counts[i]));
    this.trees = trees;
  }

  step(dt) {
    const speed = SPEED[this.motion] || 0;
    this.scroll += speed * dt;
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
    this.shadow.visible = this.motion !== 'fly';
    // clouds drift west, slowly (0.6 blocks per second in the game)
    const span = this.clouds.userData.span;
    this.cloudDrift = (this.cloudDrift + dt * BLOCK * 0.6) % span;
    this.clouds.position.x = -this.cloudDrift;
    this.clock += dt;
    // the weather falls (snow slowly and swaying, rain straight and fast)
    for (const wall of this.weather) {
      const map = wall.material.map;
      const snow = this.weatherKind === 'snow';
      map.offset.y += dt * (snow ? 0.32 : 2.4) * wall.userData.speed;
      if (snow) map.offset.x = Math.sin(this.clock * 0.45 + wall.userData.phase) * 0.18;
      map.offset.y %= 1;
    }
    if (this.storm) this.stepStorm(dt);
    if (this.watcher) this.placeWatcher();
    if (this.fireworks) this.stepFireworks(dt);
  }

  // Lightning now and then: one to three flashes close together, and the
  // bolt far away for as long as they last
  stepStorm(dt) {
    this.nextStrike -= dt;
    if (this.nextStrike <= 0 && dt > 0) {
      this.nextStrike = rand(5, 13);
      const n = 1 + Math.floor(Math.random() * 3);
      this.strikes = Array.from({ length: n }, (_, i) => this.clock + i * rand(0.12, 0.22));
      this.makeBolt();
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
  }

  // Someone behind a tree, in the distance beyond the player: half hidden by
  // the trunk, looking at whoever looks at the screen. When that tree is too
  // far behind (walking) or out of sight (turning the view), the next one.
  placeWatcher() {
    const w = this.watcher;
    const trees = this.trees || [];
    this.world.updateMatrixWorld(true);
    const cam = this.world.worldToLocal(this.viewer.camera.position.clone());
    const view = new THREE.Vector2(-cam.x, -cam.z);
    if (view.lengthSq() < 1) {
      w.visible = false;
      return;
    }
    view.normalize();
    const spot = (t) => {
      const x = t.x * BLOCK;
      const z = (t.z - this.cell) * BLOCK;
      const ahead = x * view.x + z * view.y; // past the player, along the view
      const d = Math.hypot(x, z) / BLOCK;
      const to = new THREE.Vector2(x - cam.x, z - cam.z);
      const dist = to.length();
      to.divideScalar(dist || 1);
      const across = Math.abs(to.x * view.y - to.y * view.x); // how far from the middle of the view
      return { x, z, to, ok: ahead > BLOCK * 2 && d >= 3 && d <= 10 && across > 0.1 && across < 0.55, near: d <= 12 }; // to one side of the player (not hidden by them), and not lost in the fog
    };
    let pick = null;
    let kept = null; // the tree it is behind now: kept until another one is in sight
    if (this.watching) {
      const t = trees.find((k) => k.x === this.watching.x && k.z === this.watching.z);
      const sp = t && spot(t);
      if (sp && sp.ok) pick = { t, sp };
      else if (sp && sp.near) kept = { t, sp };
    }
    if (!pick) {
      let best = Infinity;
      for (const t of trees) {
        const sp = spot(t);
        if (!sp.ok) continue;
        const d = Math.hypot(sp.x, sp.z);
        if (d < best) {
          best = d;
          pick = { t, sp };
        }
      }
      if (!pick) pick = kept;
      this.watching = pick ? pick.t : null;
    }
    if (!pick) {
      w.visible = false;
      return;
    }
    const { t, sp } = pick;
    // just behind the trunk (seen from here), leaning out on one side
    const px = sp.x + sp.to.x * BLOCK * 0.9 - sp.to.y * t.side * BLOCK * 0.64;
    const pz = sp.z + sp.to.y * BLOCK * 0.9 + sp.to.x * t.side * BLOCK * 0.64;
    w.position.set(px, this.feet + t.top * BLOCK - w.userData.feet, pz);
    w.rotation.set(0, Math.atan2(cam.x - px, cam.z - pz), t.side * -0.06);
    w.skin.head.rotation.set(0.08, 0, t.side * -0.12);
    w.visible = true;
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
        fw.rockets.push({ x: rand(-22, 22), y: this.feet / BLOCK, z: -rand(28, 44), vy: rand(7, 12.5) / T, vx: rand(-1, 1), t: T, recipe: randomRecipe() });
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
      const frame = 7 - Math.min(7, Math.floor(life * 8));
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
    this.paint();
    this.sun.visible = Boolean(scene.sun);
    this.moon.visible = Boolean(scene.moon);
    this.stars.visible = Boolean(scene.stars);
    this.step(0);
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
          m.dispose();
        }
      });
    }
  }

  dispose() {
    cancelFrame(this.raf);
    if (this.offTextures) this.offTextures();
    this.kind = 'none'; // no need to build the plain stage only to take it down
    this.setMode('none', this.noneColor);
    this.clear();
  }
}
