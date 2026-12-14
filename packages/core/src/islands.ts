import { z } from 'zod';
import type { Island, WorldSettings } from './content.ts';
import type { Point } from './grid.ts';
import { MapId, type WorldMap } from './map.ts';

/**
 * Islands and gliding (docs/design.md, "Islands"; docs/protocol.md, "Islands and gliding"): which island a map
 * is, which islands a player may glide to, and the checks that tie world.json's islands to the
 * maps' glide spots and landings. Every function here is pure.
 */

/** A glide takes this long: the player is busy and hidden from both islands, then lands. It cannot fail mid-air. */
export const GLIDE_MS = 3_000;

/** `glide.start`: glide from a glide spot next to the player to the island `to`. */
export const GlideStartMessage = z.strictObject({ to: MapId });
export type GlideStartMessage = z.infer<typeof GlideStartMessage>;

/** Something placed on one island: a courier's tile and the map it is on. */
export type Placed = Point & { readonly map: string };

/** Whether a player with these story flags may glide to `island`. */
export function islandOpen(island: Pick<Island, 'unlockFlag'>, flags: readonly string[]): boolean {
  return island.unlockFlag === null || flags.includes(island.unlockFlag);
}

/** The island whose map is `map`, if any. */
export function islandOfMap(islands: readonly Island[], map: string): Island | undefined {
  return islands.find((island) => island.map === map);
}

/** The island the world starts on: the one with the start map. */
export function startIsland(settings: WorldSettings): Island {
  const island = islandOfMap(settings.islands, settings.startMap);
  if (!island) throw new RangeError(`no island has the start map "${settings.startMap}"`);
  return island;
}

/**
 * Problems between world.json's islands, the maps and the story's flags: an island with no map, a
 * map that is no island's, an unknown unlock flag, a glide id used twice across maps, a glide spot
 * that reaches an unknown island or its own, and a landing that matches no glide spot of another
 * map reaching this island.
 */
export function islandProblems(islands: readonly Island[], maps: readonly WorldMap[], flags: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const byMap = new Map(maps.map((map) => [map.id, map]));
  for (const island of islands) {
    if (!byMap.has(island.map)) problems.push(`island "${island.id}" has no map "${island.map}"`);
    if (island.unlockFlag !== null && !flags.has(island.unlockFlag)) problems.push(`island "${island.id}" opens with the flag "${island.unlockFlag}", which story.json does not declare`);
  }
  const glideMap = new Map<string, string>();
  for (const map of maps) {
    const own = islandOfMap(islands, map.id);
    if (!own) problems.push(`map "${map.id}" is no island's map: add it to world.json's islands`);
    for (const [glide, spot] of Object.entries(map.glides)) {
      const other = glideMap.get(glide);
      if (other !== undefined) problems.push(`glide spot "${glide}" is on map "${other}" and on map "${map.id}"; glide ids are unique across maps`);
      glideMap.set(glide, map.id);
      for (const id of spot.reaches) {
        if (!islands.some((island) => island.id === id)) problems.push(`glide spot "${glide}" on map "${map.id}" reaches "${id}", which is no island`);
        else if (own?.id === id) problems.push(`glide spot "${glide}" on map "${map.id}" reaches its own island`);
      }
    }
  }
  for (const map of maps) {
    const own = islandOfMap(islands, map.id);
    for (const landing of Object.keys(map.landings)) {
      const from = maps.find((other) => other.id !== map.id && Object.hasOwn(other.glides, landing));
      const reaches = own !== undefined && from?.glides[landing]?.reaches.includes(own.id) === true;
      if (!reaches) problems.push(`landing "${landing}" on map "${map.id}" matches no glide spot of another map that reaches this island`);
    }
  }
  return problems;
}
