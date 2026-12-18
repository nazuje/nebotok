import { WorldSettings, islandOfMap, type Island, type LocalizedText, type PictureId, type WakePoint } from '@nebotok/core';
import worldSettings from '../../../content/world.json';

const settings = WorldSettings.parse(worldSettings);

/** Shown behind the profile screens, before the server has said which island the player is on. */
export const START_MAP = settings.startMap;

/** world.json's islands, in its order: the start island first among them only if it is listed first. */
export const ISLANDS: readonly Island[] = settings.islands;

/** The island with id `id`, if any. */
export const islandById = (id: string): Island | undefined => ISLANDS.find((island) => island.id === id);

/** An island a lost fight woke the team on, as its result shows it. */
export type WokeAway = { readonly id: string; readonly picture: PictureId; readonly wake: LocalizedText };

/**
 * The island a lost fight woke the team on, when it is not the island the fight was on (the map
 * `from`, null when not known), so the result shows and says where the courier is now. Null when
 * the team woke on the island it fought on, or that island has no `wake` line.
 */
export function wokeAway(woke: WakePoint | null, from: string | null, islands: readonly Island[] = ISLANDS): WokeAway | null {
  if (woke === null || from === null) return null;
  const there = islandOfMap(islands, woke.map);
  if (!there?.wake || there.id === islandOfMap(islands, from)?.id) return null;
  return { id: there.id, picture: there.picture, wake: there.wake };
}
