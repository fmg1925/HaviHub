// Tiling Wayland compositors have no minimize: there Chromium stops drawing a
// "minimized" window that stays on the screen, so Havi Hub never minimizes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { canMinimize } = require('../src/main/util/desktop');

test('no minimizing on desktops without minimize', () => {
  assert.equal(canMinimize({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'linux'), false);
  assert.equal(canMinimize({ HYPRLAND_INSTANCE_SIGNATURE: 'abc' }, 'linux'), false);
  assert.equal(canMinimize({ XDG_CURRENT_DESKTOP: 'sway' }, 'linux'), false);
  assert.equal(canMinimize({ SWAYSOCK: '/run/user/1000/sway.sock' }, 'linux'), false);
  assert.equal(canMinimize({ XDG_CURRENT_DESKTOP: 'niri' }, 'linux'), false);
  assert.equal(canMinimize({ DESKTOP_SESSION: 'river' }, 'linux'), false);
});

test('desktops that minimize, and other systems, minimize as always', () => {
  assert.equal(canMinimize({ XDG_CURRENT_DESKTOP: 'KDE' }, 'linux'), true);
  assert.equal(canMinimize({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, 'linux'), true);
  assert.equal(canMinimize({}, 'linux'), true);
  assert.equal(canMinimize({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'win32'), true);
  assert.equal(canMinimize({}, 'darwin'), true);
});
