import { GLIDE_MS, glidesTo, inGlideReach, islandOfMap, islandOpen, type Island, type Point, type RefusalReason, type WorldMap } from '@nebotok/core';

/**
 * Gliding between islands (docs/design.md, "Islands"): which glides a player may start, and which
 * island maps a saved or woken player may stand on. The room keeps the glide on the seat and lands
 * it once `landsAt` has passed.
 */

/** The islands and their maps, as loaded from content/ (see `WorldContent`). */
export type Islands = { readonly islands: readonly Island[]; readonly maps: ReadonlyMap<string, WorldMap> };

/**
 * A glide under way, to `island` on `map`, from the glide spot `from`, which names its landing.
 * Until `landsAt`, by the room's clock, the courier is busy and hidden from both islands; then it
 * lands, whatever happened meanwhile.
 */
export type LiveGlide = { readonly island: string; readonly map: WorldMap; readonly from: string; readonly landsAt: number };

/** Where a player asks to glide from, and what may stop them. `busy` is why they cannot start anything now, or null. */
export type GlideAsk = { readonly map: WorldMap; readonly at: Point; readonly flags: readonly string[]; readonly busy: RefusalReason | null; readonly now: number };

/**
 * The glide to the island `to` a player may start, or why not: `invalid` for no such island or
 * their own, their `busy` reason, `tooFar` with no glide spot next to them that reaches it, or
 * `locked` when the story has not opened it for them yet.
 */
export function planGlide({ islands, maps }: Islands, to: string, ask: GlideAsk): LiveGlide | RefusalReason {
  const island = islands.find((each) => each.id === to);
  const map = island && maps.get(island.map);
  if (!island || !map || map.id === ask.map.id) return 'invalid';
  if (ask.busy !== null) return ask.busy;
  const from = glidesTo(ask.map, to).find((glide) => inGlideReach(ask.map, ask.at, glide));
  if (from === undefined) return 'tooFar';
  if (!islandOpen(island, ask.flags)) return 'locked';
  return { island: island.id, map, from, landsAt: ask.now + GLIDE_MS };
}

/** The map `id` when it is an island the player's story has opened, else null: a save or shrine there sends them to the start map instead. */
export function openMap({ islands, maps }: Islands, id: string, flags: readonly string[]): WorldMap | null {
  const island = islandOfMap(islands, id);
  return (island && islandOpen(island, flags) && maps.get(island.map)) || null;
}
