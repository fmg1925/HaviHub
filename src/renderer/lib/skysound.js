// The skin stage's sounds (lib/skyscene.js), the game's own: rain, thunder,
// the caves, footsteps on grass or snow, fireworks. They are read from the
// game on this computer or fetched once from Mojang (src/main/mcsounds.js),
// never bundled. Off unless turned on; all of them stop at once when turned
// off or when the stage goes (leaving the Skins page).
import { audio, gameSound } from './sfx.js';

// how many of each the game has, and how it plays them (volume, pitch)
const KINDS = {
  rain: { n: 8, gain: 0.22, rate: [1, 1] },
  thunder: { n: 3, gain: 0.7, rate: [0.8, 1] },
  cave: { n: 19, gain: 0.7, rate: [0.8, 1] },
  grass: { n: 6, gain: 0.18, rate: [0.95, 1.05] },
  snow: { n: 4, gain: 0.18, rate: [0.95, 1.05] },
  launch: { n: 0, gain: 0.5, rate: [0.9, 1.1] },
  blast: { n: 0, gain: 0.55, rate: [0.9, 1.1] },
  blastFar: { n: 0, gain: 0.5, rate: [0.9, 1.1] },
  largeBlast: { n: 0, gain: 0.6, rate: [0.9, 1.1] },
  largeBlastFar: { n: 0, gain: 0.55, rate: [0.9, 1.1] },
  twinkle: { n: 0, gain: 0.4, rate: [0.9, 1.1] },
  twinkleFar: { n: 0, gain: 0.35, rate: [0.9, 1.1] },
};
// what each scene may play (to have it ready when it is turned on)
const SCENE = {
  day: ['grass'],
  night: ['grass'],
  christmas: ['snow'],
  halloween: ['grass', 'rain', 'thunder', 'cave'],
  newyear: ['grass', 'launch', 'blast', 'blastFar', 'largeBlast', 'largeBlastFar', 'twinkle', 'twinkleFar'],
};
const names = (kind) => (KINDS[kind].n ? Array.from({ length: KINDS[kind].n }, (_, i) => `${kind}${i + 1}`) : [kind]);

export class SkySound {
  constructor() {
    this.on = false;
    this.mode = 'none';
    this.out = null;
    this.playing = new Set();
  }

  setEnabled(on) {
    if (on === this.on) return;
    this.on = on;
    if (on) {
      const a = audio();
      this.out = a.createGain();
      this.out.gain.value = 0.9;
      this.out.connect(a.destination);
      this.ready();
    } else this.stop();
  }

  setMode(mode) {
    this.mode = mode;
    if (this.on) this.ready();
  }

  // the sounds of this scene, asked for now (the first time they may come from Mojang)
  ready() {
    for (const kind of SCENE[this.mode] || []) for (const n of names(kind)) gameSound(n);
  }

  // kind: one of KINDS (a random one of the game's variants); gain, pan: -1…1, delay in seconds
  async play(kind, { gain = 1, pan = 0, delay = 0 } = {}) {
    const k = KINDS[kind];
    if (!this.on || !k) return;
    const list = names(kind);
    const buf = await gameSound(list[Math.floor(Math.random() * list.length)]);
    const out = this.out;
    if (!buf || !this.on || !out) return;
    const a = audio();
    const src = a.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = k.rate[0] + Math.random() * (k.rate[1] - k.rate[0]);
    const g = a.createGain();
    g.gain.value = k.gain * gain;
    let tail = g;
    if (pan && a.createStereoPanner) {
      const p = a.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      tail = p;
    }
    tail.connect(out);
    src.connect(g);
    this.playing.add(src);
    src.onended = () => this.playing.delete(src);
    src.start(a.currentTime + Math.max(0, delay));
  }

  stop() {
    for (const src of this.playing) {
      try {
        src.stop();
      } catch {
        // already over
      }
    }
    this.playing.clear();
    if (this.out) this.out.disconnect();
    this.out = null;
  }

  dispose() {
    this.on = false;
    this.stop();
  }
}
