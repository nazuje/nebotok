import { GreatStormFile, greatView, type GreatStage, type GreatView, type PictureId, type Point, type Quest, type StringId, type WorldMap } from '@nebotok/core';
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

/** `part` of `whole` in whole percent, 0 to 100; 0 of nothing. */
const share = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.max(0, Math.round((part / whole) * 100))) : 0);

/**
 * How full the meter's bar is, in percent: each stage fills it from empty on its own, the wisps up
 * to the mark where the eye opens, then the eye from the mark to the target, so the long eye stage
 * moves the bar as much as the wisps did.
 */
export function greatMeter(storm: Pick<GreatFacts, 'calm' | 'mark' | 'target' | 'stage'>): number {
  const mark = Math.min(storm.mark, storm.target);
  return storm.stage === 'eye' ? share(storm.calm - mark, storm.target - mark) : share(storm.calm, mark);
}

const steps = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** A courier on your island by its stable id (the room's session id) and the tile the server last gave. */
export type Courier = { readonly id: string; readonly tile: Point };

/** Who else is on the island, for telling which lit spots are taken: your own id, and every other courier. */
export type Sharing = { readonly self: string | null; readonly others: readonly Courier[] };

const ALONE: Sharing = { self: null, others: [] };

/**
 * Whether a lit spot is taken by someone else for a courier on `from`: another courier stands on
 * it, or it is held while you are not on it. Two on one spot keep it for the lower id, so exactly
 * one of them is sent on, and the same one on both pages.
 */
function takenFrom(spot: ShownSpot, from: Point, sharing: Sharing): boolean {
  const there = sharing.others.filter((other) => other.tile.x === spot.x && other.tile.y === spot.y);
  if (steps(spot, from) !== 0) return there.length > 0 || spot.held;
  const self = sharing.self;
  return there.length > 0 && (self === null || there.some((other) => other.id < self));
}

/**
 * The lit spot to walk to: the nearest one not taken by someone else (`takenFrom`), which is the
 * one you stand on while you keep it; when every spot is taken, the nearest one. The lower id on a
 * tie. Null with no spots or no courier.
 */
export function nearestSpot(spots: readonly ShownSpot[], from: Point | null, sharing: Sharing = ALONE): ShownSpot | null {
  if (!from) return null;
  const nearest = (among: readonly ShownSpot[]) => among.toSorted((a, b) => steps(a, from) - steps(b, from) || a.id - b.id)[0] ?? null;
  return nearest(spots.filter((spot) => !takenFrom(spot, from, sharing))) ?? nearest(spots);
}

/** The wisp nearest to `from`, the lower id on a tie; null with none. */
export function nearestWisp(wisps: readonly ShownWisp[], from: Point): ShownWisp | null {
  return wisps.toSorted((a, b) => steps(a, from) - steps(b, from) || a.id - b.id)[0] ?? null;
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

/** Where the compass points over the storm's island: the nearest wisp, or in the eye the lit spot to walk to; the eye mark between them. */
function compassHere(storm: GreatFacts, standing: { readonly map: WorldMap; readonly tile: Point }, sharing: Sharing): Point | null {
  const target = storm.stage === 'eye' ? nearestSpot(storm.spots, standing.tile, sharing) : nearestWisp(storm.wisps, standing.tile);
  const tile = target ?? standing.map.marks[GREAT.eyeMark] ?? null;
  return tile ? { x: tile.x, y: tile.y } : null;
}

/**
 * The compass while a great storm is on: over its island, the nearest wisp, then in the eye the lit
 * spot to walk to (`nearestSpot`), never the story's goal, which is the bell you already rang; on
 * another island, its glowing shrine until its light has gone, then the glide spot to the storm.
 * Null leaves the compass to the story.
 */
export function greatCompass(storm: GreatFacts | null, shown: StormShown, standing: { readonly map: WorldMap; readonly tile: Point } | null, sharing: Sharing = ALONE): GreatCompass | null {
  if (!storm || !standing) return null;
  if (shown === 'here') {
    const tile = compassHere(storm, standing, sharing);
    return tile ? { tile, island: null } : null;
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

/** The characters whose storm bell a `helpStorm` step rings (`quests.ts` marks them for turn-in at that step). */
export function stormCallers(quests: Iterable<Quest>): ReadonlySet<string> {
  return new Set([...quests].flatMap((quest) => quest.steps.flatMap((step) => (step.kind === 'helpStorm' ? [step.caller] : []))));
}

/** How long quest news waits after the storm comes over your island, while Oblakojed drifts in. */
export const ARRIVAL_HOLD_MS = 3_000;
/** How long quest news waits after the storm over your island is calmed, so its thanks and rewards come first. */
export const CALMING_HOLD_MS = 5_000;

/** Whether quest news waits now: since the storm came over your island (`here`), or was calmed there (`calmed`), in ms, null for never. */
export function questsHeld(since: { readonly here: number | null; readonly calmed: number | null }, now: number): boolean {
  const within = (at: number | null, ms: number) => at !== null && now >= at && now - at < ms;
  return within(since.here, ARRIVAL_HOLD_MS) || within(since.calmed, CALMING_HOLD_MS);
}

/** A rectangle on the screen, in the camera's pixels. */
export type ScreenBox = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

/**
 * How far along one axis to move the view from centred on your courier so your courier and a point
 * `apart` from it both sit between `low` and `high` of a view `size` long: the least move that does,
 * 0 when they already do, null when no move can.
 */
function shiftAxis(size: number, apart: number, low: number, high: number): number | null {
  const half = size / 2;
  const least = Math.ceil(Math.max(half - high, half + apart - high));
  const most = Math.floor(Math.min(half - low, half + apart - low));
  return least > most ? null : Math.min(Math.max(0, least), most);
}

/**
 * How far to move the camera from your courier, in world pixels, so the lit spot `apart` from your
 * courier (the spot minus the courier) is inside `box` of a view `size`, with your courier still in
 * it. None when the spot is too far for both to fit: the edge arrow points the way then.
 */
export function nudgeToward(apart: Point, size: { readonly width: number; readonly height: number }, box: ScreenBox): Point {
  const x = shiftAxis(size.width, apart.x, box.left, box.right);
  const y = shiftAxis(size.height, apart.y, box.top, box.bottom);
  return x === null || y === null ? { x: 0, y: 0 } : { x, y };
}

/** An arrow at the screen's edge: where it sits, in the camera's pixels, and its angle in degrees (0 pointing right, 90 down). */
export type EdgeArrow = { readonly x: number; readonly y: number; readonly angle: number };

/** The share of a step `d` from `from` that reaches `low` or `high` along one axis; endless with no step. */
const edgeReach = (d: number, low: number, high: number, from: number) => (d === 0 ? Infinity : ((d > 0 ? high : low) - from) / d);

/** The arrow on the edge of `box`, on the line from its middle to `at`, pointing at `at` while it is outside the box; null inside it. */
export function edgeArrow(at: Point, box: ScreenBox): EdgeArrow | null {
  if (box.right <= box.left || box.bottom <= box.top) return null;
  if (at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom) return null;
  const middle = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const dx = at.x - middle.x;
  const dy = at.y - middle.y;
  const t = Math.min(edgeReach(dx, box.left, box.right, middle.x), edgeReach(dy, box.top, box.bottom, middle.y));
  return { x: Math.round(middle.x + dx * t), y: Math.round(middle.y + dy * t), angle: Math.round((Math.atan2(dy, dx) * 180) / Math.PI) };
}
