// An offline account shows the skin of the player with its name
// (src/main/prism/accounts.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('../src/main/util/http');
const { encodePng } = require('../scripts/png.cjs');
const { Accounts, fetchPlayerSkin } = require('../src/main/prism/accounts');

const skinPng = (shade) => encodePng(64, 64, Buffer.alloc(64 * 64 * 4, shade));
const json = (v, status = 200) => new Response(JSON.stringify(v), { status });

// Mojang, with these players: { name: { png, model, url } | 'default' }
function setup(t, players) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-offskin-'));
  const file = path.join(dir, 'accounts.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      formatVersion: 3,
      accounts: [
        { type: 'MSA', active: true, ygg: { token: 'T' }, profile: { id: 'a', name: 'Havikun', skin: { id: 's', url: 'https://textures.minecraft.net/texture/mine', variant: 'SLIM', data: 'QUJD' } } },
        { type: 'Offline', ygg: { token: '0' }, profile: { id: 'h', name: 'Herobrine', capes: [], skin: { id: '', url: '', variant: '' } } },
      ],
    }),
  );
  const world = { asked: [], down: false, players };
  http.setFetch(async (url) => {
    const u = new URL(url);
    world.asked.push(url);
    if (world.down) throw new TypeError('fetch failed');
    const last = decodeURIComponent(u.pathname.split('/').pop());
    if (u.host === 'api.mojang.com') return players[last] ? json({ id: last, name: last }) : json({}, 404);
    const p = players[last];
    if (u.host === 'sessionserver.mojang.com') {
      const textures = p === 'default' ? {} : { SKIN: { url: `http://textures.minecraft.net/texture/${last}`, metadata: { model: p.model } } };
      return json({ id: last, name: last, properties: [{ name: 'textures', value: Buffer.from(JSON.stringify({ textures })).toString('base64') }] });
    }
    if (u.host === 'textures.minecraft.net') return new Response(p.png);
    throw new Error(`not expected: ${url}`);
  });
  t.after(() => {
    http.setFetch(null);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const accounts = new Accounts({ accountsFile: () => file });
  return { accounts, world, file, get: async (name) => (await accounts.list()).find((a) => a.name === name) };
}
const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;

test('an offline account just added gets the skin of the player with its name', async (t) => {
  const png = skinPng(90);
  const { accounts, get } = setup(t, { Notch: { png, model: 'slim' } });
  const { id } = await accounts.addOffline('Notch');
  assert.equal(await accounts.loadOfflineSkin(id), true);
  const a = await get('Notch');
  assert.equal(a.skin.data, dataUrl(png));
  assert.equal(a.skin.variant, 'SLIM');
  assert.equal(a.type, 'Offline');
});

test('the offline accounts that were already there get theirs, and nothing else changes', async (t) => {
  const png = skinPng(20);
  const { accounts, world, file, get } = setup(t, { Herobrine: { png } });
  const before = JSON.parse(fs.readFileSync(file, 'utf8')).accounts[0];
  assert.equal(await accounts.loadOfflineSkins(), true);
  assert.equal((await get('Herobrine')).skin.data, dataUrl(png));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).accounts[0], before);
  // asked once each time the app is opened, not every time
  const asked = world.asked.length;
  assert.equal(await accounts.loadOfflineSkins(), false);
  assert.equal(world.asked.length, asked);
});

test('a name no player has, or one with the default skin, stays as it was and is not asked again', async (t) => {
  const { accounts, world, get } = setup(t, { Herobrine: 'default' });
  await accounts.addOffline('Nadie_123');
  assert.equal(await accounts.loadOfflineSkins(), false);
  assert.equal((await get('Herobrine')).skin.data, null);
  assert.equal((await get('Nadie_123')).skin.data, null);
  const asked = world.asked.length;
  await accounts.loadOfflineSkins();
  assert.equal(world.asked.length, asked);
});

test('copying the skin of a player that does not exist says so', async (t) => {
  setup(t, {});
  await assert.rejects(fetchPlayerSkin('nadie_existe'), (e) => Boolean(e.i18n) && e.message === 'Jugador no encontrado' && e.status === 404);
});

test('with no internet the account keeps the skin it had, and it is tried again', async (t) => {
  const png = skinPng(20);
  const { accounts, world, get } = setup(t, { Herobrine: { png } });
  world.down = true;
  assert.equal(await accounts.loadOfflineSkins(), false);
  world.down = false;
  assert.equal(await accounts.loadOfflineSkins(), true);
  world.down = true;
  assert.equal(await accounts.loadOfflineSkin('h'), false);
  assert.equal((await get('Herobrine')).skin.data, dataUrl(png));
});

test('what is not a skin is never kept', async (t) => {
  const { accounts, get } = setup(t, { Herobrine: { png: Buffer.from('MZ not a picture') } });
  assert.equal(await accounts.loadOfflineSkins(), false);
  assert.equal((await get('Herobrine')).skin.data, null);
});

test('an account taken out meanwhile does not come back', async (t) => {
  const { accounts, get } = setup(t, { Herobrine: { png: skinPng(20) } });
  const job = accounts.loadOfflineSkin('h');
  await accounts.remove('h');
  assert.equal(await job, false);
  assert.equal(await get('Herobrine'), undefined);
});

test('changes made at the same time are all kept', async (t) => {
  const png = skinPng(20);
  const { accounts, get } = setup(t, { Herobrine: { png } });
  await Promise.all([accounts.loadOfflineSkin('h'), accounts.addOffline('Uno'), accounts.setActive('h'), accounts.addOffline('Dos')]);
  assert.deepEqual((await accounts.list()).map((a) => a.name), ['Havikun', 'Herobrine', 'Uno', 'Dos']);
  const h = await get('Herobrine');
  assert.equal(h.active, true);
  assert.equal(h.skin.data, dataUrl(png));
});
