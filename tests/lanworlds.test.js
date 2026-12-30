// Playing together: the networks by kind (home, Radmin VPN, Hamachi,
// ZeroTier, Tailscale), where an open game is (its log), and the worlds
// opened to LAN heard on each network and said again on the virtual ones.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const netkinds = require('../src/main/netkinds');
const { GameState } = require('../src/main/gamestate');
const { LanWorlds, parse, message } = require('../src/main/lanworlds');

const IFACES = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  'Ethernet 2': [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
  'Radmin VPN': [{ address: '26.12.34.56', family: 'IPv4', internal: false }],
  ham0: [{ address: '25.1.2.3', family: 'IPv4', internal: false }],
  ztabcdef12: [{ address: '172.27.0.5', family: 'IPv4', internal: false }],
  tailscale0: [{ address: '100.101.102.103', family: 'IPv4', internal: false }],
  docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
  vboxnet0: [{ address: '192.168.56.1', family: 'IPv4', internal: false }],
  'Wi-Fi': [{ address: '169.254.3.4', family: 'IPv4', internal: false }],
};

test('netkinds: each network by its name or its addresses, the virtual ones first', () => {
  const nets = netkinds.networks(IFACES);
  assert.deepEqual(
    nets.map((n) => [n.kind, n.address]),
    [
      ['radmin', '26.12.34.56'],
      ['hamachi', '25.1.2.3'],
      ['zerotier', '172.27.0.5'],
      ['tailscale', '100.101.102.103'],
      ['lan', '192.168.1.20'],
    ],
  );
  assert.equal(nets[0].label, 'Radmin VPN');
  // an adapter named otherwise, known by its addresses
  assert.equal(netkinds.kindOf('Ethernet 5', '26.0.0.9'), 'radmin');
  assert.equal(netkinds.kindOf('utun4', '100.64.1.1'), 'tailscale');
  assert.equal(netkinds.kindOf('eth0', '203.0.113.9'), 'lan', 'an address of its own');
  assert.equal(netkinds.kindOf('vEthernet (WSL)', '172.20.0.1'), '');
  assert.equal(netkinds.networkFor('26.99.1.1', nets).kind, 'radmin');
  // a friend's world joined is on one of these; a server of the internet isn't
  assert.equal(netkinds.networkOfFriend('192.168.1.77', nets).kind, 'lan');
  assert.equal(netkinds.networkOfFriend('26.99.1.1', nets).label, 'Radmin VPN');
  for (const h of ['mc.hypixel.net', '203.0.113.9', '26.99.1.1']) assert.equal(netkinds.networkOfFriend(h, h.startsWith('26') ? nets.slice(1) : nets), null, h);
  assert.equal(netkinds.networkFor('192.168.1.77', nets).kind, 'lan');
  assert.equal(netkinds.networkFor('100.80.1.2', nets).label, 'Tailscale');
  // as wide as the network's own mask says
  // a VPN to go out to the internet isn't the home network, and goes after it
  const v4 = (address, netmask) => [{ address, netmask, family: 'IPv4', internal: false }];
  const vpns = netkinds.networks({ tun0: v4('10.8.0.2', '255.255.255.0'), proton0: v4('10.2.0.2', '255.255.255.255'), wg0: v4('10.66.1.2', '255.255.255.255'), 'Conexión 3': v4('172.16.0.2', '255.255.255.255'), eth0: v4('192.168.1.5', '255.255.255.0'), 'Radmin VPN': v4('26.1.2.3', '255.0.0.0') });
  assert.deepEqual(
    vpns.map((n) => n.kind),
    ['radmin', 'lan', 'vpn', 'vpn', 'vpn', 'vpn'],
  );
  assert.equal(vpns[1].address, '192.168.1.5');
  assert.equal(vpns[2].label, 'VPN');
  assert.equal(netkinds.networkOfFriend('203.0.113.9', netkinds.networks({ tun0: v4('203.0.113.2', '255.255.255.0') })), null);
  const wide = netkinds.networks({ ztabcdef12: [{ address: '172.27.0.5', netmask: '255.255.0.0', family: 'IPv4', internal: false }], eth0: [{ address: '192.168.4.20', netmask: '255.255.252.0', family: 'IPv4', internal: false }] });
  assert.equal(netkinds.networkFor('172.27.9.9', wide).label, 'ZeroTier');
  assert.equal(netkinds.networkFor('192.168.7.9', wide).address, '192.168.4.20');
  assert.equal(netkinds.networkFor('192.168.8.9', wide).address, '');
});

test('gamestate: a world opened to LAN, a server joined, and leaving', () => {
  const seen = [];
  const g = new GameState((id, s) => seen.push(s));
  g.lines('a', []);
  g.lines('a', ['[12:00:01] [Server thread/INFO]: Preparing spawn area: 0%']);
  assert.equal(g.get('a').world, true);
  g.lines('a', ['[12:00:30] [Server thread/INFO]: Started serving on 51234']);
  assert.deepEqual(g.get('a').lan, { port: 51234 });
  g.lines('a', ['[12:01:00] [Server thread/INFO]: Stopping server']);
  assert.equal(g.get('a').lan, null);
  g.lines('a', ['[12:02:00] [Render thread/INFO]: Connecting to play.example.net, 25565']);
  assert.deepEqual(g.get('a').server, { host: 'play.example.net', port: 25565 });
  // 1.12's way of saying it
  g.lines('b', ['[Server thread/INFO]: Started on 40001']);
  assert.equal(g.get('b').lan.port, 40001);
  g.lines('a', ['nothing new']);
  assert.equal(seen.length, 5, 'only when something changed');
  g.end('a');
  assert.equal(g.get('a'), null);
});

test('gamestate: a server stays while playing on it, and only there', () => {
  const g = new GameState();
  const server = () => g.get('a') && g.get('a').server;
  g.lines('a', ['[12:00:00] [Render thread/INFO]: Connecting to mc.hypixel.net, 25565']);
  // the game says this on joining any server, not only in its own worlds
  g.lines('a', ['[12:00:02] [Render thread/INFO]: Loaded 1271 advancements']);
  assert.deepEqual(server(), { host: 'mc.hypixel.net', port: 25565 });
  // the chat is anyone's
  g.lines('a', ['[12:00:09] [Render thread/INFO]: [System] [CHAT] Connecting to evil.example, 25565', '[12:00:09] [Render thread/INFO]: [CHAT] <Ana> Stopping!', '[12:00:10] [Render thread/INFO]: <Ana> Started serving on 40000']);
  assert.deepEqual(g.get('a'), { world: false, lan: null, server: { host: 'mc.hypixel.net', port: 25565 } });
  // a world of one player: no server any more
  g.lines('a', ['[12:05:00] [Server thread/INFO]: Starting integrated minecraft server version 1.21.4']);
  assert.equal(server(), null);
  assert.equal(g.get('a').world, true);
  // Fabric's log, and 1.8's dot after a DNS record's name
  g.lines('a', ['[12:06:00] [Render thread/INFO] (Minecraft) Connecting to play.example.net., 25570']);
  assert.deepEqual(server(), { host: 'play.example.net', port: 25570 });
  g.lines('a', ['[12:07:00] [Render thread/WARN]: Client disconnected with reason: Disconnected']);
  assert.equal(server(), null);
  // the reason a server gives can have more than one line
  g.lines('a', ['[12:07:30] [Render thread/WARN]: Client disconnected with reason: Kicked', 'Connecting to evil.example, 25565']);
  assert.equal(server(), null);
  g.lines('a', ['[12:08:00] [Render thread/INFO]: Connecting to a.example, 25565', "[12:08:20] [Server Connector #1/ERROR]: Couldn't connect to server"]);
  assert.equal(server(), null);
});

// the reason a server gives to close the connection goes in the log as it comes:
// after a line break it can write what looks like another line of the game's
test('gamestate: a server can not write lines of the log when it closes the connection', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 30, 12, 0, 9, 300) });
  const kick = (...forged) => ['[12:00:09] [Render thread/WARN]: Client disconnected with reason: bye', ...forged];
  for (const at of ['12:00:09', '12:00:10', '12:00:30', '11:00:00', '23:59:59', '00:00:00'])
    for (const said of ['Connecting to evil.example, 25566', 'Published LAN server on port 3389', 'Starting integrated minecraft server version x']) {
      const g = new GameState();
      g.lines('a', ['[12:00:01] [Render thread/INFO]: Connecting to good.example, 25565']);
      const forged = `[${at}] [Render thread/INFO]: ${said}`;
      g.lines('a', kick(forged));
      assert.deepEqual(g.get('a'), { lan: null, server: null, world: false }, forged);
      // (read in two times, with a second line that says it is another disconnection)
      g.lines('a', kick());
      g.lines('a', [`[${at}] [Render thread/WARN]: Client disconnected with reason: x`, forged]);
      assert.deepEqual(g.get('a'), { lan: null, server: null, world: false }, forged);
    }
  // nor in the middle of a line, or in one with no time and thread
  const g = new GameState();
  g.lines('a', ['[12:00:09] [Render thread/INFO]: x]: Connecting to evil.example, 1', '[x] Connecting to evil.example, 1', ' [12:00:09] [Render thread/INFO]: Connecting to evil.example, 1', '[12:00:09] [Render thread/INFO] Connecting to evil.example, 1']);
  assert.equal(g.get('a').server, null);
  // the player goes on: another server, a moment later
  g.lines('a', kick());
  t.mock.timers.setTime(new Date(2026, 11, 30, 12, 0, 14).getTime());
  g.lines('a', ['[12:00:13] [Render thread/INFO]: Connecting to next.example, 25565']);
  assert.deepEqual(g.get('a').server, { host: 'next.example', port: 25565 });
  // the log of a game read whole (Havi Hub opened again): every line has its time
  t.mock.timers.setTime(new Date(2026, 11, 31, 1, 0, 0).getTime());
  g.lines('b', ['[23:59:58] [Render thread/WARN]: Client disconnected with reason: Disconnected', '[00:00:20] [Render thread/INFO]: Connecting to next.example, 25565']);
  assert.deepEqual(g.get('b').server, { host: 'next.example', port: 25565 });
  // leaving a world of one player still closes it
  g.lines('c', ['[00:10:00] [Server thread/INFO]: Starting integrated minecraft server version x', '[00:10:05] [Server thread/INFO]: Started serving on 51234']);
  g.lines('c', ['[00:20:00] [Server thread/INFO]: Steve lost connection: Disconnected', '[00:20:00] [Server thread/INFO]: Stopping singleplayer server as player logged out']);
  assert.deepEqual(g.get('c'), { lan: null, server: null, world: false });
});

test('gamestate: every version\'s way of opening a world to LAN and closing it', () => {
  // the lines each version writes, taken from its own code
  for (const [mc, open] of [
    ['1.8.9', '[12:00:00] [Server thread/INFO]: Started on 51234'],
    ['1.12.2', '[12:00:00] [Client thread/INFO]: Started on 51234'],
    ['1.13.2 to 26.1.2', '[12:00:00] [Render thread/INFO]: Started serving on 51234'],
    ['26.2 and later', '[12:00:00] [Render thread/INFO]: Published LAN server on port 51234'],
    ['26.2 with Fabric', '[12:00:00] [Render thread/INFO] (Minecraft) Published LAN server on port 51234'],
    ['26.2 with NeoForge', '[23Dec2026 12:00:00.123] [Render thread/INFO] [net.minecraft.client.server.IntegratedServer/]: Published LAN server on port 51234'],
  ]) {
    const g = new GameState();
    g.lines('a', ['[12:00:00] [Server thread/INFO]: Starting integrated minecraft server version x', open]);
    assert.deepEqual(g.get('a').lan, { port: 51234 }, mc);
  }
  // since 26.2 a world can be closed to LAN and go on: nobody can join it now
  const g = new GameState();
  g.lines('a', ['[12:00:00] [Server thread/INFO]: Starting integrated minecraft server version 26.4.1', '[12:00:05] [Render thread/INFO]: Published LAN server on port 51234']);
  g.lines('a', ['[12:09:00] [Render thread/INFO]: Unpublishing integrated server (was on port 51234)']);
  assert.deepEqual(g.get('a'), { lan: null, server: null, world: true });
  // a friend's world, joined from the game's own list
  g.lines('a', ['[12:10:00] [Server thread/INFO]: Stopping server', '[12:10:05] [Render thread/INFO]: Connecting to 192.168.1.77, 40000']);
  assert.deepEqual(g.get('a').server, { host: '192.168.1.77', port: 40000 });
});

// a pretend network: what each socket sends, and messages that arrive
function fakeDgram() {
  const sockets = [];
  return {
    sockets,
    createSocket() {
      const s = new EventEmitter();
      Object.assign(s, {
        sent: [],
        groups: [],
        bind: (...a) => {
          s.bound = a.filter((x) => typeof x !== 'function');
          const cb = a.find((x) => typeof x === 'function');
          if (cb) cb();
        },
        addMembership: (g, i) => s.groups.push([g, i]),
        setMulticastInterface: (i) => (s.iface = i),
        setMulticastTTL: () => {},
        send: (buf, port, host) => s.sent.push([buf.toString(), port, host]),
        close: () => (s.closed = true),
      });
      sockets.push(s);
      return s;
    },
  };
}

test('lanworlds: worlds heard on every network, and this computer\'s said again on the virtual ones', () => {
  assert.deepEqual(parse(Buffer.from('[MOTD]§aJuan - §lMi mundo[/MOTD][AD]51234[/AD]')), { motd: 'Juan - Mi mundo', port: 51234 });
  assert.equal(parse(Buffer.from('[MOTD]x[/MOTD]')), null);
  assert.equal(parse(Buffer.from('[MOTD]x[/MOTD][AD]99999[/AD]')), null);

  const dg = fakeDgram();
  const lists = [];
  let repeat = true;
  const lan = new LanWorlds({ onChange: (l) => lists.push(l), repeat: () => repeat, networks: () => netkinds.networks(IFACES), dgramImpl: dg });
  lan.start();
  const [listen] = dg.sockets;
  assert.deepEqual(listen.bound, [4445]);
  assert.deepEqual(
    listen.groups.map((g) => g[1]),
    ['26.12.34.56', '25.1.2.3', '172.27.0.5', '100.101.102.103', '192.168.1.20'],
    'every network is heard',
  );
  // a friend's world on Radmin
  listen.emit('message', message('Ana - Survival', 40000), { address: '26.7.7.7', port: 50000 });
  assert.deepEqual(lan.list(), [{ motd: 'Ana - Survival', address: '26.7.7.7', port: 40000, network: { kind: 'radmin', label: 'Radmin VPN' }, own: false }]);
  assert.equal(dg.sockets.length, 1, 'nothing said again');
  // this computer's game opens its world: said again on Radmin, Hamachi and ZeroTier (not Tailscale, not home)
  listen.emit('message', message('Yo - Creativo', 51234), { address: '192.168.1.20', port: 50001 });
  const senders = dg.sockets.slice(1);
  assert.deepEqual(senders.map((s) => s.iface), ['26.12.34.56', '25.1.2.3', '172.27.0.5']);
  assert.ok(senders.every((s) => s.sent.length === 1 && s.sent[0][0] === '[MOTD]Yo - Creativo[/MOTD][AD]51234[/AD]' && s.sent[0][1] === 4445 && s.sent[0][2] === '224.0.2.60'));
  // what it said comes back on Radmin: not a new world
  listen.emit('message', message('Yo - Creativo', 51234), { address: '26.12.34.56', port: 50002 });
  assert.equal(lan.list().length, 2);
  assert.equal(lan.list()[1].own, true, 'the others\' worlds first');
  // turned off in Ajustes: heard, not said again
  repeat = false;
  listen.emit('message', message('Yo - Creativo', 51234), { address: '192.168.1.20', port: 50001 });
  assert.ok(senders.every((s) => s.sent.length === 1));
  // where friends reach it
  assert.deepEqual(
    lan.reachAt(51234).map((r) => [r.label, r.address]),
    [
      ['Radmin VPN', '26.12.34.56:51234'],
      ['Hamachi', '25.1.2.3:51234'],
      ['ZeroTier', '172.27.0.5:51234'],
      ['Tailscale', '100.101.102.103:51234'],
      ['', '192.168.1.20:51234'],
    ],
  );
  // a world that stops saying it is open leaves the list
  for (const w of lan.found.values()) w.seen -= 10000;
  lan.tidy();
  assert.deepEqual(lan.list(), []);
  lan.stop();
  assert.ok(dg.sockets.every((s) => s.closed));
});

test('lanworlds: a world the game announces on a virtual network itself stays listed, and is said once on each of the others', () => {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  const dg = fakeDgram();
  const lan = new LanWorlds({ networks: () => netkinds.networks(IFACES), dgramImpl: dg });
  try {
    lan.start();
    const [listen] = dg.sockets;
    for (let i = 1; i <= 12; i++) {
      now += 1500;
      const say = (address, port) => listen.emit('message', message('Yo - Mundo', 51234), { address, port });
      say('26.12.34.56', 50000);
      // what this computer said again comes back from its other sockets, and
      // what another copy of Havi Hub on it says
      say('25.1.2.3', 50001);
      say('172.27.0.5', 50002);
      say('192.168.1.20', 50003);
      lan.tidy();
      assert.deepEqual(lan.list().map((w) => w.address), ['26.12.34.56']);
      assert.deepEqual(dg.sockets.slice(1).map((s) => [s.iface, s.sent.length]), [['25.1.2.3', i], ['172.27.0.5', i]]);
    }
    // the game closed its world and opened another on the same port, on another network
    now += 7000;
    lan.tidy();
    assert.deepEqual(lan.list(), []);
    listen.emit('message', message('Yo - Otro', 51234), { address: '192.168.1.20', port: 50004 });
    assert.deepEqual(lan.list().map((w) => w.address), ['192.168.1.20']);
  } finally {
    Date.now = real;
    lan.stop();
  }
});

test('lanworlds: a renamed world is told, one computer cannot fill the list, and it listens again after an error', () => {
  const dg = fakeDgram();
  const told = [];
  const lan = new LanWorlds({ networks: () => netkinds.networks(IFACES), dgramImpl: dg, onChange: (l) => told.push(l.map((w) => w.motd)) });
  lan.start();
  const [listen] = dg.sockets;
  for (const m of ['Ana - Survival', 'Ana - Survival', 'Ana - Creativo']) listen.emit('message', message(m, 25565), { address: '192.168.1.77', port: 1 });
  assert.deepEqual(told, [['Ana - Survival'], ['Ana - Creativo']]);
  for (let p = 1000; p < 1100; p++) listen.emit('message', message(`x${p}`, p), { address: '192.168.1.66', port: 2 });
  listen.emit('message', message('Beto - Mundo', 40000), { address: '192.168.1.88', port: 3 });
  assert.equal(lan.list().length, 6);
  assert.ok(lan.list().some((w) => w.motd === 'Beto - Mundo'));
  listen.emit('error', new Error('ENETDOWN'));
  assert.equal(lan.sock, null);
  lan.refresh();
  assert.ok(lan.sock);
  lan.stop();
});

test('joinsecret: where a game is, in the 128 characters Discord carries', () => {
  const js = require('../src/main/joinsecret');
  const lan = js.encode({ mc: '1.21.1', loader: 'fabric', port: 51234, addresses: ['26.12.34.56', '25.1.2.3', 'not-an-ip', '192.168.1.20'] });
  assert.equal(lan, 'hh1|1.21.1|fabric|51234|26.12.34.56,25.1.2.3,192.168.1.20');
  assert.deepEqual(js.decode(lan), { mc: '1.21.1', loader: 'fabric', port: 51234, addresses: ['26.12.34.56', '25.1.2.3', '192.168.1.20'] });
  const server = js.encode({ mc: '1.20.1', loader: 'vanilla', server: { host: 'play.example.net', port: 25565 } });
  assert.deepEqual(js.decode(server), { mc: '1.20.1', loader: 'vanilla', server: { host: 'play.example.net', port: 25565 } });
  // many networks: as many as fit
  const many = js.encode({ mc: '1.21.1', loader: 'neoforge', port: 1, addresses: Array.from({ length: 20 }, (_, i) => `10.0.0.${i + 100}`) });
  assert.ok(many.length <= 128 && js.decode(many).addresses.length > 3);
  // what isn't one of these
  for (const bad of ['', 'hh2|1|fabric|1|1.1.1.1', 'hh1|1.21|fabric|0|1.1.1.1', 'hh1|1.21|fabric|80|', 'hh1|1.21|fabric|s|bad host:80', 'hh1|1.21|Fab ric|80|1.1.1.1', 'hh1|1.21|fabric|s|a.b:99999']) assert.equal(js.decode(bad), null, bad);
  assert.equal(js.encode({ mc: '1', loader: 'fabric', server: { host: 'bad host', port: 80 } }), '');
  // a server on this computer is reached by its addresses, not by its name
  for (const here of ['localhost', 'LOCALHOST', '127.0.0.1', '127.0.1.1', '0.0.0.0', '::1', '[::1]']) assert.equal(js.isHere(here), true, here);
  for (const there of ['', null, 'mc.hypixel.net', '192.168.1.20', 'localhost.example.net', '1270.0.0.1']) assert.equal(js.isHere(there), false, String(there));
});

test('discord: a friend\'s "Unirse" and a friend asking to join reach the page', () => {
  const { DiscordIpc, encode, OP } = require('../src/main/discord');
  const ipc = new DiscordIpc('1');
  const got = [];
  ipc.onEvent = (evt, data) => got.push([evt, data]);
  ipc.onData(encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'ACTIVITY_JOIN', data: { secret: 'hh1|1.21|fabric|80|1.1.1.1' } }));
  ipc.onData(encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'ACTIVITY_JOIN_REQUEST', data: { user: { id: '42', username: 'ana' } } }));
  assert.deepEqual(got.map((g) => g[0]), ['ACTIVITY_JOIN', 'ACTIVITY_JOIN_REQUEST']);
  assert.equal(got[0][1].secret, 'hh1|1.21|fabric|80|1.1.1.1');
});
