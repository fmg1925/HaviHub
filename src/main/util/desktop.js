// What the desktop around Havi Hub can do with its window.

// Whether this desktop can minimize a window. Tiling Wayland compositors
// (Hyprland, Sway, niri, river…) have no minimize: they leave the window on
// the screen, while Chromium takes it as minimized, stops drawing it and stops
// taking its clicks until something restores it. The window looks frozen.
// There, Havi Hub never minimizes.
const NO_MINIMIZE = /(^|[:;])(hyprland|sway|niri|river|dwl)([:;]|$)/;
function canMinimize(environ = process.env, platform = process.platform) {
  if (platform !== 'linux') return true;
  if (environ.HYPRLAND_INSTANCE_SIGNATURE || environ.SWAYSOCK || environ.NIRI_SOCKET) return false;
  const desktop = [environ.XDG_CURRENT_DESKTOP, environ.XDG_SESSION_DESKTOP, environ.DESKTOP_SESSION].filter(Boolean).join(':').toLowerCase();
  return !NO_MINIMIZE.test(desktop);
}

module.exports = { canMinimize };
