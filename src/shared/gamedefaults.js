// The game settings new profiles start with (Ajustes → Minecraft).
// Minecraft's own, for who installs Havi Hub now: nothing is written into a
// profile until one of them is changed.
const MINECRAFT = {
  enabled: true,
  fullscreen: false,
  // fullscreen again at every start, whatever was chosen in the game
  forceFullscreen: false,
  bobView: true,
  guiScale: 0,
  gamma: 0.5,
  renderDistance: 12,
  fov: 70,
  autoJump: false,
  invertYMouse: false,
  mouseSensitivity: 50,
  sound: { master: 100, music: 100, record: 100, weather: 100, block: 100, hostile: 100, neutral: 100, player: 100, ambient: 100, voice: 100 },
  // options.txt key bindings the user changed (none: Minecraft's own)
  keys: {},
  lang: '',
};

// Havi's, which every installation had before: a button in the same page, and
// still the ones of who already used Havi Hub (appconfig.js inGameBase)
const HAVI = { ...MINECRAFT, fullscreen: true, guiScale: 2, gamma: 1, renderDistance: 16, fov: 90, sound: { ...MINECRAFT.sound, music: 0 } };

const baseOf = (name) => (name === 'havi' ? HAVI : MINECRAFT);

module.exports = { MINECRAFT, HAVI, baseOf };
