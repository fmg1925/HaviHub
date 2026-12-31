// Well-known public servers (Java Edition), to add to a profile with a click:
// the big international ones and the big Spanish-speaking ones. Addresses
// change now and then; the page pings each one, so what is shown is whether it
// answers right now and how many people are on it.
//   [name, address, what it is (es), what it is (en), (pt)]
const row = (lang) => ([name, address, es, en, pt]) => ({ id: `known:${address}`, name, address, lang, es, en, pt });

const SPANISH = [
  ['UniversoCraft', 'mc.universocraft.com', 'La red en español más grande: BedWars, SkyWars, SkyBlock, Prison y más', 'The largest Spanish-speaking network: BedWars, SkyWars, SkyBlock, Prison and more', 'A maior rede em espanhol: BedWars, SkyWars, SkyBlock, Prison e mais'],
  ['LibreCraft', 'mc.librecraft.com', 'Red en español con Survival, Facciones, Prison y minijuegos', 'Spanish-speaking network with Survival, Factions, Prison and minigames', 'Rede em espanhol com Survival, Facções, Prison e minijogos'],
  ['MineLatino', 'play.minelatino.com', 'Comunidad latina: Survival OP, SkyBlock, BedWars y más modalidades', 'Latin American community: OP Survival, SkyBlock, BedWars and more', 'Comunidade latina: Survival OP, SkyBlock, BedWars e outros modos'],
  ['Survival Rolemine', 'mc.srolemine.com', 'Survival, SkyBlock y Facciones en español', 'Survival, SkyBlock and Factions in Spanish', 'Survival, SkyBlock e Facções em espanhol'],
  ['OmegaCraft', 'mc.omegacraft.cl', 'Servidor chileno de Survival, Facciones y minijuegos', 'Chilean server with Survival, Factions and minigames', 'Servidor chileno de Survival, Facções e minijogos'],
  ['EcuaCraft', 'mc.ecuacraft.com', 'Red latina con Survival, SkyBlock, SkyWars y PvP', 'Latin American network with Survival, SkyBlock, SkyWars and PvP', 'Rede latina com Survival, SkyBlock, SkyWars e PvP'],
].map(row('es'));

const WORLD = [
  ['Hypixel', 'mc.hypixel.net', 'El más grande del mundo: BedWars, SkyBlock, SkyWars, duelos y decenas de minijuegos', "The world's largest: BedWars, SkyBlock, SkyWars, duels and dozens of minigames", 'O maior do mundo: BedWars, SkyBlock, SkyWars, duelos e dezenas de minijogos'],
  ['CubeCraft Games', 'play.cubecraft.net', 'Minijuegos clásicos: EggWars, SkyWars, Tower Defence, parkour', 'Classic minigames: EggWars, SkyWars, Tower Defence, parkour', 'Minijogos clássicos: EggWars, SkyWars, Tower Defence, parkour'],
  ['MCC Island', 'play.mccisland.net', 'Los minijuegos del MC Championship, abiertos a todos', 'The MC Championship minigames, open to everyone', 'Os minijogos do MC Championship, abertos para todos'],
  ['Wynncraft', 'play.wynncraft.com', 'Un MMORPG completo dentro de Minecraft, sin mods', 'A full MMORPG inside Minecraft, no mods needed', 'Um MMORPG completo dentro do Minecraft, sem mods'],
  ['2b2t', '2b2t.org', 'El servidor de anarquía más antiguo: sin reglas ni reinicios desde 2010', 'The oldest anarchy server: no rules and no resets since 2010', 'O servidor de anarquia mais antigo: sem regras nem reinícios desde 2010'],
  ['Hoplite', 'hoplite.gg', 'Battle royale y UHC con partidas rápidas', 'Battle royale and UHC with quick matches', 'Battle royale e UHC com partidas rápidas'],
  ['Donut SMP', 'donutsmp.net', 'Survival multijugador enorme, con economía', 'A huge survival multiplayer world, with an economy', 'Survival multijogador enorme, com economia'],
  ['Minehut', 'mc.minehut.com', 'Miles de servidores de la comunidad en un solo lobby', 'Thousands of community servers behind one lobby', 'Milhares de servidores da comunidade em um só lobby'],
  ['PvP Legacy', 'play.pvplegacy.net', 'Práctica de PvP: duelos y kits', 'PvP practice: duels and kits', 'Treino de PvP: duelos e kits'],
  ['Minemen Club', 'na.minemen.club', 'PvP competitivo y práctica con ranking', 'Competitive PvP and ranked practice', 'PvP competitivo e treino com ranking'],
  ['ManaCube', 'play.manacube.com', 'Parkour, SkyBlock, Survival y Prison', 'Parkour, SkyBlock, Survival and Prison', 'Parkour, SkyBlock, Survival e Prison'],
  ['Complex Gaming', 'hub.mc-complex.com', 'Pixelmon, SkyBlock, Survival y Prison', 'Pixelmon, SkyBlock, Survival and Prison', 'Pixelmon, SkyBlock, Survival e Prison'],
  ['Purple Prison', 'purpleprison.net', 'El servidor de Prison más conocido', 'The best-known Prison server', 'O servidor de Prison mais conhecido'],
  ['OPBlocks', 'play.opblocks.com', 'Prison, SkyBlock y Survival con mundos a medida', 'Prison, SkyBlock and Survival with custom worlds', 'Prison, SkyBlock e Survival com mundos sob medida'],
  ['Origin Realms', 'play.originrealms.com', 'Survival con objetos, bloques y muebles nuevos, sin mods', 'Survival with new items, blocks and furniture, no mods needed', 'Survival com itens, blocos e móveis novos, sem mods'],
  ['GommeHD', 'gommehd.net', 'Red alemana clásica de minijuegos: BedWars, SkyWars', 'Classic German minigame network: BedWars, SkyWars', 'Rede alemã clássica de minijogos: BedWars, SkyWars'],
  ['BlocksMC', 'blocksmc.com', 'BedWars, SkyWars y más; acepta cuentas no premium', 'BedWars, SkyWars and more; accepts non-premium accounts', 'BedWars, SkyWars e mais; aceita contas não premium'],
  ['PikaNetwork', 'play.pika-network.net', 'BedWars, SkyWars, Facciones y Survival; acepta cuentas no premium', 'BedWars, SkyWars, Factions and Survival; accepts non-premium accounts', 'BedWars, SkyWars, Facções e Survival; aceita contas não premium'],
  ['JartexNetwork', 'play.jartexnetwork.com', 'BedWars, SkyBlock, Facciones; acepta cuentas no premium', 'BedWars, SkyBlock, Factions; accepts non-premium accounts', 'BedWars, SkyBlock, Facções; aceita contas não premium'],
  ['ExtremeCraft', 'play.extremecraft.net', 'Survival, SkyBlock, Facciones y minijuegos', 'Survival, SkyBlock, Factions and minigames', 'Survival, SkyBlock, Facções e minijogos'],
  ['Herobrine.org', 'mc.herobrine.org', 'Survival, SkyBlock, BedWars y Facciones', 'Survival, SkyBlock, BedWars and Factions', 'Survival, SkyBlock, BedWars e Facções'],
  ['MCCentral', 'mccentral.org', 'Prison, SkyBlock, Facciones y minijuegos', 'Prison, SkyBlock, Factions and minigames', 'Prison, SkyBlock, Facções e minijogos'],
  ['Advancius Network', 'mc.advancius.net', 'Survival, minijuegos y parkour; Java y Bedrock', 'Survival, minigames and parkour; Java and Bedrock', 'Survival, minijogos e parkour; Java e Bedrock'],
  ['Minr', 'zero.minr.org', 'Uno de los más antiguos: parkour y laberintos difíciles', 'One of the oldest: hard parkour and mazes', 'Um dos mais antigos: parkour e labirintos difíceis'],
].map(row('int'));

const KNOWN_SERVERS = [...SPANISH, ...WORLD];

module.exports = { KNOWN_SERVERS };
