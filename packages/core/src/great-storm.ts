import type { Progress } from './creatures.ts';
import type { GreatStormFile } from './great-storm-content.ts';
import type { Point } from './grid.ts';
import type { Rng } from './rng.ts';
import { calmTarget, popWisp, startStorm, stepStorm, stormReward, touchWisps, type StormCourier, type StormEnd, type StormEvent, type StormGround, type StormPop, type StormReward, type WispRules } from './storm-event.ts';
import type { StoryContent } from './story.ts';

/**
 * The great storm (docs/design.md, "The great storm"; docs/protocol.md, "Storms"): Oblakojed over
 * one island in two stages. Stage `wisps` is an ordinary storm's wisps (storm-event.ts) until the
 * calm meter reaches the stage mark; stage `eye` lights spots on a ring of path tiles around the eye
 * mark, and couriers standing on them calm it. Couriers on other islands light their island's shrine
 * once per stage for a beam of calm (`lightBeacon`). Pure like storm-event.ts: the time, the RNG and
 * the couriers (sorted by id, free and on the island) come in.
 */

/** After a great storm ends, its calming or its drifting away shows this long before the sky is clear again. */
export const GREAT_AFTER_MS = 12_000;

/** The kinds of storm the world state's `storm.kind` and the storm messages name. */
export const STORM_KINDS = ['storm', 'great'] as const;
export type StormKind = (typeof STORM_KINDS)[number];

/** A great storm's stages: the wisps, then the eye. The calming after is its ending, not a stage. */
export const GREAT_STAGES = ['wisps', 'eye'] as const;
export type GreatStage = (typeof GREAT_STAGES)[number];

/** Lit spots are at least this many tiles apart, diagonals too, so two couriers never share one by accident. */
export const EYE_SPOT_GAP = 2;

/**
 * What ringing the storm bell (a dialogue node's `callStorm`) answers: `started` when a great storm
 * starts or is already under way, `busy` while an ordinary storm or its ending shows, `resting`
 * while the last great storm's ending or rest time lasts.
 */
export const STORM_CALL_ANSWERS = ['started', 'busy', 'resting'] as const;
export type StormCallAnswer = (typeof STORM_CALL_ANSWERS)[number];

/** How a courier sees a great storm, by their own flags: a nameless `swirl`, Oblakojed's `face`, or the `friend` it became. */
export const GREAT_VIEWS = ['swirl', 'face', 'friend'] as const;
export type GreatView = (typeof GREAT_VIEWS)[number];

/** A lit spot of the eye: an id unique within its storm, its tile, and whether a courier stands on it now. */
export type EyeSpot = Point & { readonly id: number; readonly held: boolean };

/**
 * A great storm: everything an ordinary storm has (its wisps, calm, target, helpers and end time),
 * and its stage. `target` is the whole calm that ends it: `mark`, the calm at which the eye opens,
 * plus the eye's target. Calm stops at `mark` until the eye is open.
 */
export type GreatStormEvent = StormEvent & {
  readonly kind: 'great';
  readonly stage: GreatStage;
  /** The tile of the eye mark the ring is around. */
  readonly eye: Point;
  /** The stage mark: wispTargets for the couriers there now, frozen at the calm the eye opened at. */
  readonly mark: number;
  /** The lit spots, in the eye stage only. */
  readonly spots: readonly EyeSpot[];
  /** How many spots it has lit, for their ids. */
  readonly lit: number;
  /** When the spots next move, and when held spots next give calm, by the room's clock (eye stage). */
  readonly lookAt: number;
  readonly spotAt: number;
  /** The couriers who stood on a lit spot at the last spot tick: still there at the next, they held it a full `everyMs`. */
  readonly holding: readonly number[];
  /** The islands whose shrine has lit this stage, in the order they lit. */
  readonly beacons: readonly string[];
  /** Every beacon lit so far, both stages. */
  readonly beams: number;
  /** How many times every lit spot was held as they moved. */
  readonly together: number;
  /** Since when no free courier has been on its island, or null while someone is. */
  readonly emptySince: number | null;
};

/** Whether a storm is a great one. */
export function isGreatStorm(storm: StormEvent): storm is GreatStormEvent {
  return 'kind' in storm && storm.kind === 'great';
}

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;
const apart = (a: Point, b: Point): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const joined = (helpers: readonly number[], ids: readonly number[]): readonly number[] => {
  const added = ids.filter((id, at) => !helpers.includes(id) && ids.indexOf(id) === at);
  return added.length === 0 ? helpers : [...helpers, ...added];
};

/** The storm-ground tiles exactly `radius` tiles from `eye` (diagonals too), row by row: where lit spots may glow. */
export function eyeRing(ground: StormGround, eye: Point, radius: number): Point[] {
  const { map } = ground;
  const ring: Point[] = [];
  for (let y = Math.max(0, eye.y - radius); y <= Math.min(map.height - 1, eye.y + radius); y += 1) {
    for (let x = Math.max(0, eye.x - radius); x <= Math.min(map.width - 1, eye.x + radius); x += 1) {
      if (apart({ x, y }, eye) === radius && ground.open.has(y * map.width + x)) ring.push({ x, y });
    }
  }
  return ring;
}

/** The great storm's stage 1 as storm-event.ts reads it: its wisps, and the stage marks as targets. */
export function greatWispRules(great: GreatStormFile): WispRules {
  return { wisps: great.wisps, calm: { wisp: great.calm.wisp, gust: great.calm.gust, targets: great.calm.wispTargets } };
}

/**
 * The stage mark and the whole target with `couriers` on the island (1, 2, … and the last for more),
 * or, once the eye has opened at `opened`, that mark and the eye's target on top of it.
 */
export function greatTargets(great: GreatStormFile, couriers: number, opened: number | null = null): { readonly mark: number; readonly target: number } {
  const mark = opened ?? calmTarget(greatWispRules(great), couriers);
  return { mark, target: mark + calmTarget({ calm: { wisp: great.calm.wisp, gust: great.calm.gust, targets: great.calm.eyeTargets } }, couriers) };
}

/** How many spots the eye lights for `couriers` on the island: one each, at least one, at most `eye.spots`. */
export function eyeSpotCount(great: GreatStormFile, couriers: number): number {
  return Math.min(Math.max(couriers, 1), great.eye.spots);
}

/** `tiles` in an order the RNG draws (Fisher and Yates). */
function shuffled(tiles: readonly Point[], rng: Rng): Point[] {
  const order = [...tiles];
  for (let at = order.length - 1; at > 0; at -= 1) {
    const other = rng.int(0, at);
    const tile = order[at] as Point;
    order[at] = order[other] as Point;
    order[other] = tile;
  }
  return order;
}

/** Each spot with `held` true while some courier stands on it. Unchanged spots stay the same objects. */
function withHeld(spots: readonly EyeSpot[], couriers: readonly StormCourier[]): readonly EyeSpot[] {
  let changed = false;
  const next = spots.map((spot) => {
    const held = couriers.some((courier) => same(courier, spot));
    if (held === spot.held) return spot;
    changed = true;
    return { ...spot, held };
  });
  return changed ? next : spots;
}

/**
 * New lit spots on the ring: `count` distinct tiles at least EYE_SPOT_GAP apart, drawn by the RNG,
 * none where the last spots were while the ring has room, fewer only when the ring cannot fit them.
 */
function lightSpots(storm: GreatStormEvent, great: GreatStormFile, ground: StormGround, count: number, rng: Rng): { readonly spots: readonly EyeSpot[]; readonly lit: number } {
  const order = shuffled(eyeRing(ground, storm.eye, great.ringRadius), rng);
  const fresh = order.filter((tile) => !storm.spots.some((spot) => same(spot, tile)));
  const chosen: Point[] = [];
  for (const pool of [fresh, order]) {
    for (const tile of pool) {
      if (chosen.length < count && chosen.every((other) => apart(other, tile) >= EYE_SPOT_GAP)) chosen.push(tile);
    }
  }
  const spots = chosen.map((tile, at): EyeSpot => ({ id: ((storm.lit + at) % 0xffff) + 1, x: tile.x, y: tile.y, held: false }));
  return { spots, lit: storm.lit + spots.length };
}

export type GreatStormStart = {
  readonly great: GreatStormFile;
  readonly island: string;
  /** The storm ground of the island's map, which has the eye mark. */
  readonly ground: StormGround;
  readonly now: number;
  /** The free couriers on the island, sorted by id. */
  readonly couriers: readonly StormCourier[];
  readonly rng: Rng;
};

/** A new great storm over `island`, in stage `wisps`, its wisps already out near the couriers there. Throws when the map lacks the eye mark (content:validate checks it). */
export function startGreatStorm({ great, island, ground, now, couriers, rng }: GreatStormStart): GreatStormEvent {
  const eye = ground.map.marks[great.eyeMark];
  if (!eye) throw new Error(`map "${ground.map.id}" has no mark "${great.eyeMark}" for the great storm's eye`);
  const storm = startStorm({ storms: { ...greatWispRules(great), lastsSeconds: great.lastsSeconds }, island, ground, now, couriers, rng });
  const { mark, target } = greatTargets(great, couriers.length);
  return { ...storm, target, kind: 'great', stage: 'wisps', eye, mark, spots: [], lit: 0, lookAt: 0, spotAt: 0, holding: [], beacons: [], beams: 0, together: 0, emptySince: couriers.length > 0 ? null : now };
}

export type GreatStormStep = { readonly great: GreatStormFile; readonly ground: StormGround; readonly now: number; readonly couriers: readonly StormCourier[]; readonly rng: Rng };

/** Stage 1 a moment on: the wisps step and are touched as in an ordinary storm, with calm stopping at the mark (and never falling when the mark does). */
function stepWisps(storm: GreatStormEvent, { great, ground, now, couriers, rng }: GreatStormStep): GreatStormEvent {
  const { mark, target } = greatTargets(great, couriers.length);
  const rules = greatWispRules(great);
  const stepped = stepStorm({ ...storm, target: mark }, { storms: rules, ground, now, couriers, rng });
  const touched = touchWisps(stepped, rules, couriers).storm;
  return { ...storm, mark, target, calm: Math.max(storm.calm, touched.calm), wisps: touched.wisps, spawned: touched.spawned, driftAt: touched.driftAt, helpers: touched.helpers };
}

/** The eye opens: the last wisps puff away, the mark freezes where the calm is, and the first spots light. */
function openEye(storm: GreatStormEvent, { great, ground, now, couriers, rng }: GreatStormStep): GreatStormEvent {
  const { mark, target } = greatTargets(great, couriers.length, storm.calm);
  const opened: GreatStormEvent = { ...storm, stage: 'eye', mark, target, wisps: [], beacons: [], holding: [], lookAt: now + great.eye.lookMs, spotAt: now + great.eye.everyMs };
  const { spots, lit } = lightSpots(opened, great, ground, eyeSpotCount(great, couriers.length), rng);
  return { ...opened, spots: withHeld(spots, couriers), lit };
}

/**
 * The eye a moment on: every `everyMs` each held spot gives `calm.spot`, and a courier still on a
 * lit spot since the last such tick is a helper; every `lookMs`, when two or more spots are lit and
 * all are held, `calm.together` and its holders help, then the spots move.
 */
function stepEye(storm: GreatStormEvent, { great, ground, now, couriers, rng }: GreatStormStep): GreatStormEvent {
  const { target } = greatTargets(great, couriers.length, storm.mark);
  let next: GreatStormEvent = { ...storm, target, spots: withHeld(storm.spots, couriers) };
  const onSpots = () => couriers.filter((courier) => next.spots.some((spot) => same(spot, courier))).map((courier) => courier.id);
  if (now >= next.spotAt) {
    const held = next.spots.filter((spot) => spot.held).length;
    const on = onSpots();
    next = {
      ...next,
      calm: Math.min(target, next.calm + held * great.calm.spot),
      helpers: joined(next.helpers, on.filter((id) => next.holding.includes(id))),
      holding: on,
      spotAt: now + great.eye.everyMs,
    };
  }
  if (now >= next.lookAt) {
    if (next.spots.length >= 2 && next.spots.every((spot) => spot.held)) {
      next = { ...next, calm: Math.min(target, next.calm + great.calm.together), helpers: joined(next.helpers, onSpots()), together: next.together + 1 };
    }
    const { spots, lit } = lightSpots(next, great, ground, eyeSpotCount(great, couriers.length), rng);
    next = { ...next, spots: withHeld(spots, couriers), lit, holding: [], lookAt: now + great.eye.lookMs };
  }
  return next;
}

/**
 * The great storm a moment on. Its targets follow the free couriers on the island. In stage
 * `wisps` the wisps drift, top up and pop when walked into (storm-event.ts); once the calm reaches
 * the mark the eye opens (stage `eye`, wisps cleared, shrines may light again). In the eye the spots
 * give calm and move (`stepEye`). It notes when its island has emptied, for `greatStormEnd`.
 */
export function stepGreatStorm(storm: GreatStormEvent, step: GreatStormStep): GreatStormEvent {
  const emptySince = step.couriers.length > 0 ? null : (storm.emptySince ?? step.now);
  let next: GreatStormEvent = emptySince === storm.emptySince ? storm : { ...storm, emptySince };
  if (next.stage === 'wisps') next = stepWisps(next, step);
  if (next.stage === 'wisps') return next.calm >= next.mark ? openEye(next, step) : next;
  return stepEye(next, step);
}

/**
 * A courier taps the wisp `id` in stage 1, as `popWisp` with the calm stopping at the mark. `notNow`
 * in the eye stage, which has no wisps.
 */
export function popGreatWisp(storm: GreatStormEvent, great: GreatStormFile, id: number, popper: StormCourier, couriers: readonly StormCourier[]): { readonly storm: GreatStormEvent; readonly pop: StormPop } | 'invalid' | 'tooFar' | 'notNow' {
  if (storm.stage === 'eye') return 'notNow';
  const popped = popWisp({ ...storm, target: storm.mark }, greatWispRules(great), id, popper, couriers);
  if (typeof popped === 'string') return popped;
  return { storm: { ...storm, calm: Math.max(storm.calm, popped.storm.calm), helpers: popped.storm.helpers, wisps: popped.storm.wisps }, pop: popped.pop };
}

/**
 * The shrine of `island` lights for `courier`, the first free courier to step onto it or next to it
 * (the server tracks the steps: one already there as the storm or the eye starts must step away and
 * back): a beam adds `calm.beacon` up to the mark in stage 1 or the target in the eye, and the
 * courier is a helper.
 * Null for the storm's own island or a shrine already lit this stage.
 */
export function lightBeacon(storm: GreatStormEvent, great: GreatStormFile, island: string, courier: number): GreatStormEvent | null {
  if (island === storm.island || storm.beacons.includes(island)) return null;
  const cap = storm.stage === 'wisps' ? storm.mark : storm.target;
  return { ...storm, calm: Math.max(storm.calm, Math.min(cap, storm.calm + great.calm.beacon)), beacons: [...storm.beacons, island], beams: storm.beams + 1, helpers: joined(storm.helpers, [courier]) };
}

/**
 * Whether the great storm is over at `now`: `calmed` once the eye's meter is full; `drifted` once
 * `lastsSeconds` are up, or after `emptySeconds` with no free courier on its island.
 */
export function greatStormEnd(storm: GreatStormEvent, great: GreatStormFile, now: number): StormEnd | null {
  if (storm.stage === 'eye' && storm.calm >= storm.target) return 'calmed';
  if (now >= storm.endsAt) return 'drifted';
  return storm.emptySince !== null && now - storm.emptySince >= great.emptySeconds * 1_000 ? 'drifted' : null;
}

/** Gives a helper great-storm.json's rewards, as `stormReward` gives storms.json's. */
export function greatStormReward(progress: Progress, great: GreatStormFile, content: StoryContent): { readonly progress: Progress; readonly reward: StormReward } {
  return stormReward(progress, great, content);
}

/** Until when a courier's bell gets `resting` after a great storm that ended `end` at `at`. */
export function greatRestUntil(great: GreatStormFile, end: StormEnd, at: number): number {
  return at + great.restMinutes[end] * 60_000;
}

/** Where a storm is: none, `active` in the sky, or `ending` (its rainbow or drift still shows). */
export type SkyPhase = 'none' | 'active' | 'ending';

/** The sky when a courier rings the bell: the great storm's phase, the ordinary storm's, and the rest time. */
export type StormSky = { readonly great: SkyPhase; readonly storm: SkyPhase; readonly restUntil: number | null };

/**
 * What the bell answers at `now` (STORM_CALL_ANSWERS). `busy` only while an ordinary storm is in the
 * sky, never during its ending, when a child sees no storm left to help with. `started` with no
 * great storm means the caller starts one now, or as soon as an ordinary storm's ending is over.
 */
export function stormCallAnswer(sky: StormSky, now: number): StormCallAnswer {
  if (sky.great === 'active') return 'started';
  if (sky.storm === 'active') return 'busy';
  return sky.great === 'ending' || (sky.restUntil !== null && now < sky.restUntil) ? 'resting' : 'started';
}

/** Whether the `nth` storm the schedule brings (counted from 1) is a hungry day's great storm instead, by `everyNthStorm`. */
export function isHungryDay(great: GreatStormFile, nth: number): boolean {
  return great.everyNthStorm > 0 && nth > 0 && nth % great.everyNthStorm === 0;
}

/** How a courier with `flags` sees a great storm (GREAT_VIEWS). */
export function greatView(great: GreatStormFile, flags: readonly string[]): GreatView {
  if (flags.includes(great.friendFlag)) return 'friend';
  return flags.includes(great.faceFlag) ? 'face' : 'swirl';
}
