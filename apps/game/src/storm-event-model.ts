import { glidesTo, STORM_REACH, type ItemCount, type Language, type Point, type StormRewardMessage, type StringId, type WorldMap } from '@nebotok/core';
import { itemName } from './battle-content.ts';
import { format, text } from './strings.ts';

/** A wisp as the room's state shows it. */
export type ShownWisp = { readonly id: number; readonly x: number; readonly y: number; readonly gust: boolean };

/** The room's `storm`, copied out of its state. */
export type StormFacts = {
  /** 'storm' or 'great' (`StormKind`); storm-event.ts shows only an ordinary one, great-storm.ts the great one. */
  readonly kind: string;
  readonly island: string;
  readonly map: string;
  readonly phase: string;
  readonly calm: number;
  readonly target: number;
  readonly secondsLeft: number;
  readonly helpers: number;
  readonly wisps: readonly ShownWisp[];
};

/**
 * The room's wisps as this page shows them, by id. The server sends them only while the storm is
 * over your island, so off it `sent` is missing, or empty if you stood under the storm before.
 */
export function shownWisps(sent: { forEach(each: (wisp: ShownWisp) => void): void } | undefined): ShownWisp[] {
  const wisps: ShownWisp[] = [];
  sent?.forEach((wisp) => wisps.push({ id: wisp.id, x: wisp.x, y: wisp.y, gust: wisp.gust }));
  return wisps.toSorted((a, b) => a.id - b.id);
}

/** What this page shows of the storm: nothing, the storm on your island, a banner for one elsewhere, or how the one on your island ended. */
export type StormShown = 'none' | 'here' | 'elsewhere' | 'calmed' | 'drifted';

/** What to show of `storm` on the map `map`. A storm elsewhere shows only when `canGo`: the player may meet storms and the island is open to them. */
export function stormShown(storm: StormFacts | null, map: string | null, canGo: boolean): StormShown {
  if (!storm || map === null || storm.phase === '') return 'none';
  if (storm.map !== map) return storm.phase === 'active' && canGo ? 'elsewhere' : 'none';
  if (storm.phase === 'active') return 'here';
  return storm.phase === 'calmed' || storm.phase === 'drifted' ? storm.phase : 'none';
}

/**
 * The wisp a tap on `tile` pops: one on that tile within STORM_REACH of your courier, diagonals
 * included, as the server judges it. Null otherwise, so the tap walks there, and walking into a
 * plain wisp pops it.
 */
export function wispToPop(wisps: readonly ShownWisp[], tile: Point, from: Point | null): number | null {
  if (!from) return null;
  const wisp = wisps.find((each) => each.x === tile.x && each.y === tile.y);
  return wisp && Math.max(Math.abs(wisp.x - from.x), Math.abs(wisp.y - from.y)) <= STORM_REACH ? wisp.id : null;
}

/**
 * Whether a tap on `tile` belongs to the storm over your island: a wisp, a gust or a lit spot of
 * `things` is there. It walks or pops then, and never opens the card of a courier standing there.
 */
export const stormTile = (things: readonly Point[], tile: Point): boolean => things.some((each) => each.x === tile.x && each.y === tile.y);

/** Something about the storm to hear: it comes to your island or another, a wisp or a gust pops, or it ends. */
export type StormHeard = 'arrive' | 'far' | 'pop' | 'gust' | 'calmed' | 'drifted';

type Seen = { readonly shown: StormShown; readonly wisps: readonly ShownWisp[] };

/** What there is to hear between two looks at the storm, at most one thing: a gust popping drowns out a wisp. */
export function stormHeard(before: Seen, after: Seen): StormHeard | null {
  if (after.shown !== before.shown) {
    if (after.shown === 'here') return 'arrive';
    if (after.shown === 'elsewhere') return 'far';
    return after.shown === 'calmed' || after.shown === 'drifted' ? after.shown : null;
  }
  if (after.shown !== 'here') return null;
  const left = new Set(after.wisps.map((wisp) => wisp.id));
  const popped = before.wisps.filter((wisp) => !left.has(wisp.id));
  if (popped.some((wisp) => wisp.gust)) return 'gust';
  return popped.length > 0 ? 'pop' : null;
}

/** A line about the storm to read aloud: it came to your island or another, the gust rule, or how it ended. */
export type StormSaid = 'here' | 'gust' | 'far' | 'calmed' | 'drifted';

/** The words of each line read aloud. A storm elsewhere is the island's name first, then `far`'s. */
export const STORM_LINES: Readonly<Record<StormSaid, StringId>> = {
  here: 'stormEvent.here',
  gust: 'stormEvent.gust',
  far: 'stormEvent.goHelp',
  calmed: 'stormEvent.calmed',
  drifted: 'stormEvent.drifted',
};

/**
 * What to read aloud between two looks at the storm: its arrival on your island, then the gust
 * rule the first time a gust is out while you are there (`gustTold`: already read since you came),
 * a storm on another island, or how the one on your island ended. A helper of a calmed storm hears
 * the reward card's thanks instead of the calmed line.
 */
export function stormSaid(before: Seen, after: Seen, gustTold: boolean, helped: boolean): StormSaid[] {
  const gust = after.shown === 'here' && !gustTold && after.wisps.some((wisp) => wisp.gust) ? (['gust'] as const) : [];
  if (after.shown === before.shown) return [...gust];
  if (after.shown === 'here') return ['here', ...gust];
  if (after.shown === 'elsewhere') return ['far'];
  if (after.shown === 'calmed') return helped ? [] : ['calmed'];
  return after.shown === 'drifted' ? ['drifted'] : [];
}

/** The glide spot on `here` nearest to `from` that reaches `island`, for the banner's "Show the way"; null for none. */
export function stormWay(here: WorldMap, island: string, from: Point | null): Point | null {
  const distance = (at: Point) => (from ? Math.abs(at.x - from.x) + Math.abs(at.y - from.y) : 0);
  const spot = glidesTo(here, island)
    .flatMap((glide) => here.glides[glide] ?? [])
    .toSorted((a, b) => distance(a) - distance(b))[0];
  return spot ? { x: spot.x, y: spot.y } : null;
}

const itemList = (items: readonly ItemCount[], language: Language) => items.map(({ item, count }) => format('quest.rewardItem', language, { item: itemName(item, language), count })).join(', ');

/** The thanks a storm's reward card says first and reads aloud: the great storm's own, or an ordinary storm's. */
export const stormThanks = (kind: StormRewardMessage['kind']): StringId => (kind === 'great' ? 'greatStorm.thanks' : 'stormEvent.thanks');

/** What the reward card says: thanks, what it gave, and what did not fit in the bag. */
export function stormRewardLines(reward: StormRewardMessage, language: Language): string[] {
  const lines = [text(stormThanks(reward.kind), language)];
  const given = reward.items.length > 0 ? [itemList(reward.items, language)] : [];
  if (reward.xp > 0) given.push(format('quest.rewardXp', language, { xp: reward.xp }));
  if (given.length > 0) lines.push(given.join(', '));
  if (reward.extra.length > 0) lines.push(format('quest.noRoom', language, { items: itemList(reward.extra, language) }));
  return lines;
}
