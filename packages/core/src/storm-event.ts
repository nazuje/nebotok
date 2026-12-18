import type { Progress } from './creatures.ts';
import type { Point } from './grid.ts';
import { gainXp } from './growth.ts';
import { giveItems, type ItemCount } from './inventory.ts';
import { encounterZoneAt, isWalkable, type WorldMap } from './map.ts';
import type { CreatureReward } from './messages.ts';
import type { Rng } from './rng.ts';
import type { StormsFile } from './storm-content.ts';
import type { StoryContent } from './story.ts';

/**
 * Storm events (docs/design.md, "Storm events"; docs/protocol.md, "Storms"): one storm over one
 * island, its wisps drifting on the island's paths, pops that fill a calm meter shared by everyone
 * there, and the reward for each courier who helped. Pure: the time, the RNG and the couriers come
 * in, and couriers always come sorted by id, so every run with the same seed plays the same storm.
 */

/** A courier pops a wisp within this many tiles, diagonals too; a gust needs two couriers this close at once. */
export const STORM_REACH = 1;

/** A wisp on the island: an id unique within its storm, its tile, and whether it is a gust that needs two couriers. */
export type Wisp = { readonly id: number; readonly x: number; readonly y: number; readonly gust: boolean };

/** A courier on the storm's island who can pop wisps: their profile id and tile. */
export type StormCourier = Point & { readonly id: number };

/** Where a storm's wisps may be on a map: walkable path tiles, out of the tall grass and off characters and shrines. */
export type StormGround = { readonly map: WorldMap; readonly tiles: readonly Point[]; readonly open: ReadonlySet<number> };

export type StormEvent = {
  readonly island: string;
  readonly map: string;
  /** By the room's clock: a storm still there then drifts away. */
  readonly endsAt: number;
  readonly calm: number;
  /** The calm that pushes it back, for the couriers on the island now. */
  readonly target: number;
  readonly wisps: readonly Wisp[];
  /** How many wisps it has made, for their ids and which are gusts. */
  readonly spawned: number;
  /** When the wisps next drift, by the room's clock. */
  readonly driftAt: number;
  /** The profile ids of everyone who popped a wisp, in the order they first did. */
  readonly helpers: readonly number[];
};

/**
 * What the wisp rules read: storms.json's `wisps` and `calm`, or a great storm's first stage
 * (`greatWispRules` in great-storm.ts), whose targets are the calm at which the eye opens.
 */
export type WispRules = Pick<StormsFile, 'wisps' | 'calm'>;

/** A wisp popped, and the couriers it counts for: the one who popped it, or everyone near a gust. */
export type StormPop = { readonly wisp: Wisp; readonly by: readonly number[] };

/** How a storm ended: pushed back by the couriers, or drifted away on its own. */
export const STORM_ENDS = ['calmed', 'drifted'] as const;
export type StormEnd = (typeof STORM_ENDS)[number];

const at = (map: WorldMap, tile: Point): number => tile.y * map.width + tile.x;
const steps = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const near = (a: Point, b: Point): boolean => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= STORM_REACH;
const NEIGHBOURS: readonly Point[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

/** The tiles of `map` wisps may be on, row by row. */
export function stormGround(map: WorldMap): StormGround {
  const blocked = new Set([...Object.values(map.npcs), ...Object.values(map.shrines)].map((tile) => at(map, tile)));
  const tiles: Point[] = [];
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const tile = { x, y };
      if (isWalkable(map, tile) && encounterZoneAt(map, tile) === null && !blocked.has(at(map, tile))) tiles.push(tile);
    }
  }
  return { map, tiles, open: new Set(tiles.map((tile) => at(map, tile))) };
}

/** How long, in ms of play, until the next storm: between storms.json's `everyMinutes`. */
export function stormDelayMs(storms: StormsFile, rng: Rng): number {
  return rng.int(storms.everyMinutes.min * 60_000, storms.everyMinutes.max * 60_000);
}

/** The island the next storm comes to, of those where someone may meet one; null for none. */
export function pickStormIsland(candidates: readonly string[], rng: Rng): string | null {
  const sorted = [...new Set(candidates)].toSorted();
  return sorted.length === 0 ? null : rng.pick(sorted);
}

/** The calm that pushes a storm back with `couriers` on its island: one courier needs the first target, six the sixth. */
export function calmTarget(storms: Pick<StormsFile, 'calm'>, couriers: number): number {
  const { targets } = storms.calm;
  const index = Math.min(Math.max(couriers, 1), targets.length) - 1;
  return targets[index] ?? targets[0] ?? 1;
}

/** The tiles taken by wisps and couriers, by map index. */
function takenBy(ground: StormGround, wisps: readonly Wisp[], couriers: readonly StormCourier[]): Set<number> {
  return new Set([...wisps, ...couriers].map((tile) => at(ground.map, tile)));
}

/**
 * Where a new wisp appears: a free tile within `reach` steps of a courier, but not next to one, so
 * someone walks to it; any free tile when none is that close; null when the ground is full.
 */
function spawnTile(ground: StormGround, couriers: readonly StormCourier[], taken: ReadonlySet<number>, reach: number, rng: Rng): Point | null {
  const free = ground.tiles.filter((tile) => !taken.has(at(ground.map, tile)));
  const close = free.filter((tile) => couriers.some((courier) => !near(courier, tile) && steps(courier, tile) <= reach));
  const pool = close.length > 0 ? close : free;
  return pool.length === 0 ? null : rng.pick(pool);
}

/** The storm with one more wisp, if a tile is free. A gust only while two or more couriers are there to pop it. */
function spawnWisp(storm: StormEvent, storms: WispRules, ground: StormGround, couriers: readonly StormCourier[], rng: Rng): StormEvent {
  const tile = spawnTile(ground, couriers, takenBy(ground, storm.wisps, couriers), storms.wisps.reach, rng);
  if (!tile) return storm;
  const id = storm.spawned + 1;
  const gust = couriers.length >= 2 && storms.wisps.gustEvery > 0 && id % storms.wisps.gustEvery === 0;
  return { ...storm, spawned: id, wisps: [...storm.wisps, { id, x: tile.x, y: tile.y, gust }] };
}

export type StormStart = {
  readonly storms: WispRules & Pick<StormsFile, 'lastsSeconds'>;
  readonly island: string;
  readonly ground: StormGround;
  readonly now: number;
  /** The couriers on the island, sorted by id. */
  readonly couriers: readonly StormCourier[];
  readonly rng: Rng;
};

/** A new storm over `island`, with its wisps already out near the couriers there. */
export function startStorm({ storms, island, ground, now, couriers, rng }: StormStart): StormEvent {
  let storm: StormEvent = {
    island,
    map: ground.map.id,
    endsAt: now + storms.lastsSeconds * 1_000,
    calm: 0,
    target: calmTarget(storms, couriers.length),
    wisps: [],
    spawned: 0,
    driftAt: now + storms.wisps.driftMs,
    helpers: [],
  };
  for (let count = 0; count < storms.wisps.count; count += 1) storm = spawnWisp(storm, storms, ground, couriers, rng);
  return storm;
}

/** Each wisp in turn drifts one tile on the ground, or stays: never onto another wisp or a courier. */
function drift(wisps: readonly Wisp[], ground: StormGround, couriers: readonly StormCourier[], rng: Rng): Wisp[] {
  const moved: Wisp[] = [];
  for (const [index, wisp] of wisps.entries()) {
    const taken = takenBy(ground, [...moved, ...wisps.slice(index + 1)], couriers);
    const way = rng.int(0, NEIGHBOURS.length);
    const offset = NEIGHBOURS[way];
    const to = offset ? { x: wisp.x + offset.x, y: wisp.y + offset.y } : wisp;
    const free = ground.open.has(at(ground.map, to)) && !taken.has(at(ground.map, to));
    moved.push(free ? { ...wisp, x: to.x, y: to.y } : wisp);
  }
  return moved;
}

export type StormStep = { readonly storms: WispRules; readonly ground: StormGround; readonly now: number; readonly couriers: readonly StormCourier[]; readonly rng: Rng };

/**
 * The storm a moment on: its target follows the couriers on the island now, gusts calm into plain
 * wisps while only one courier is there, and each `driftMs` every wisp drifts and one more comes
 * while there are fewer than `count`.
 */
export function stepStorm(storm: StormEvent, { storms, ground, now, couriers, rng }: StormStep): StormEvent {
  const alone = couriers.length < 2 && storm.wisps.some((wisp) => wisp.gust);
  let next: StormEvent = { ...storm, target: calmTarget(storms, couriers.length), wisps: alone ? storm.wisps.map((wisp) => ({ ...wisp, gust: false })) : storm.wisps };
  if (now < storm.driftAt) return next.target === storm.target && !alone ? storm : next;
  next = { ...next, wisps: drift(next.wisps, ground, couriers, rng), driftAt: now + storms.wisps.driftMs };
  return next.wisps.length < storms.wisps.count ? spawnWisp(next, storms, ground, couriers, rng) : next;
}

/** The storm after `wisp` popped for `by`: its calm added, at most the target, and `by` among the helpers. */
function popped(storm: StormEvent, storms: WispRules, wisp: Wisp, by: readonly number[]): StormEvent {
  const calm = Math.min(storm.target, storm.calm + (wisp.gust ? storms.calm.gust : storms.calm.wisp));
  const helpers = [...storm.helpers, ...by.filter((id) => !storm.helpers.includes(id))];
  return { ...storm, calm, helpers, wisps: storm.wisps.filter((each) => each.id !== wisp.id) };
}

const unique = (ids: readonly number[]): number[] => [...new Set(ids)];

/**
 * A courier taps the wisp `id`: it pops when they are within STORM_REACH of it, and a gust only when
 * another courier is that close too, counting for each of them. `invalid` for no such wisp, `tooFar`
 * from it, `notNow` for a gust with nobody else beside it.
 */
export function popWisp(storm: StormEvent, storms: WispRules, id: number, popper: StormCourier, couriers: readonly StormCourier[]): { readonly storm: StormEvent; readonly pop: StormPop } | 'invalid' | 'tooFar' | 'notNow' {
  const wisp = storm.wisps.find((each) => each.id === id);
  if (!wisp) return 'invalid';
  if (!near(popper, wisp)) return 'tooFar';
  const by = wisp.gust ? unique([popper.id, ...couriers.filter((courier) => near(courier, wisp)).map((courier) => courier.id)]) : [popper.id];
  if (wisp.gust && by.length < 2) return 'notNow';
  return { storm: popped(storm, storms, wisp, by), pop: { wisp, by } };
}

/**
 * The wisps couriers touch without tapping, in wisp order: a plain wisp pops for the first courier
 * standing on its tile, and a gust for everyone within STORM_REACH once two or more are.
 */
export function touchWisps(storm: StormEvent, storms: WispRules, couriers: readonly StormCourier[]): { readonly storm: StormEvent; readonly pops: readonly StormPop[] } {
  let next = storm;
  const pops: StormPop[] = [];
  for (const wisp of storm.wisps) {
    const by = wisp.gust ? unique(couriers.filter((courier) => near(courier, wisp)).map((courier) => courier.id)) : couriers.filter((courier) => courier.x === wisp.x && courier.y === wisp.y).slice(0, 1).map((courier) => courier.id);
    if (by.length < (wisp.gust ? 2 : 1)) continue;
    next = popped(next, storms, wisp, by);
    pops.push({ wisp, by });
  }
  return { storm: next, pops };
}

/** Whether the storm is over at `now`: calmed once its meter is full, else drifted once its time is up. */
export function stormEnd(storm: StormEvent, now: number): StormEnd | null {
  if (storm.calm >= storm.target) return 'calmed';
  return now >= storm.endsAt ? 'drifted' : null;
}

/** What helping push a storm back gave: items in the bag, what did not fit, and the experience each team creature got. */
export type StormReward = {
  readonly items: readonly ItemCount[];
  readonly extra: readonly ItemCount[];
  readonly xp: number;
  readonly creatures: readonly CreatureReward[];
};

/**
 * Gives a helper storms.json's rewards: its items, within stack limits, and its experience to every
 * team creature (fainted ones too, whose health stays 0), as a quest's rewards do. Learning the
 * moves a level up teaches is the server's part.
 */
export function stormReward(progress: Progress, storms: Pick<StormsFile, 'rewards'>, content: StoryContent): { readonly progress: Progress; readonly reward: StormReward } {
  const { xp } = storms.rewards;
  const gift = giveItems(progress, storms.rewards.items, content);
  const creatures: CreatureReward[] = [];
  const team = gift.progress.team.map((creature, index) => {
    if (xp === 0) return creature;
    const grown = gainXp(creature, xp, content.battle);
    creatures.push({ index, xp, level: grown.level });
    return grown;
  });
  return { progress: { ...gift.progress, team }, reward: { items: gift.given, extra: gift.extra, xp, creatures } };
}
