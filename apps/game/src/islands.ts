import { WorldSettings, type Island } from '@nebotok/core';
import worldSettings from '../../../content/world.json';

const settings = WorldSettings.parse(worldSettings);

/** Shown behind the profile screens, before the server has said which island the player is on. */
export const START_MAP = settings.startMap;

/** world.json's islands, in its order: the start island first among them only if it is listed first. */
export const ISLANDS: readonly Island[] = settings.islands;

/** The island with id `id`, if any. */
export const islandById = (id: string): Island | undefined => ISLANDS.find((island) => island.id === id);
