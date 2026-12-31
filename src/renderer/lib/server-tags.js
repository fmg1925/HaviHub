// Names for the server directory's tags (Modrinth's server categories),
// regions and languages.
import { getLanguage } from './i18n.js';

// [id, group, Spanish, English, Portuguese]
const CATS = [
  ['anarchy', 'gameplay', 'Anarquía', 'Anarchy', 'Anarquia'],
  ['battle-royale', 'gameplay', 'Battle royale', 'Battle royale', 'Battle royale'],
  ['bedwars', 'gameplay', 'Bedwars', 'Bedwars', 'Bedwars'],
  ['factions', 'gameplay', 'Facciones', 'Factions', 'Facções'],
  ['gens', 'gameplay', 'Gens', 'Gens', 'Gens'],
  ['kitpvp', 'gameplay', 'KitPvP', 'KitPvP', 'KitPvP'],
  ['lifesteal', 'gameplay', 'Lifesteal', 'Lifesteal', 'Lifesteal'],
  ['microgames', 'gameplay', 'Microjuegos', 'Microgames', 'Microjogos'],
  ['minigames', 'gameplay', 'Minijuegos', 'Minigames', 'Minijogos'],
  ['oneblock', 'gameplay', 'OneBlock', 'OneBlock', 'OneBlock'],
  ['parkour', 'gameplay', 'Parkour', 'Parkour', 'Parkour'],
  ['prison', 'gameplay', 'Prisión', 'Prison', 'Prisão'],
  ['racing', 'gameplay', 'Carreras', 'Racing', 'Corridas'],
  ['rpg', 'gameplay', 'RPG', 'RPG', 'RPG'],
  ['skyblock', 'gameplay', 'Skyblock', 'Skyblock', 'Skyblock'],
  ['towns', 'gameplay', 'Pueblos', 'Towns', 'Cidades'],
  ['vanilla-like', 'gameplay', 'Estilo vanilla', 'Vanilla-like', 'Estilo vanilla'],
  ['bosses', 'features', 'Jefes', 'Bosses', 'Chefes'],
  ['classes', 'features', 'Clases', 'Classes', 'Classes'],
  ['custom-content', 'features', 'Contenido propio', 'Custom content', 'Conteúdo próprio'],
  ['dungeons', 'features', 'Mazmorras', 'Dungeons', 'Masmorras'],
  ['economy', 'features', 'Economía', 'Economy', 'Economia'],
  ['media', 'features', 'Medios', 'Media', 'Mídia'],
  ['op', 'features', 'OP', 'OP', 'OP'],
  ['personal-worlds', 'features', 'Mundos personales', 'Personal worlds', 'Mundos pessoais'],
  ['plots', 'features', 'Parcelas', 'Plots', 'Terrenos'],
  ['pokemon', 'features', 'Pokémon', 'Pokémon', 'Pokémon'],
  ['pve', 'features', 'PvE', 'PvE', 'PvE'],
  ['pvp', 'features', 'PvP', 'PvP', 'PvP'],
  ['questing', 'features', 'Misiones', 'Questing', 'Missões'],
  ['teams', 'features', 'Equipos', 'Teams', 'Equipes'],
  ['competitive', 'community', 'Competitivo', 'Competitive', 'Competitivo'],
  ['creator-community', 'community', 'Comunidad de creadores', 'Creator community', 'Comunidade de criadores'],
  ['mmo', 'community', 'MMO', 'MMO', 'MMO'],
  ['recording-smp', 'community', 'SMP para grabar', 'Recording SMP', 'SMP para gravar'],
  ['roleplay', 'community', 'Rol', 'Roleplay', 'Roleplay'],
  ['smp', 'community', 'SMP', 'SMP', 'SMP'],
  ['social', 'community', 'Social', 'Social', 'Social'],
  ['technical', 'community', 'Técnico', 'Technical', 'Técnico'],
  ['adventure-mode', 'meta', 'Modo aventura', 'Adventure mode', 'Modo aventura'],
  ['creative-mode', 'meta', 'Modo creativo', 'Creative mode', 'Modo criativo'],
  ['crossplay', 'meta', 'Multiplataforma', 'Crossplay', 'Multiplataforma'],
  ['hardcore-mode', 'meta', 'Modo extremo', 'Hardcore mode', 'Modo hardcore'],
  ['keep-inventory', 'meta', 'Conservar inventario', 'Keep inventory', 'Manter inventário'],
  ['network', 'meta', 'Red de servidores', 'Network', 'Rede de servidores'],
  ['offline-mode', 'meta', 'Sin cuenta premium', 'Offline mode', 'Sem conta premium'],
  ['survival-mode', 'meta', 'Supervivencia', 'Survival mode', 'Sobrevivência'],
  ['whitelisted', 'meta', 'Con lista blanca', 'Whitelisted', 'Com lista de permissão'],
  ['world-resets', 'meta', 'Reinicios de mundo', 'World resets', 'Mundos reiniciados'],
];

export const CATEGORY_GROUPS = [
  { id: 'gameplay', es: 'Modo de juego', en: 'Gameplay', pt: 'Modo de jogo' },
  { id: 'features', es: 'Características', en: 'Features', pt: 'Características' },
  { id: 'community', es: 'Comunidad', en: 'Community', pt: 'Comunidade' },
  { id: 'meta', es: 'Reglas y estilo', en: 'Rules and style', pt: 'Regras e estilo' },
];

// where each language's name is, from the Spanish one
const nth = () => ({ es: 0, pt: 2 })[getLanguage()] ?? 1;

export function categoriesOf(group) {
  return CATS.filter((c) => c[1] === group).map(([id, , ...names]) => ({ id, label: names[nth()] }));
}

export function categoryLabel(id) {
  const c = CATS.find((x) => x[0] === id);
  if (!c) return id;
  return c[2 + nth()];
}

const REGIONS = {
  us_east: ['Norteamérica (este)', 'North America (east)', 'América do Norte (leste)'],
  us_west: ['Norteamérica (oeste)', 'North America (west)', 'América do Norte (oeste)'],
  europe: ['Europa', 'Europe', 'Europa'],
  asia: ['Asia', 'Asia', 'Ásia'],
  australia: ['Oceanía', 'Oceania', 'Oceania'],
  south_america: ['Sudamérica', 'South America', 'América do Sul'],
  middle_east: ['Medio Oriente', 'Middle East', 'Oriente Médio'],
  russia: ['Rusia', 'Russia', 'Rússia'],
};
export const REGION_IDS = Object.keys(REGIONS);
export const regionLabel = (id) => (REGIONS[id] ? REGIONS[id][nth()] : id);

// languages, by their own names
export const LANGUAGES = [
  ['es', 'Español'],
  ['en', 'English'],
  ['pt', 'Português'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['it', 'Italiano'],
  ['pl', 'Polski'],
  ['ru', 'Русский'],
  ['tr', 'Türkçe'],
  ['zh', '中文'],
  ['ja', '日本語'],
  ['ko', '한국어'],
];
