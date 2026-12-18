import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AvatarsFile,
  DIALOGUE_FILE,
  EncountersFile,
  GreatStormFile,
  ShrinesFile,
  StartersFile,
  StormsFile,
  TogetherFile,
  WorldSettings,
  encounterProblems,
  greatStormProblems,
  islandProblems,
  loadBattleContent,
  loadStoryContent,
  mapLinkProblems,
  playabilityProblems,
  readTiledMap,
  starterProblems,
  stepDurationMs,
  stormBellFlags,
  stormProblems,
  storyMapProblems,
  type BattleContent,
  type EncounterZone,
  type Island,
  type StoryContent,
  type StoryContentFiles,
  type WorldMap,
} from '@nebotok/core';

/** The repository's content/ folder; the image keeps the same layout under /app. */
export const CONTENT_DIR = fileURLToPath(new URL('../../../content/', import.meta.url));

/** What the server needs from content/ to run the world. */
export type WorldContent = {
  /** The start island's map, where new couriers arrive and lost ones go back to. */
  readonly map: WorldMap;
  /** Every island's map by id, the start map among them. */
  readonly maps: ReadonlyMap<string, WorldMap>;
  /** The islands in world.json's order, the start island among them. */
  readonly islands: readonly Island[];
  readonly stepMs: number;
  readonly avatars: ReadonlySet<string>;
  /** Creatures, moves, weather, battle and befriending rules, items, and the arena's rules (loadouts read its buttons). */
  readonly battle: BattleContent;
  /** Encounter zones by id: what lives in each patch of tall grass. */
  readonly encounters: ReadonlyMap<string, EncounterZone>;
  readonly shrines: ShrinesFile;
  readonly starters: StartersFile;
  /** The characters, their dialogue, the quests, the chapters and the bag's stacks. */
  readonly story: StoryContent;
  /** The emotes and phrases a player may show in a bubble. */
  readonly together: TogetherFile;
  /** When storms come, their wisps and calm, and what helping gives. */
  readonly storms: StormsFile;
  /** Oblakojed's great storm: where it comes, its two stages, the shrine light, its rest and what helping gives. */
  readonly greatStorm: GreatStormFile;
};

const readJson = (dir: string, file: string): unknown => JSON.parse(readFileSync(join(dir, file), 'utf8'));

function battleContentOf(dir: string): BattleContent {
  return loadBattleContent({
    weather: readJson(dir, 'creatures/weather.json'),
    moves: readJson(dir, 'creatures/moves.json'),
    species: readJson(dir, 'creatures/species.json'),
    rules: readJson(dir, 'creatures/battle-rules.json'),
    befriending: readJson(dir, 'creatures/befriending.json'),
    items: readJson(dir, 'items.json'),
    arena: readJson(dir, 'creatures/arena.json'),
  });
}

/** The story's files as read, before `loadStoryContent` checks them: a script may add to them first, as the bot run adds a storm bell. */
export function readStoryFiles(dir: string = CONTENT_DIR): StoryContentFiles {
  const dialogue: Record<string, unknown> = {};
  for (const file of readdirSync(join(dir, 'dialogue')).toSorted()) {
    const npc = DIALOGUE_FILE.exec(`dialogue/${file}`)?.[1];
    if (npc !== undefined) dialogue[npc] = readJson(dir, `dialogue/${file}`);
  }
  return {
    npcs: readJson(dir, 'npcs.json'), dialogue, quests: readJson(dir, 'quests.json'), story: readJson(dir, 'story.json'), inventory: readJson(dir, 'inventory.json'),
    trainers: readJson(dir, 'trainers.json'),
    skills: {
      skills: readJson(dir, 'skills.json'),
      spots: readJson(dir, 'spots.json'),
      recipes: readJson(dir, 'recipes.json'),
      stations: readJson(dir, 'stations.json'),
      jobs: readJson(dir, 'jobs.json'),
    },
  };
}

function readMap(dir: string, id: string): WorldMap {
  const result = readTiledMap(id, readJson(dir, `maps/${id}.tmj`));
  if (!result.ok) throw new Error(`map ${id}: ${result.problems.join('; ')}`);
  return result.map;
}

/** Reads and checks every island's map, the walk speed, avatars, everything battles need, the story, the bubbles and the storms, the great one too. Throws on anything content:validate would refuse. */
export function loadWorld(dir: string = CONTENT_DIR): WorldContent {
  const settings = WorldSettings.parse(readJson(dir, 'world.json'));
  const avatars = AvatarsFile.parse(readJson(dir, 'avatars.json'));
  const maps = new Map(settings.islands.map((island) => [island.map, readMap(dir, island.map)]));
  const all = [...maps.values()];
  const start = maps.get(settings.startMap);
  if (!start) throw new Error(`world.json: no island has the start map ${settings.startMap}`);
  const battle = battleContentOf(dir);
  const encounters = EncountersFile.parse(readJson(dir, 'encounters.json'));
  const shrines = ShrinesFile.parse(readJson(dir, 'shrines.json'));
  const starters = StartersFile.parse(readJson(dir, 'starters.json'));
  const story = loadStoryContent(readStoryFiles(dir), battle);
  const together = TogetherFile.parse(readJson(dir, 'together.json'));
  const storms = StormsFile.parse(readJson(dir, 'storms.json'));
  const greatStorm = GreatStormFile.parse(readJson(dir, 'great-storm.json'));
  const problems = [
    ...all.flatMap((map) => [...playabilityProblems(map), ...mapLinkProblems(map, encounters, shrines)].map((problem) => `map ${map.id}: ${problem}`)),
    ...encounterProblems(encounters, battle),
    ...starterProblems(starters, battle),
    ...storyMapProblems(story, { maps: all, zones: encounters.zones.map((zone) => zone.id), shrines: shrines.shrines.map((shrine) => shrine.id) }),
    ...islandProblems(settings.islands, all, story.flags),
    ...stormProblems(storms, story),
    ...greatStormProblems(greatStorm, { flags: story.flags, items: story.items, islands: settings.islands, maps: all, bells: stormBellFlags(story) }),
  ];
  if (problems.length > 0) throw new Error(`content: ${problems.join('; ')}`);
  return {
    map: start,
    maps,
    islands: settings.islands,
    stepMs: stepDurationMs(settings.walkTilesPerSecond),
    avatars: new Set(avatars.avatars.map((avatar) => avatar.id)),
    battle,
    encounters: new Map(encounters.zones.map((zone) => [zone.id, zone])),
    shrines,
    starters,
    story,
    together,
    storms,
    greatStorm,
  };
}
