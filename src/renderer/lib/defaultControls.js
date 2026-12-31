// Opciones del perfil → Opciones del juego → Controles → "Usar mis controles":
// what has to change in a profile so its controls are the ones of Ajustes →
// Minecraft, whatever it has now: every key of Minecraft (the person's own, or
// the game's where they chose none), and the mouse and jump settings kept
// there. The keys of mods have no default here, so they stay.
import { BINDS } from './mckeys.js';
import { compareVersions } from './format.js';

const BIND_BY_ID = new Map(BINDS.map((b) => [b.id, b]));
const shownSensitivity = (v) => Math.trunc(Number(v) * 200);

// data: instances.gameOptions; defaults: config.inGameDefaults
// → { key: value } of what differs (the format of instances.setGameOptions)
export function defaultControls(data, defaults, mcVersion) {
  const file = new Map(data.options);
  const keys = defaults.keys || {};
  const out = {};
  const want = (k, v) => {
    if (file.get(k) !== v) out[k] = v;
  };
  for (const [k, now] of file) {
    if (!k.startsWith('key_')) continue;
    const bind = BIND_BY_ID.get(k.slice(4));
    // (the ones of the F3 screen can't be chosen in Ajustes)
    if (!bind || bind.cat === 'debug' || !(keys[bind.id] || bind.def)) continue;
    // Forge writes a modifier after the key ("…:SHIFT"): a default has none
    const modifier = now.includes(':') ? ':NONE' : '';
    want(k, `${keys[bind.id] || bind.def}${modifier}`);
  }
  // the person's own that the file doesn't say (a profile never started, too)
  for (const [id, key] of Object.entries(keys)) {
    const bind = BIND_BY_ID.get(id);
    if (!key || !bind || file.has(`key_${id}`)) continue;
    if (bind.since && mcVersion && compareVersions(mcVersion, bind.since) < 0) continue;
    want(`key_${id}`, key);
  }
  const sensitivity = Number(defaults.mouseSensitivity ?? 50) / 100;
  if (shownSensitivity(file.get('mouseSensitivity') ?? 0.5) !== shownSensitivity(sensitivity)) out.mouseSensitivity = String(sensitivity);
  for (const k of ['invertYMouse', 'autoJump']) {
    const v = String(Boolean(defaults[k]));
    if (file.has(k) || v === 'true') want(k, v);
  }
  return out;
}

// the changes waiting to be saved, with those in: a control that is already
// the default loses a change made to it before
export function withDefaultControls(patch, changes) {
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    const bind = k.startsWith('key_') && BIND_BY_ID.get(k.slice(4));
    const covered = (bind && bind.cat !== 'debug') || ['mouseSensitivity', 'invertYMouse', 'autoJump'].includes(k);
    if (!covered) out[k] = v;
  }
  return { ...out, ...changes };
}
