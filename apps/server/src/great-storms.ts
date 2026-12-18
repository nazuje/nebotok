import {
  GREAT_AFTER_MS,
  currentStep,
  greatRestUntil,
  greatStormEnd,
  isHungryDay,
  lightBeacon,
  popGreatWisp,
  shrineAt,
  startGreatStorm,
  stepGreatStorm,
  stormCallAnswer,
  stormGround,
  type EyeSpot,
  type GreatStormEvent,
  type GreatStormFile,
  type Island,
  type Progress,
  type RefusalReason,
  type Rng,
  type SkyPhase,
  type StormCallAnswer,
  type StormEnd,
  type StormGround,
  type StormPop,
  type StoryContent,
  type WorldMap,
} from '@nebotok/core';
import { couriersOn, showWisps, type StormPhase, type StormSeat } from './storms.ts';
import { StormBeacon, StormSpot, type StormState } from './world-state.ts';

/**
 * The great storm (docs/design.md, "The great storm"; docs/protocol.md, "The great storm"): Oblakojed
 * over great-storm.json's island, called by a courier's storm bell, asked for by admin.ts or brought
 * by the schedule on a hungry day. The rules are core's (great-storm.ts); like storms.ts, the room
 * hands this desk its couriers each tick and gives the rewards when it ends. It shares the one storm
 * slot with the ordinary desk: neither starts while the other's storm or ending shows.
 */

/** How a great storm started, for the log: admin.ts asked, a courier rang the bell, or a hungry day. */
export type GreatStart = 'asked' | 'called' | 'scheduled';

export type GreatStormEnded = { readonly storm: GreatStormEvent; readonly end: StormEnd };

export type GreatStormDesk = {
  /** Moves the great storm on to `at`, lighting shrines couriers step onto; returns it when it ended now. */
  tick(at: number, seats: readonly StormSeat[]): GreatStormEnded | null;
  /** Starts the great storm now for admin.ts, whatever the rest time: `busy` while any storm or its ending shows. */
  request(island: string, at: number, seats: readonly StormSeat[]): 'started' | 'busy' | 'invalid';
  /**
   * A courier rings the storm bell: starts the great storm when the sky and its rest allow (core
   * `stormCallAnswer`). During an ordinary storm's ending it answers `started` and starts once that ending is over.
   */
  call(at: number, seats: readonly StormSeat[]): StormCallAnswer;
  /** The schedule brings a storm, with these candidate islands: true when it is a hungry day's great storm instead, started now. */
  scheduled(where: readonly string[], at: number, seats: readonly StormSeat[]): boolean;
  /** The courier `seat` taps the wisp `wisp` in stage 1. */
  pop(seat: StormSeat, wisp: number, seats: readonly StormSeat[]): StormPop | RefusalReason;
  /** The great storm under way, or null. */
  live(): GreatStormEvent | null;
  /** Whether the great storm or its ending shows, or a bell is waiting for an ordinary storm's ending to start it. */
  showing(): boolean;
  /** How many great storms have begun since the server started, so island-views.ts can tell one storm's beacons from the next's. */
  begun(): number;
};

export type GreatStormDeskOptions = {
  readonly great: GreatStormFile;
  readonly islands: readonly Island[];
  readonly maps: ReadonlyMap<string, WorldMap>;
  /** storms.json's flag: a hungry day needs a courier on the great storm's island who has it and `friendFlag`. */
  readonly unlockFlag: string;
  /** The storm RNG, made on first use. */
  readonly rng: () => Rng;
  /** The world state's `storm`, which this desk writes while its storm shows. */
  readonly shown: StormState;
  /** The ordinary storm: `active` in the sky, `ending` while its ending shows, or `none`. */
  readonly ordinary: () => SkyPhase;
  /** Told when it starts, how, and the couriers on its island. */
  readonly started: (storm: GreatStormEvent, couriers: number, how: GreatStart) => void;
  /** Told when the eye opens. */
  readonly staged: (storm: GreatStormEvent, couriers: number) => void;
  /** Told when the courier `playerId` lights the shrine of `island`. */
  readonly lit: (storm: GreatStormEvent, island: string, playerId: number) => void;
};

/**
 * Whether a courier with `progress` may ring `npc`'s storm bell: at a `helpStorm` step that `npc`
 * calls, or past the chapter with `friendFlag`. Content already guards every way to a bell this way
 * (core `storyProblems`); the room checks again so no talk ever starts a storm for anyone else.
 */
export function mayRingBell(progress: Progress, npc: string, great: GreatStormFile, content: StoryContent): boolean {
  if (progress.story.flags.includes(great.friendFlag)) return true;
  return [...content.quests.values()].some((quest) => {
    const at = currentStep(progress.story, quest);
    return at?.step.kind === 'helpStorm' && at.step.caller === npc;
  });
}

/** Copies the lit spots onto the state's spots, changing only what moved. */
function showSpots(shown: StormState, spots: readonly EyeSpot[]) {
  const ids = new Set(spots.map((spot) => String(spot.id)));
  for (const key of shown.spots.keys()) if (!ids.has(key)) shown.spots.delete(key);
  for (const spot of spots) {
    const key = String(spot.id);
    const known = shown.spots.get(key);
    const entry = known ?? new StormSpot();
    entry.id = spot.id;
    entry.x = spot.x;
    entry.y = spot.y;
    entry.held = spot.held;
    if (!known) shown.spots.set(key, entry);
  }
}

/**
 * One beacon for every island but the storm's while the great storm shows, none otherwise. Entries
 * stay the same objects for the whole storm, so island-views.ts adds each to its island's views once.
 */
function showBeacons(shown: StormState, storm: GreatStormEvent | null, islands: readonly Island[]) {
  const wanted = storm ? islands.filter((island) => island.id !== storm.island) : [];
  const ids = new Set(wanted.map((island) => island.id));
  for (const key of shown.beacons.keys()) if (!ids.has(key)) shown.beacons.delete(key);
  for (const { id } of wanted) {
    const known = shown.beacons.get(id);
    const entry = known ?? new StormBeacon();
    entry.island = id;
    entry.lit = storm?.beacons.includes(id) ?? false;
    if (!known) shown.beacons.set(id, entry);
  }
}

/** Copies the great storm onto the world state. Wisps show in stage 1 and lit spots in the eye, while it is active. With no storm the sky is clear. */
function show(shown: StormState, storm: GreatStormEvent | null, phase: StormPhase, at: number, islands: readonly Island[]) {
  const active = storm !== null && phase === 'active';
  shown.kind = storm ? 'great' : '';
  shown.island = storm?.island ?? '';
  shown.map = storm?.map ?? '';
  shown.phase = phase;
  shown.calm = storm?.calm ?? 0;
  shown.target = storm?.target ?? 0;
  shown.stage = storm?.stage ?? '';
  shown.mark = storm?.mark ?? 0;
  shown.helpers = Math.min(storm?.helpers.length ?? 0, 255);
  shown.beams = Math.min(storm?.beams ?? 0, 255);
  shown.secondsLeft = active ? Math.max(0, Math.ceil((storm.endsAt - at) / 1_000)) : 0;
  showWisps(shown, active && storm.stage === 'wisps' ? storm.wisps : []);
  showSpots(shown, active && storm.stage === 'eye' ? storm.spots : []);
  showBeacons(shown, storm, islands);
}

export function createGreatStormDesk(options: GreatStormDeskOptions): GreatStormDesk {
  const { great, islands, maps, unlockFlag, rng, shown, ordinary, started, staged, lit } = options;
  const island = islands.find((each) => each.id === great.island);
  const islandOfMap = new Map(islands.map((each) => [each.map, each.id]));
  let ground: StormGround | null = null;
  let storm: GreatStormEvent | null = null;
  /** The storm that ended and when its ending stops showing, or null. */
  let after: { readonly until: number } | null = null;
  /** Until when a courier's bell is answered `resting`, or null before the first great storm ends. */
  let restUntil: number | null = null;
  /** The storms the schedule has brought since the server started, for hungry days. */
  let scheduledCount = 0;
  /** A bell answered `started` while an ordinary storm's ending showed, and the great storm waits for that ending to be over. */
  let called = false;
  let begunCount = 0;
  /**
   * For this storm, by profile id: whether each courier stood by a shrine of an island other than
   * the storm's when the storm began, or when last seen free since. Only a step from false to true
   * lights a shrine, so a courier parked there as the storm starts or the eye opens, or who comes
   * back to the room standing there, earns no beam until they step away and back.
   */
  let byShrine = new Map<number, boolean>();

  const mapOfIsland = (): WorldMap | undefined => (island ? maps.get(island.map) : undefined);
  const resting = (at: number): boolean => restUntil !== null && at < restUntil;

  function begin(at: number, seats: readonly StormSeat[], how: GreatStart): boolean {
    const map = mapOfIsland();
    if (!island || !map) return false;
    ground ??= stormGround(map);
    const couriers = couriersOn(seats, map.id);
    storm = startGreatStorm({ great, island: island.id, ground, now: at, couriers, rng: rng() });
    begunCount += 1;
    byShrine = new Map(seats.map((seat) => [seat.id, nearShrine(seat, map.id)]));
    show(shown, storm, 'active', at, islands);
    started(storm, couriers.length, how);
    return true;
  }

  /** Whether `seat` stands on or next to the shrine of an island whose map is not `stormMap`. */
  function nearShrine(seat: StormSeat, stormMap: string): boolean {
    const map = maps.get(seat.map);
    return seat.map !== stormMap && islandOfMap.has(seat.map) && map !== undefined && shrineAt(map, seat) !== null;
  }

  /** Notes where each connected, free courier stands now, and returns those who stepped by a shrine since last seen. */
  function arrivals(stormMap: string, seats: readonly StormSeat[]): ReadonlySet<number> {
    const arrived = new Set<number>();
    for (const seat of seats) {
      if (!seat.connected || !seat.free) continue;
      const near = nearShrine(seat, stormMap);
      if (near && byShrine.get(seat.id) === false) arrived.add(seat.id);
      byShrine.set(seat.id, near);
    }
    return arrived;
  }

  /** Lights the shrine of each other island for the first courier who stepped by it this tick, in profile id order. */
  function lightShrines(live: GreatStormEvent, seats: readonly StormSeat[]): GreatStormEvent {
    const arrived = arrivals(live.map, seats);
    let next = live;
    for (const seat of seats) {
      const id = islandOfMap.get(seat.map);
      if (!arrived.has(seat.id) || id === undefined) continue;
      const lighted = lightBeacon(next, great, id, seat.id);
      if (!lighted) continue;
      next = lighted;
      lit(next, id, seat.id);
    }
    return next;
  }

  /** The great storm a moment on: stepped, shrines lit, and maybe over. */
  function play(live: GreatStormEvent, at: number, seats: readonly StormSeat[]): GreatStormEnded | null {
    const map = maps.get(live.map);
    if (!map || !ground) return null;
    const couriers = couriersOn(seats, map.id);
    const stepped = stepGreatStorm(live, { great, ground, now: at, couriers, rng: rng() });
    if (stepped.stage !== live.stage) staged(stepped, couriers.length);
    const next = lightShrines(stepped, seats);
    const end = greatStormEnd(next, great, at);
    if (end === null) {
      storm = next;
      show(shown, next, 'active', at, islands);
      return null;
    }
    storm = null;
    after = { until: at + GREAT_AFTER_MS };
    restUntil = greatRestUntil(great, end, at);
    show(shown, next, end, at, islands);
    return { storm: next, end };
  }

  return {
    tick(at, seats) {
      if (storm) return play(storm, at, seats);
      if (after && at >= after.until) {
        after = null;
        show(shown, null, '', at, islands);
      }
      if (called && ordinary() === 'none') {
        called = false;
        begin(at, seats, 'called');
      }
      return null;
    },
    request(id, at, seats) {
      if (id !== great.island) return 'invalid';
      if (storm || after || called || ordinary() !== 'none') return 'busy';
      return begin(at, seats, 'asked') ? 'started' : 'invalid';
    },
    call(at, seats) {
      const sky = ordinary();
      const answer = stormCallAnswer({ great: storm ? 'active' : after ? 'ending' : 'none', storm: sky, restUntil }, at);
      if (answer !== 'started' || storm) return answer;
      // The ordinary desk clears the shared state when its ending is over, so starting now would be wiped.
      if (sky === 'ending') {
        called = true;
        return answer;
      }
      return begin(at, seats, 'called') ? answer : 'busy';
    },
    scheduled(where, at, seats) {
      scheduledCount += 1;
      const map = mapOfIsland();
      if (!map || !isHungryDay(great, scheduledCount) || !where.includes(great.island) || resting(at)) return false;
      const friend = seats.some((seat) => seat.connected && seat.free && seat.map === map.id && seat.flags.includes(unlockFlag) && seat.flags.includes(great.friendFlag));
      return friend && begin(at, seats, 'scheduled');
    },
    pop(seat, wisp, seats) {
      if (!storm) return 'notNow';
      if (seat.map !== storm.map) return 'tooFar';
      if (!seat.free) return 'notNow';
      const popped = popGreatWisp(storm, great, wisp, seat, couriersOn(seats, storm.map));
      if (typeof popped === 'string') return popped;
      storm = popped.storm;
      return popped.pop;
    },
    live: () => storm,
    showing: () => storm !== null || after !== null || called,
    begun: () => begunCount,
  };
}
