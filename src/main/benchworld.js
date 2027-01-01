// The standard benchmark world: the same test for every profile, so two
// results can be compared. A new world with a fixed seed, made for one run
// and deleted after it, with a data pack that fixes everything a player would
// change (the time, the weather, the game mode, where the camera goes and
// what it looks at) and gives the server the same work every time (a pen of
// mobs that stays loaded). The game opens straight into it (quick play,
// Minecraft 1.20 and newer); the player only watches.
//
// The world is written as Minecraft 1.12.2 would have: every newer version
// upgrades such a world when it opens it, so one level.dat serves them all.
// Mods that change the terrain still change it: the profile is what is being
// measured.
const fsp = require('node:fs/promises');
const path = require('node:path');
const nbt = require('./util/nbt');
const gamefs = require('./util/gamefs');

// what the test does; a result says which version of it it ran, and results
// of different versions aren't the same test (2: a new seed; 1 flew over the
// sea)
const SCENARIO_VERSION = 2;
// The seed: the route goes over land in every version from 1.14 to 1.21.4
// (worked out with cubiomes, which calculates the biomes of a seed without
// the game; it knows nothing newer). Over its first 4000 blocks, in a band
// 160 blocks to each side, no stretch of 400 blocks is more than a fifth
// water (sea and rivers together); it starts in dark forest, forest and
// plains in both generators (1.14-1.17 and 1.18 on), and the ground stays
// between about 50 and 105 high, under the camera.
const SEED = 3725352390644025221n;
const PREFIX = 'havihub-bench-';
const WORLD_NAME = 'HaviHub benchmark';
// the oldest Minecraft the data pack works on (forceload, pack format 4)
const MIN_VERSION = '1.14';
// quick play (opening a world from the command line)
const QUICK_PLAY = '1.20';
// the camera's route: from the spawn, to the east, at this many blocks a tick
// (11 a second: new terrain all the time), looking ahead and down: some 15
// to 70 blocks over the ground, so the ground fills the screen even at a
// render distance of 8 (higher, or looking flatter, it is mostly sky: too
// easy)
const ROUTE = { x: 0, y: 120, z: 0, step: 0.55, yaw: -90, pitch: 30 };
// the pen: a glass box in the sky over the start, kept loaded, with this
// many mobs. It is out of sight (over and behind the camera, which is gone
// by the time it is built): it is there for the server's work, not to be
// looked at
const PEN = { x1: -12, y1: 199, z1: -12, x2: 12, y2: 206, z2: 12 };
const MOBS = { cow: 100, villager: 50 };

// "1.20.4" → [1, 20, 4]; snapshots and odd names → null
function parseVersion(v) {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}

function atLeast(v, min) {
  const a = parseVersion(v);
  const b = parseVersion(min);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

// The data pack format each version reads ([from version, format]); newer
// than the table: the last one, which newer versions accept (min/max format)
const FORMATS = [
  ['1.13', 4],
  ['1.15', 5],
  ['1.16.2', 6],
  ['1.17', 7],
  ['1.18', 8],
  ['1.18.2', 9],
  ['1.19', 10],
  ['1.19.4', 12],
  ['1.20', 15],
  ['1.20.2', 18],
  ['1.20.3', 26],
  ['1.20.5', 41],
  ['1.21', 48],
  ['1.21.2', 57],
  ['1.21.4', 61],
  ['1.21.5', 71],
  ['1.21.6', 80],
  ['1.21.7', 81],
  ['1.21.9', 88],
];

// The standard test runs on this version: 1.14 or newer, or a name we can't
// read (a snapshot: newer than the table, most likely)
function supported(mcVersion) {
  return !parseVersion(mcVersion) || atLeast(mcVersion, MIN_VERSION);
}

// Minecraft opens the world by itself (quick play)
function quickPlay(mcVersion) {
  return !parseVersion(mcVersion) || atLeast(mcVersion, QUICK_PLAY);
}

function packFormat(mcVersion) {
  if (!parseVersion(mcVersion)) return FORMATS[FORMATS.length - 1][1];
  let f = null;
  for (const [from, n] of FORMATS) if (atLeast(mcVersion, from)) f = n;
  return f;
}

// pack.mcmeta: from 1.21.9 a range (min_format/max_format), before it one
// number; the range is open upwards so that a newer version still loads it
function packMeta(mcVersion) {
  const f = packFormat(mcVersion) || 4;
  const description = 'Havi Hub: prueba estándar de rendimiento';
  return JSON.stringify({ pack: f >= 82 ? { description, min_format: f, max_format: 1000 } : { pack_format: f, description } }, null, 2) + '\n';
}

// The world's level.dat, as 1.12.2 writes it (DataVersion 1343), for 1.14
// to 1.21.x: they bring it up to date with no question
function levelDat({ name = WORLD_NAME, seed = SEED, now = Date.now() } = {}) {
  const { tag, T } = nbt;
  const rules = {
    doDaylightCycle: 'false',
    doWeatherCycle: 'false',
    doMobSpawning: 'false',
    doInsomnia: 'false',
    doPatrolSpawning: 'false',
    doTraderSpawning: 'false',
    sendCommandFeedback: 'false',
    commandBlockOutput: 'false',
    logAdminCommands: 'false',
    announceAdvancements: 'false',
    maxEntityCramming: '0',
    spectatorsGenerateChunks: 'true',
  };
  const gameRules = {};
  for (const [k, v] of Object.entries(rules)) gameRules[k] = tag.string(v);
  const data = {
    version: tag.int(19133),
    DataVersion: tag.int(1343),
    Version: tag.compound({ Id: tag.int(1343), Name: tag.string('1.12.2'), Snapshot: tag.byte(0) }),
    initialized: tag.byte(1),
    LevelName: tag.string(name),
    RandomSeed: tag.long(seed),
    generatorName: tag.string('default'),
    generatorVersion: tag.int(1),
    generatorOptions: tag.string(''),
    MapFeatures: tag.byte(1),
    GameType: tag.int(3),
    hardcore: tag.byte(0),
    allowCommands: tag.byte(1),
    Difficulty: tag.byte(0),
    DifficultyLocked: tag.byte(1),
    SpawnX: tag.int(ROUTE.x),
    SpawnY: tag.int(ROUTE.y),
    SpawnZ: tag.int(ROUTE.z),
    Time: tag.long(0),
    DayTime: tag.long(6000),
    LastPlayed: tag.long(now),
    raining: tag.byte(0),
    rainTime: tag.int(0),
    thundering: tag.byte(0),
    thunderTime: tag.int(0),
    clearWeatherTime: tag.int(1000000),
    GameRules: tag.compound(gameRules),
    BorderCenterX: { t: T.Double, v: 0 },
    BorderCenterZ: { t: T.Double, v: 0 },
    BorderSize: { t: T.Double, v: 60000000 },
  };
  return nbt.serialize({ name: '', value: { Data: tag.compound(data) } }, { gzip: true });
}

// From 26.1 Minecraft keeps a world in another layout: most of level.dat
// moved to data/minecraft/*.dat. A world in the old layout must be upgraded
// first, and Minecraft asks before it does (quick play too), so for 26.1 and
// newer the world is written in the new one, as 26.3 writes it, and stamped
// with the newest of these data versions the game is: an older one is brought
// up to date with no question (a newer one would be a "downgrade"; under
// 26.2's 4899 too, a file layout upgrade again). Snapshots, whose names we
// can't read, get the old layout: they ask anyway (a snapshot world).
const NEW_LAYOUT = [
  ['26.1', 4786],
  ['26.2', 4903],
  ['26.3', 5023],
];

// [version, data version] to stamp the world with, or null: the old layout
function newLayout(mcVersion) {
  if (!parseVersion(mcVersion)) return null;
  let r = null;
  for (const [from, id] of NEW_LAYOUT) if (atLeast(mcVersion, from)) r = [from, id];
  return r;
}

// The world's files in the new layout (path → contents)
function newLayoutFiles(stamp, { name = WORLD_NAME, seed = SEED, now = Date.now() } = {}) {
  const { tag, T } = nbt;
  const [vname, id] = stamp;
  const file = (data) => nbt.serialize({ name: '', value: { data: tag.compound(data), DataVersion: tag.int(id) } }, { gzip: true });
  const level = {
    DataVersion: tag.int(id),
    Version: tag.compound({ Id: tag.int(id), Name: tag.string(vname), Series: tag.string('main'), Snapshot: tag.byte(0) }),
    version: tag.int(19133),
    initialized: tag.byte(1),
    LevelName: tag.string(name),
    GameType: tag.int(3),
    allowCommands: tag.byte(1),
    WasModded: tag.byte(0),
    Time: tag.long(0),
    LastPlayed: tag.long(now),
    difficulty_settings: tag.compound({ difficulty: tag.string('peaceful'), hardcore: tag.byte(0), locked: tag.byte(1) }),
    spawn: tag.compound({ pos: { t: T.IntArray, v: [ROUTE.x, ROUTE.y, ROUTE.z] }, dimension: tag.string('minecraft:overworld'), yaw: { t: T.Float, v: 0 }, pitch: { t: T.Float, v: 0 } }),
  };
  const noise = (settings, biomes) => tag.compound({ type: tag.string('minecraft:noise'), settings: tag.string(settings), biome_source: tag.compound(biomes) });
  const multi = (preset) => ({ type: tag.string('minecraft:multi_noise'), preset: tag.string(preset) });
  const gen = {
    seed: tag.long(seed),
    generate_structures: tag.byte(1),
    bonus_chest: tag.byte(0),
    dimensions: tag.compound({
      'minecraft:overworld': tag.compound({ type: tag.string('minecraft:overworld'), generator: noise('minecraft:overworld', multi('minecraft:overworld')) }),
      'minecraft:the_nether': tag.compound({ type: tag.string('minecraft:the_nether'), generator: noise('minecraft:nether', multi('minecraft:nether')) }),
      'minecraft:the_end': tag.compound({ type: tag.string('minecraft:the_end'), generator: noise('minecraft:end', { type: tag.string('minecraft:the_end') }) }),
    }),
  };
  const rules = {};
  for (const [k, v] of Object.entries(RULES)) rules[`minecraft:${k}`] = typeof v === 'number' ? tag.int(v) : tag.byte(v ? 1 : 0);
  return {
    'level.dat': nbt.serialize({ name: '', value: { Data: tag.compound(level) } }, { gzip: true }),
    'data/minecraft/world_gen_settings.dat': file(gen),
    'data/minecraft/game_rules.dat': file(rules),
    'data/minecraft/weather.dat': file({ clear_weather_time: tag.int(1000000), rain_time: tag.int(0), thunder_time: tag.int(0), raining: tag.byte(0), thundering: tag.byte(0) }),
  };
}

// The game rules, by their 26.1 names (the old ones in levelDat)
const RULES = {
  advance_time: false,
  advance_weather: false,
  spawn_mobs: false,
  spawn_phantoms: false,
  spawn_patrols: false,
  spawn_wandering_traders: false,
  send_command_feedback: false,
  command_block_output: false,
  log_admin_commands: false,
  show_advancement_messages: false,
  max_entity_cramming: 0,
  spectators_generate_chunks: true,
};

// The data pack's functions. Every command is one that 1.14 to the newest
// version read the same way: a function with a line its version can't read
// isn't loaded at all.
function functions() {
  const { x, y, z, step, yaw, pitch } = ROUTE;
  const load = ['scoreboard objectives add hh_bench dummy', 'scoreboard players set #t hh_bench 0', `forceload add ${PEN.x1} ${PEN.z1} ${PEN.x2} ${PEN.z2}`, 'time set 6000', 'weather clear 1000000'];
  const tick = [
    'scoreboard players add #t hh_bench 1',
    // whoever arrives goes to the start of the route, as a spectator
    `gamemode spectator @a[tag=!hh_go]`,
    `execute as @a[tag=!hh_go] run tp @s ${x} ${y} ${z} ${yaw} ${pitch}`,
    'tag @a add hh_go',
    // the pen, once its chunks are loaded (two seconds in)
    'execute if score #t hh_bench matches 40 run function havihub:pen',
    // then along the route, the same distance every tick
    `execute as @a[tag=hh_go] at @s run tp @s ~${step} ${y} ${z} ${yaw} ${pitch}`,
  ];
  const cx = Math.round((PEN.x1 + PEN.x2) / 2);
  const cz = Math.round((PEN.z1 + PEN.z2) / 2);
  const pen = [`fill ${PEN.x1} ${PEN.y1} ${PEN.z1} ${PEN.x2} ${PEN.y2} ${PEN.z2} minecraft:glass hollow`];
  // spread over the pen's floor, the same places every time
  let i = 0;
  for (const [mob, n] of Object.entries(MOBS)) {
    for (let k = 0; k < n; k++, i++) {
      const px = cx - 9 + ((i * 7) % 19);
      const pz = cz - 9 + ((i * 11) % 19);
      pen.push(`summon minecraft:${mob} ${px}.5 ${PEN.y1 + 1} ${pz}.5`);
    }
  }
  return { load: load.join('\n') + '\n', tick: tick.join('\n') + '\n', pen: pen.join('\n') + '\n' };
}

// The data pack's files (path in the pack → text). The folders are named
// both ways: "function" from 1.21, "functions" before it
function datapack(mcVersion) {
  const fn = functions();
  const files = { 'pack.mcmeta': packMeta(mcVersion) };
  for (const dir of ['function', 'functions']) for (const [name, text] of Object.entries(fn)) files[`data/havihub/${dir}/${name}.mcfunction`] = text;
  for (const dir of ['function', 'functions']) {
    files[`data/minecraft/tags/${dir}/load.json`] = JSON.stringify({ values: ['havihub:load'] }) + '\n';
    files[`data/minecraft/tags/${dir}/tick.json`] = JSON.stringify({ values: ['havihub:tick'] }) + '\n';
  }
  return files;
}

const worldDir = (run) => `${PREFIX}${run}`;
const isWorldDir = (name) => /^havihub-bench-\d{8}-\d{6}-[0-9a-f]{6}$/.test(String(name));

// Writes the run's world into the profile's saves; gives its folder name
async function writeWorld(gameDir, run, mcVersion) {
  const saves = path.join(gameDir, 'saves');
  const dir = path.join(saves, worldDir(run));
  const stamp = newLayout(mcVersion);
  const files = stamp ? newLayoutFiles(stamp) : { 'level.dat': levelDat() };
  for (const [rel, buf] of Object.entries(files)) await gamefs.writeFile(gameDir, path.join(dir, ...rel.split('/')), buf, { durable: false });
  for (const [rel, text] of Object.entries(datapack(mcVersion))) await gamefs.writeFile(gameDir, path.join(dir, 'datapacks', 'havihub-bench', ...rel.split('/')), text);
  return worldDir(run);
}

// Deletes a benchmark world (only one of ours, only inside the saves folder)
async function removeWorld(gameDir, name) {
  if (!isWorldDir(name)) return false;
  const saves = path.join(gameDir, 'saves');
  if (!(await gamefs.safeDir(gameDir, saves))) return false;
  const dir = path.join(saves, name);
  const st = await fsp.lstat(dir).catch(() => null);
  if (!st || !st.isDirectory()) return false;
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  return true;
}

// Every benchmark world the profile still has (a run that Havi Hub didn't
// see to the end)
async function leftoverWorlds(gameDir) {
  const saves = path.join(gameDir, 'saves');
  return (await gamefs.readdir(gameDir, saves)).filter((e) => e.isDirectory() && isWorldDir(e.name)).map((e) => e.name);
}

module.exports = { SCENARIO_VERSION, SEED, WORLD_NAME, MIN_VERSION, QUICK_PLAY, ROUTE, MOBS, parseVersion, atLeast, supported, quickPlay, packFormat, packMeta, levelDat, newLayout, newLayoutFiles, functions, datapack, worldDir, isWorldDir, writeWorld, removeWorld, leftoverWorlds };
