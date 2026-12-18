import { GreatStormFile, greatView, type GreatStage, type GreatView, type PictureId, type Point, type StringId, type WorldMap } from '@nebotok/core';
import greatStorm from '../../../content/great-storm.json';
import { stormShown, stormWay, type ShownWisp, type StormFacts, type StormShown } from './storm-event-model.ts';

export const GREAT = GreatStormFile.parse(greatStorm);

/** A lit spot of the eye as the room's state shows it. */
export type ShownSpot = { readonly id: number; readonly x: number; readonly y: number; readonly held: boolean };

/** The room's great storm, copied out of its state: the ordinary storm's facts and the great one's. */
export type GreatFacts = StormFacts & {
  readonly stage: GreatStage | '';
  /** The calm at which the eye opens. */
  readonly mark: number;
  readonly spots: readonly ShownSpot[];
  /** Whether your own island's shrine has sent its light this stage, or null with no beacon (on the storm's island). */
  readonly beacon: boolean | null;
  readonly beams: number;
};

/** The eye's lit spots as this page shows them, by id. The server sends them only while the storm is over your island. */
export function shownSpots(sent: { forEach(each: (spot: ShownSpot) => void): void } | undefined): ShownSpot[] {
  const spots: ShownSpot[] = [];
  sent?.forEach((spot) => spots.push({ id: spot.id, x: spot.x, y: spot.y, held: spot.held }));
  return spots.toSorted((a, b) => a.id - b.id);
}

/** Your own island's beacon: the only entry the server sends you, none on the storm's island. */
export function shownBeacon(sent: { forEach(each: (beacon: { readonly lit: boolean }) => void): void } | undefined): boolean | null {
  let lit: boolean | null = null;
  sent?.forEach((beacon) => {
    lit = beacon.lit;
  });
  return lit;
}

/** What this page shows of a great storm, as for an ordinary one (`stormShown`); an ordinary storm shows nothing here. */
export function greatShown(storm: GreatFacts | null, map: string | null, canGo: boolean): StormShown {
  return storm?.kind === 'great' ? stormShown(storm, map, canGo) : 'none';
}

/** How a courier with `flags` sees the great storm: a nameless swirl, Oblakojed's face, or Oblakojed hungry again. */
export const viewOf = (flags: readonly string[]): GreatView => greatView(GREAT, flags);

/** The picture of the storm for `view`: the swirl before a courier knows Oblakojed, its face after. */
export const greatPicture = (view: GreatView): PictureId => (view === 'swirl' ? 'great-swirl' : 'oblakojed-storm');

/** The meter's two parts, in percent of the whole bar: where the notch at `mark` sits, and how full each part is. */
export type GreatMeter = { readonly notch: number; readonly wisps: number; readonly eye: number };

/** `part` of `whole` in whole percent, 0 to 100; 0 of nothing. */
const share = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.max(0, Math.round((part / whole) * 100))) : 0);

/** The meter: one bar in two parts, the wisps up to the mark and the eye from the mark to the target. */
export function greatMeter(storm: Pick<GreatFacts, 'calm' | 'mark' | 'target'>): GreatMeter {
  const mark = Math.min(storm.mark, storm.target);
  return { notch: share(mark, storm.target), wisps: share(storm.calm, mark), eye: share(storm.calm - mark, storm.target - mark) };
}

const steps = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/**
 * The lit spot to walk to: the one your courier stands on, else the nearest one nobody holds, else
 * the nearest held one; the lower id on a tie. Null with no spots or no courier.
 */
export function nearestSpot(spots: readonly ShownSpot[], from: Point | null): ShownSpot | null {
  if (!from) return null;
  const rank = (spot: ShownSpot) => (steps(spot, from) === 0 ? 0 : spot.held ? 2 : 1);
  return spots.toSorted((a, b) => rank(a) - rank(b) || steps(a, from) - steps(b, from) || a.id - b.id)[0] ?? null;
}

/** The shrine on `map` nearest to `from`, by id on a tie; null for a map without one. */
export function nearestShrine(map: WorldMap, from: Point | null): Point | null {
  const shrines = Object.keys(map.shrines)
    .toSorted()
    .map((id) => map.shrines[id] as Point);
  const shrine = from ? shrines.toSorted((a, b) => steps(a, from) - steps(b, from))[0] : shrines[0];
  return shrine ? { x: shrine.x, y: shrine.y } : null;
}

/** Where the compass points instead of the story's goal, and the island whose glide spot it is when that is another. */
export type GreatCompass = { readonly tile: Point; readonly island: string | null };

/**
 * The compass while a great storm is on: in the eye, the lit spot to walk to; on another island,
 * its glowing shrine until its light has gone, then the glide spot to the storm. Null leaves the
 * compass to the story.
 */
export function greatCompass(storm: GreatFacts | null, shown: StormShown, standing: { readonly map: WorldMap; readonly tile: Point } | null): GreatCompass | null {
  if (!storm || !standing) return null;
  if (shown === 'here' && storm.stage === 'eye') {
    const spot = nearestSpot(storm.spots, standing.tile);
    return spot ? { tile: { x: spot.x, y: spot.y }, island: null } : null;
  }
  if (shown !== 'elsewhere') return null;
  const shrine = storm.beacon === false ? nearestShrine(standing.map, standing.tile) : null;
  if (shrine) return { tile: shrine, island: null };
  const way = stormWay(standing.map, storm.island, standing.tile);
  return way ? { tile: way, island: storm.island } : null;
}

/** The great storm as one look at it remembers it, to tell what changed since the last. */
export type GreatSeen = {
  readonly shown: StormShown;
  readonly stage: GreatStage | '';
  readonly wisps: readonly ShownWisp[];
  readonly spots: readonly ShownSpot[];
  readonly beacon: boolean | null;
  readonly beams: number;
};

/** Every lit spot was held as they all moved to new tiles, so the server gave the together burst. */
export function togetherBurst(before: readonly ShownSpot[], after: readonly ShownSpot[]): boolean {
  if (before.length < 2 || after.length === 0 || !before.every((spot) => spot.held)) return false;
  const was = new Set(before.map((spot) => spot.id));
  return !after.some((spot) => was.has(spot.id));
}

const heldCount = (spots: readonly ShownSpot[]) => spots.filter((spot) => spot.held).length;

/** Something about the great storm to hear. */
export type GreatHeard = 'arrive' | 'far' | 'eye' | 'together' | 'beacon' | 'spot' | 'gust' | 'pop' | 'calmed' | 'drifted';

/**
 * What there is to hear between two looks, at most one thing: it came, the eye opened, a together
 * burst, a beam of shrine light (reaching the storm, or leaving your shrine), someone stepped into
 * a lit spot, a wisp or a gust popped, or it ended.
 */
export function greatHeard(before: GreatSeen, after: GreatSeen): GreatHeard | null {
  if (after.shown !== before.shown) {
    if (after.shown === 'here') return 'arrive';
    if (after.shown === 'elsewhere') return 'far';
    return after.shown === 'calmed' || after.shown === 'drifted' ? after.shown : null;
  }
  if (after.shown === 'elsewhere') return before.beacon === false && after.beacon === true ? 'beacon' : null;
  if (after.shown !== 'here') return null;
  if (before.stage === 'wisps' && after.stage === 'eye') return 'eye';
  if (togetherBurst(before.spots, after.spots)) return 'together';
  if (after.beams > before.beams) return 'beacon';
  if (heldCount(after.spots) > heldCount(before.spots)) return 'spot';
  const left = new Set(after.wisps.map((wisp) => wisp.id));
  const popped = before.wisps.filter((wisp) => !left.has(wisp.id));
  if (after.stage === 'wisps' && popped.some((wisp) => wisp.gust)) return 'gust';
  return after.stage === 'wisps' && popped.length > 0 ? 'pop' : null;
}

/** A line about the great storm to read aloud. */
export type GreatSaid = 'arrive' | 'gust' | 'eye' | 'together' | 'far' | 'shrine' | 'lightSent' | 'calmed' | 'drifted';

const LINES: Readonly<Record<GreatSaid, StringId | Readonly<Record<GreatView, StringId>>>> = {
  arrive: { swirl: 'greatStorm.arrive.swirl', face: 'greatStorm.arrive.face', friend: 'greatStorm.arrive.friend' },
  gust: 'stormEvent.gust',
  eye: 'greatStorm.eye',
  together: 'greatStorm.together',
  far: 'greatStorm.far',
  shrine: 'greatStorm.shrine',
  lightSent: 'greatStorm.lightSent',
  calmed: { swirl: 'greatStorm.calmed.swirl', face: 'greatStorm.calmed.face', friend: 'greatStorm.calmed.face' },
  drifted: 'greatStorm.drifted',
};

/** The words of a line for `view`: the arrival and the calming name Oblakojed only for a courier who has seen its face. */
export function greatLine(said: GreatSaid, view: GreatView): StringId {
  const line = LINES[said];
  return typeof line === 'string' ? line : line[view];
}

/**
 * What to read aloud between two looks: the arrival (and the eye's line when it is already open)
 * with the gust rule once (`gustTold`), the eye opening, a together burst; on another island where
 * the storm is and its shrine, the light sent, and the shrine again when the eye lets it light once
 * more; and the ending, where a helper of a calmed storm hears the reward card's thanks instead.
 */
export function greatSaid(before: GreatSeen, after: GreatSeen, gustTold: boolean, helped: boolean): GreatSaid[] {
  const gust = after.shown === 'here' && after.stage === 'wisps' && !gustTold && after.wisps.some((wisp) => wisp.gust) ? (['gust'] as const) : [];
  if (after.shown !== before.shown) {
    if (after.shown === 'here') return ['arrive', ...(after.stage === 'eye' ? (['eye'] as const) : gust)];
    if (after.shown === 'elsewhere') return ['far', ...(after.beacon === false ? (['shrine'] as const) : [])];
    if (after.shown === 'calmed') return helped ? [] : ['calmed'];
    return after.shown === 'drifted' ? ['drifted'] : [];
  }
  if (after.shown === 'elsewhere') {
    if (before.beacon === false && after.beacon === true) return ['lightSent'];
    return before.beacon === true && after.beacon === false ? ['shrine'] : [];
  }
  if (after.shown !== 'here') return [];
  if (before.stage === 'wisps' && after.stage === 'eye') return ['eye'];
  if (togetherBurst(before.spots, after.spots)) return ['together'];
  return [...gust];
}
