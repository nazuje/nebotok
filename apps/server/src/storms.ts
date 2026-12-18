import {
  pickStormIsland,
  popWisp,
  startStorm,
  stepStorm,
  stormDelayMs,
  stormEnd,
  stormGround,
  touchWisps,
  type Island,
  type RefusalReason,
  type Rng,
  type StormCourier,
  type StormEnd,
  type StormEvent,
  type StormGround,
  type StormPop,
  type StormsFile,
  type Wisp,
  type WorldMap,
} from '@nebotok/core';
import { StormWisp, type StormState } from './world-state.ts';

/**
 * Storm events (docs/design.md, "Storm events"; docs/protocol.md, "Storms"): when a storm comes,
 * which island it picks, and the storm itself, shown on the world state for everyone. The rules are
 * core's (storm-event.ts); the room hands this desk its couriers each tick, and gives the rewards
 * and sends the messages when a storm ends. The great storm has its own desk (great-storms.ts) and
 * shares the one storm slot through `sky`.
 */

/** How often the room looks for a storm admin.ts asked for. */
export const STORM_REQUEST_CHECK_MS = 2_000;
/** After a storm ends, its rainbow or its drifting away shows this long before the sky is clear again. */
export const STORM_AFTER_MS = 8_000;

/** The phases the state's `storm.phase` shows: '' for no storm. */
export type StormPhase = '' | 'active' | StormEnd;

/**
 * A courier as storms see them, sorted by profile id. `connected` couriers count for when and where
 * a storm comes; connected and `free` ones (on the island, not in a fight or a glide) pop wisps and
 * count for its calm target and gusts. A courier who dropped keeps their seat for a while, but stands
 * beside no gust and raises no target until they are back.
 */
export type StormSeat = StormCourier & { readonly map: string; readonly flags: readonly string[]; readonly connected: boolean; readonly free: boolean };

export type StormEnded = { readonly storm: StormEvent; readonly end: StormEnd };

export type StormDesk = {
  /** Moves the schedule and the storm on to `at`; returns the storm that ended now, if one did. */
  tick(at: number, seats: readonly StormSeat[]): StormEnded | null;
  /** Starts a storm over `island` now, whoever has the story flag: `busy` while a storm or its ending shows. */
  request(island: string, at: number, seats: readonly StormSeat[]): 'started' | 'busy' | 'invalid';
  /** The courier `seat` taps the wisp `wisp`. */
  pop(seat: StormSeat, wisp: number, seats: readonly StormSeat[]): StormPop | RefusalReason;
  /** The storm under way, or null. */
  live(): StormEvent | null;
  /** Whether a storm or its ending shows. */
  showing(): boolean;
};

/**
 * The other storm sharing the sky (the great storm's desk): while it shows, no storm comes or starts
 * here and the time until the next one stands still. When the schedule brings a storm, `scheduled`
 * may take it instead (a hungry day), given the candidate islands; true when it did.
 */
export type SharedSky = {
  showing(): boolean;
  scheduled(where: readonly string[], at: number, seats: readonly StormSeat[]): boolean;
};

export type StormDeskOptions = {
  readonly storms: StormsFile;
  readonly islands: readonly Island[];
  readonly maps: ReadonlyMap<string, WorldMap>;
  /** The storm RNG, made on first use. */
  readonly rng: () => Rng;
  /** The world state's `storm`, which this desk alone writes. */
  readonly shown: StormState;
  /** Told when a storm starts: its island, the couriers there and whether admin.ts asked for it. */
  readonly started: (storm: StormEvent, couriers: number, asked: boolean) => void;
  readonly sky?: SharedSky;
};

/** The couriers who may pop wisps on `map`, in profile id order. */
export const couriersOn = (seats: readonly StormSeat[], map: string): StormCourier[] => seats.filter((seat) => seat.connected && seat.free && seat.map === map).map(({ id, x, y }) => ({ id, x, y }));

/** The islands where a storm may come: some connected courier who heard Bavko's hint stands there. */
function candidates(storms: StormsFile, islands: readonly Island[], seats: readonly StormSeat[]): string[] {
  const maps = new Set(seats.filter((seat) => seat.connected && seat.free && seat.flags.includes(storms.unlockFlag)).map((seat) => seat.map));
  return islands.filter((island) => maps.has(island.map)).map((island) => island.id);
}

/** Copies `wisps` onto the state's wisps, changing only what moved. */
export function showWisps(shown: StormState, wisps: readonly Wisp[]) {
  const ids = new Set(wisps.map((wisp) => String(wisp.id)));
  for (const key of shown.wisps.keys()) if (!ids.has(key)) shown.wisps.delete(key);
  for (const wisp of wisps) {
    const key = String(wisp.id);
    const known = shown.wisps.get(key);
    const entry = known ?? new StormWisp();
    entry.id = wisp.id;
    entry.x = wisp.x;
    entry.y = wisp.y;
    entry.gust = wisp.gust;
    if (!known) shown.wisps.set(key, entry);
  }
}

/** Copies the storm onto the world state, changing only what moved. With no storm the sky is clear. */
function show(shown: StormState, storm: StormEvent | null, phase: StormPhase, at: number) {
  shown.kind = storm ? 'storm' : '';
  shown.island = storm?.island ?? '';
  shown.map = storm?.map ?? '';
  shown.phase = phase;
  shown.calm = storm?.calm ?? 0;
  shown.target = storm?.target ?? 0;
  shown.helpers = Math.min(storm?.helpers.length ?? 0, 255);
  shown.secondsLeft = storm && phase === 'active' ? Math.max(0, Math.ceil((storm.endsAt - at) / 1_000)) : 0;
  showWisps(shown, storm && phase === 'active' ? storm.wisps : []);
}

export function createStormDesk({ storms, islands, maps, rng, shown, started, sky }: StormDeskOptions): StormDesk {
  const grounds = new Map<string, StormGround>();
  let storm: StormEvent | null = null;
  /** The storm that ended and when its ending stops showing, or null. */
  let after: { readonly storm: StormEvent; readonly end: StormEnd; readonly until: number } | null = null;
  /** Play left until the next storm, drawn when someone may first meet one; null until then. */
  let untilNext: number | null = null;
  let lastAt: number | null = null;

  const groundOf = (map: WorldMap): StormGround => {
    const known = grounds.get(map.id);
    if (known) return known;
    const made = stormGround(map);
    grounds.set(map.id, made);
    return made;
  };

  function begin(island: Island, at: number, seats: readonly StormSeat[], asked: boolean): boolean {
    const map = maps.get(island.map);
    if (!map) return false;
    const couriers = couriersOn(seats, map.id);
    storm = startStorm({ storms, island: island.id, ground: groundOf(map), now: at, couriers, rng: rng() });
    untilNext = null;
    show(shown, storm, 'active', at);
    started(storm, couriers.length, asked);
    return true;
  }

  /** The storm under way a moment on: drifted, touched by couriers walking into wisps, and maybe over. */
  function play(live: StormEvent, at: number, seats: readonly StormSeat[]): StormEnded | null {
    const map = maps.get(live.map);
    if (!map) return null;
    const couriers = couriersOn(seats, map.id);
    const stepped = stepStorm(live, { storms, ground: groundOf(map), now: at, couriers, rng: rng() });
    const touched = touchWisps(stepped, storms, couriers).storm;
    const end = stormEnd(touched, at);
    if (end === null) {
      storm = touched;
      show(shown, touched, 'active', at);
      return null;
    }
    storm = null;
    after = { storm: touched, end, until: at + STORM_AFTER_MS };
    show(shown, touched, end, at);
    return { storm: touched, end };
  }

  /** Counts play while someone may meet a storm, and brings one when the drawn time is up. */
  function schedule(at: number, seats: readonly StormSeat[], elapsed: number) {
    const where = candidates(storms, islands, seats);
    if (where.length === 0) return;
    untilNext = (untilNext ?? stormDelayMs(storms, rng())) - elapsed;
    if (untilNext > 0) return;
    if (sky?.scheduled(where, at, seats)) {
      untilNext = null;
      return;
    }
    const id = pickStormIsland(where, rng());
    const island = islands.find((each) => each.id === id);
    if (island) begin(island, at, seats, false);
  }

  return {
    tick(at, seats) {
      const elapsed = lastAt === null ? 0 : Math.max(0, at - lastAt);
      lastAt = at;
      if (storm) return play(storm, at, seats);
      if (after) {
        if (at >= after.until) {
          after = null;
          show(shown, null, '', at);
        }
        return null;
      }
      if (sky?.showing()) return null;
      schedule(at, seats, elapsed);
      return null;
    },
    request(id, at, seats) {
      const island = islands.find((each) => each.id === id);
      if (!island) return 'invalid';
      if (storm || after || sky?.showing()) return 'busy';
      return begin(island, at, seats, true) ? 'started' : 'invalid';
    },
    pop(seat, wisp, seats) {
      if (!storm) return 'notNow';
      if (seat.map !== storm.map) return 'tooFar';
      if (!seat.free) return 'notNow';
      const popped = popWisp(storm, storms, wisp, seat, couriersOn(seats, storm.map));
      if (typeof popped === 'string') return popped;
      storm = popped.storm;
      return popped.pop;
    },
    live: () => storm,
    showing: () => storm !== null || after !== null,
  };
}
