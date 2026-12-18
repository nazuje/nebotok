import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GREAT_AFTER_MS,
  GreatStormFile,
  WorldSettings,
  createRng,
  emptyProgress,
  eyeRing,
  eyeSpotCount,
  greatRestUntil,
  greatStormEnd,
  greatStormProblems,
  greatStormReward,
  greatTargets,
  greatView,
  isGreatStorm,
  isHungryDay,
  itemCount,
  lightBeacon,
  mapFromRows,
  newCreature,
  popGreatWisp,
  readTiledMap,
  startGreatStorm,
  stepGreatStorm,
  stormBellFlags,
  stormCallAnswer,
  stormGround,
  type GreatStormEvent,
  type Point,
  type StormCourier,
  type WorldMap,
} from '../../src/index.ts';
import { battleContent } from '../support/battle-content.ts';
import { storyContent } from '../support/story-content.ts';

const json = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../../content/${path}`, import.meta.url), 'utf8'));
const live = GreatStormFile.parse(json('great-storm.json'));
const great = GreatStormFile.parse({
  ...live,
  wisps: { count: 4, gustEvery: 2, driftMs: 1_000, reach: 6 },
  calm: { ...live.calm, beacon: 4, wispTargets: [4, 6, 8], eyeTargets: [10, 30, 40] },
});
const islands = WorldSettings.parse(json('world.json')).islands;
const liveMaps = islands.map((island) => {
  const read = readTiledMap(island.map, json(`maps/${island.map}.tmj`));
  if (!read.ok) throw new Error(read.problems.join('\n'));
  return read.map;
});

// 15 by 15 and open, with three blocked tiles on the eye's ring (y = 4) and the eye in the middle.
const rows = Array.from({ length: 15 }, (_, y) => (y === 4 ? '.....###.......' : '...............'));
const map: WorldMap = { ...mapFromRows('isle', rows), marks: { [live.eyeMark]: { x: 7, y: 7 } } };
const ground = stormGround(map);
const EYE: Point = { x: 7, y: 7 };
const couriers = (count: number): StormCourier[] => Array.from({ length: count }, (_, at) => ({ id: at + 1, x: at, y: 0 }));
const tileOf = ({ x, y }: Point): Point => ({ x, y });
const apart = (a: Point, b: Point) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const key = (tile: Point) => `${tile.x},${tile.y}`;

const begin = (on: readonly StormCourier[], seed = 7): GreatStormEvent => startGreatStorm({ great, island: 'isle', ground, now: 1_000, couriers: on, rng: createRng(seed) });

/** A great storm whose eye opened at 2 000 ms for `on`, with its spots lit. */
function opened(on: readonly StormCourier[], seed = 7): GreatStormEvent {
  const storm = begin(on, seed);
  const eye = stepGreatStorm({ ...storm, calm: storm.mark }, { great, ground, now: 2_000, couriers: on, rng: createRng(seed + 1) });
  if (eye.stage !== 'eye') throw new Error('the eye did not open');
  return eye;
}

/** Couriers standing on the storm's spots, one each in order, then the rest at the map's corner. */
const onSpots = (storm: GreatStormEvent, count: number): StormCourier[] => Array.from({ length: count }, (_, at) => ({ id: at + 1, ...tileOf(storm.spots[at] ?? { x: 0, y: 14 - at }) }));

describe('great-storm.json', () => {
  it('reads the real file and links its island, eye mark, flags and items', () => {
    expect(live).toMatchObject({ island: 'post-island', eyeMark: 'great-storm-eye', lastsSeconds: 600, emptySeconds: 90, restMinutes: { calmed: 10, drifted: 2 }, everyNthStorm: 5 });
    const links = { flags: storyContent.flags, items: storyContent.items, islands, maps: liveMaps, bells: stormBellFlags(storyContent) };
    expect(greatStormProblems(live, links)).toEqual([]);
    expect(greatStormProblems({ ...live, island: 'nowhere' }, links)).toEqual(['great-storm.json: island "nowhere" is not in world.json']);
    expect(greatStormProblems({ ...live, eyeMark: 'lookout-nope' }, links)).toEqual(['great-storm.json: eyeMark "lookout-nope" is not on the "marks" layer of maps/post-island.tmj']);
    // The fourth: Vetrinka's bell after the chapter checks the real friend flag, not "nope-too".
    expect(greatStormProblems({ ...live, faceFlag: 'nope', friendFlag: 'nope-too', rewards: { items: [{ item: 'nothing', count: 1 }], xp: 0 } }, links)).toHaveLength(4);
  });

  it('refuses an eye mark whose ring has fewer than 8 path tiles', () => {
    const tiny: WorldMap = { ...mapFromRows('tiny', ['.....', '.....', '.....', '.....', '.....']), marks: { [live.eyeMark]: { x: 2, y: 2 } } };
    const links = { flags: storyContent.flags, items: storyContent.items, islands: [{ ...islands[0]!, id: 'tiny', map: 'tiny' }], maps: [tiny], bells: [] };
    expect(greatStormProblems({ ...live, island: 'tiny' }, links)).toEqual([
      'great-storm.json: the ring 3 tiles around "great-storm-eye" has 0 path tiles a lit spot may glow on, fewer than 8; move the mark onto open paths',
    ]);
  });

  it('refuses a storm bell reached with a flag other than friendFlag', () => {
    const links = { flags: storyContent.flags, items: storyContent.items, islands, maps: liveMaps };
    expect(greatStormProblems(live, { ...links, bells: [{ label: 'a bell', flags: [live.friendFlag] }] })).toEqual([]);
    expect(greatStormProblems(live, { ...links, bells: [{ label: 'a bell', flags: [live.faceFlag] }] })).toEqual([
      'a bell: rings the storm bell without the helpStorm step, so it must check { "flag": "cloud-friends-done", "set": true } (friendFlag)',
    ]);
  });

  it('refuses falling or uneven targets, a look quicker than its calm tick, no spots and unknown keys', () => {
    const bad = [
      { ...live, calm: { ...live.calm, wispTargets: [10, 8] } },
      { ...live, calm: { ...live.calm, eyeTargets: [20, 10, 30, 40, 50, 60] } },
      { ...live, calm: { ...live.calm, eyeTargets: [20, 30] } },
      { ...live, eye: { ...live.eye, lookMs: 2_000, everyMs: 3_000 } },
      { ...live, eye: { ...live.eye, spots: 0 } },
      { ...live, restMinutes: { calmed: 10 } },
      { ...live, extra: true },
    ];
    expect(bad.filter((file) => GreatStormFile.safeParse(file).success)).toEqual([]);
  });
});

describe('the great storm', () => {
  it('finds the ring of open tiles around the eye, at exactly the radius', () => {
    const ring = eyeRing(ground, EYE, 3);
    expect(ring).toHaveLength(24 - 3);
    expect(ring.every((tile) => apart(tile, EYE) === 3 && map.walkable[tile.y * map.width + tile.x])).toBe(true);
    expect(eyeRing(ground, { x: 0, y: 0 }, 3)).toHaveLength(7);
  });

  it('starts in stage wisps, its targets set by the couriers there, and throws without its eye mark', () => {
    const storm = begin(couriers(1));
    expect(isGreatStorm(storm)).toBe(true);
    expect(storm).toMatchObject({ kind: 'great', stage: 'wisps', island: 'isle', eye: EYE, calm: 0, mark: 4, target: 14, spots: [], beacons: [], beams: 0, emptySince: null, endsAt: 1_000 + live.lastsSeconds * 1_000 });
    expect(storm.wisps).toHaveLength(4);
    expect(begin([]).emptySince).toBe(1_000);
    expect(greatTargets(great, 2)).toEqual({ mark: 6, target: 36 });
    expect(greatTargets(great, 9)).toEqual({ mark: 8, target: 48 });
    expect(greatTargets(great, 9, 5)).toEqual({ mark: 5, target: 45 });
    expect(() => startGreatStorm({ great, island: 'isle', ground: stormGround(mapFromRows('bare', ['...'])), now: 0, couriers: [], rng: createRng(1) })).toThrow(/no mark/);
  });

  it('moves its mark and target as couriers come and go in stage wisps, and the same seed plays the same storm', () => {
    const storm = begin(couriers(1));
    const rng = createRng(3);
    const more = stepGreatStorm(storm, { great, ground, now: 1_500, couriers: couriers(3), rng });
    expect([more.mark, more.target]).toEqual([8, 48]);
    const fewer = stepGreatStorm(more, { great, ground, now: 1_600, couriers: couriers(2), rng });
    expect([fewer.mark, fewer.target]).toEqual([6, 36]);
    const play = (seed: number) => {
      const random = createRng(seed);
      let next = begin(couriers(2), seed);
      for (let tick = 1; tick <= 30; tick += 1) next = stepGreatStorm(next, { great, ground, now: 1_000 + tick * 500, couriers: couriers(2), rng: random });
      return next;
    };
    expect(play(11)).toEqual(play(11));
  });

  it('caps the calm of stage wisps at the mark, then opens the eye: wisps gone, mark frozen, one spot per courier', () => {
    const storm = { ...begin(couriers(1)), calm: 3 };
    const wisp = storm.wisps.find((each) => !each.gust)!;
    const popper = { id: 1, x: wisp.x, y: wisp.y };
    const popped = popGreatWisp(storm, great, wisp.id, popper, [popper]);
    if (typeof popped === 'string') throw new Error(popped);
    expect(popped.storm).toMatchObject({ calm: 4, stage: 'wisps', helpers: [1] });
    const again = popGreatWisp({ ...popped.storm, calm: 4 }, great, popped.storm.wisps[0]!.id, { id: 1, ...tileOf(popped.storm.wisps[0]!) }, [popper]);
    if (typeof again === 'string') throw new Error(again);
    expect(again.storm.calm).toBe(4);
    const eye = stepGreatStorm(popped.storm, { great, ground, now: 2_000, couriers: [popper], rng: createRng(2) });
    expect(eye).toMatchObject({ stage: 'eye', calm: 4, mark: 4, target: 14, wisps: [], lookAt: 2_000 + live.eye.lookMs, spotAt: 2_000 + live.eye.everyMs });
    expect(eye.spots).toHaveLength(1);
    const later = stepGreatStorm(eye, { great, ground, now: 2_100, couriers: couriers(3), rng: createRng(2) });
    expect([later.mark, later.target]).toEqual([4, 44]);
  });

  it('says notNow to a wisp tapped in the eye, and passes on tooFar and invalid in stage wisps', () => {
    const storm = begin(couriers(1));
    const wisp = storm.wisps[0]!;
    expect(popGreatWisp(storm, great, 99, { id: 1, ...tileOf(wisp) }, couriers(1))).toBe('invalid');
    expect(popGreatWisp(storm, great, wisp.id, { id: 1, x: wisp.x + 3, y: wisp.y + 3 }, couriers(1))).toBe('tooFar');
    expect(popGreatWisp(opened(couriers(1)), great, wisp.id, { id: 1, ...tileOf(wisp) }, couriers(1))).toBe('notNow');
  });

  it('lights one spot per courier up to eye.spots, distinct, on the ring, 2 tiles apart, and moves them all every lookMs', () => {
    expect([0, 1, 3, 4, 9].map((count) => eyeSpotCount(live, count))).toEqual([1, 1, 3, 4, 4]);
    for (const seed of [1, 2, 3, 4, 5]) {
      const storm = opened(couriers(9), seed);
      const ring = new Set(eyeRing(ground, EYE, live.ringRadius).map(key));
      expect(storm.spots).toHaveLength(4);
      expect(storm.spots.map((spot) => spot.id)).toEqual([1, 2, 3, 4]);
      expect(storm.spots.every((spot) => ring.has(key(spot)))).toBe(true);
      const gaps = storm.spots.flatMap((a) => storm.spots.filter((b) => b !== a).map((b) => apart(a, b)));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2);
      const still = stepGreatStorm(storm, { great, ground, now: storm.lookAt - 1, couriers: couriers(9), rng: createRng(seed) });
      expect(still.spots.map(key)).toEqual(storm.spots.map(key));
      const moved = stepGreatStorm(still, { great, ground, now: storm.lookAt, couriers: couriers(9), rng: createRng(seed) });
      expect(moved.spots.map((spot) => spot.id)).toEqual([5, 6, 7, 8]);
      expect(moved.spots.some((spot) => storm.spots.some((was) => key(was) === key(spot)))).toBe(false);
      expect(moved.lookAt).toBe(storm.lookAt + live.eye.lookMs);
    }
  });

  it('gives calm for each held spot every everyMs, and counts a helper only after a full everyMs on one', () => {
    const storm = opened(couriers(2));
    const standing = [{ id: 1, ...tileOf(storm.spots[0]!) }, { id: 2, x: 0, y: 14 }];
    const first = stepGreatStorm(storm, { great, ground, now: storm.spotAt - 1, couriers: standing, rng: createRng(1) });
    expect(first.spots.map((spot) => spot.held)).toEqual([true, false]);
    expect(first.calm).toBe(storm.calm);
    const tick = stepGreatStorm(first, { great, ground, now: storm.spotAt, couriers: standing, rng: createRng(1) });
    expect(tick.calm).toBe(storm.calm + live.calm.spot);
    expect(tick.helpers).toEqual([]);
    const held = stepGreatStorm(tick, { great, ground, now: tick.spotAt, couriers: standing, rng: createRng(1) });
    expect(held.calm).toBe(storm.calm + 2 * live.calm.spot);
    expect(held.helpers).toEqual([1]);
  });

  it('bursts calm.together when two or more spots are lit and every one is held as they move, never for one spot', () => {
    const play = (count: number, standing: (storm: GreatStormEvent) => StormCourier[]) => {
      let storm = opened(couriers(count));
      const start = storm.calm;
      const on = standing(storm);
      const { spotAt, lookAt } = storm;
      for (let now = spotAt; now <= lookAt; now += live.eye.everyMs) storm = stepGreatStorm(storm, { great, ground, now, couriers: on, rng: createRng(4) });
      return { storm, gained: storm.calm - start };
    };
    const ticks = live.eye.lookMs / live.eye.everyMs;
    const both = play(2, (storm) => onSpots(storm, 2));
    expect(both.storm.together).toBe(1);
    expect(both.gained).toBe(2 * ticks * live.calm.spot + live.calm.together);
    expect(both.storm.helpers).toEqual([1, 2]);
    const half = play(2, (storm) => onSpots(storm, 1).concat({ id: 2, x: 0, y: 14 }));
    expect(half.storm.together).toBe(0);
    expect(half.gained).toBe(ticks * live.calm.spot);
    expect(play(1, (storm) => onSpots(storm, 1)).storm.together).toBe(0);
  });

  it('lights each other island’s shrine once per stage, up to the mark in stage wisps and the target in the eye', () => {
    const storm = { ...begin(couriers(1)), calm: 2 };
    expect(lightBeacon(storm, great, 'isle', 5)).toBeNull();
    const lit = lightBeacon(storm, great, 'ivje', 5)!;
    expect(lit).toMatchObject({ calm: 4, beacons: ['ivje'], beams: 1, helpers: [5] });
    expect(lightBeacon(lit, great, 'ivje', 6)).toBeNull();
    const eye = stepGreatStorm(lit, { great, ground, now: 2_000, couriers: couriers(1), rng: createRng(1) });
    expect(eye).toMatchObject({ stage: 'eye', beacons: [], beams: 1 });
    expect(lightBeacon(eye, great, 'ivje', 6)).toMatchObject({ calm: 8, beacons: ['ivje'], beams: 2, helpers: [5, 6] });
    expect(lightBeacon({ ...eye, calm: eye.target - 1 }, great, 'kapljica', 6)?.calm).toBe(eye.target);
  });

  it('is calmed once the eye is full, and drifts when its time is up or after emptySeconds with no courier', () => {
    const storm = opened(couriers(1));
    expect(greatStormEnd({ ...storm, calm: storm.target }, great, 2_000)).toBe('calmed');
    expect(greatStormEnd({ ...begin(couriers(1)), calm: 99 }, great, 2_000)).toBeNull();
    expect(greatStormEnd(storm, great, storm.endsAt - 1)).toBeNull();
    expect(greatStormEnd(storm, great, storm.endsAt)).toBe('drifted');
    const empty = stepGreatStorm(storm, { great, ground, now: 3_000, couriers: [], rng: createRng(1) });
    expect(empty.emptySince).toBe(3_000);
    expect(stepGreatStorm(empty, { great, ground, now: 4_000, couriers: [], rng: createRng(1) }).emptySince).toBe(3_000);
    expect(greatStormEnd(empty, great, 3_000 + live.emptySeconds * 1_000 - 1)).toBeNull();
    expect(greatStormEnd(empty, great, 3_000 + live.emptySeconds * 1_000)).toBe('drifted');
    expect(stepGreatStorm(empty, { great, ground, now: 5_000, couriers: couriers(1), rng: createRng(1) }).emptySince).toBeNull();
  });

  it('rewards a helper with great-storm.json’s items and experience', () => {
    const progress = { ...emptyProgress(), team: [newCreature('glowbun', 3, battleContent)] };
    const { progress: after, reward } = greatStormReward(progress, live, storyContent);
    expect(reward.items).toEqual(live.rewards.items);
    expect(itemCount(after, 'storm-treat')).toBe(3);
    expect(itemCount(after, 'cloud-fluff')).toBe(1);
    expect(after.team[0]?.xp ?? 0).toBeGreaterThan(0);
  });

  it('answers the bell, rests after an ending, brings hungry days and shows each courier the storm they know', () => {
    const at = 100_000;
    expect(greatRestUntil(live, 'calmed', at)).toBe(at + 10 * 60_000);
    expect(greatRestUntil(live, 'drifted', at)).toBe(at + 2 * 60_000);
    expect(stormCallAnswer({ great: 'none', storm: 'none', restUntil: null }, at)).toBe('started');
    expect(stormCallAnswer({ great: 'active', storm: 'none', restUntil: null }, at)).toBe('started');
    expect(stormCallAnswer({ great: 'none', storm: 'active', restUntil: null }, at)).toBe('busy');
    // An ordinary storm's rainbow or drift is no storm to help with: the great storm comes after it.
    expect(stormCallAnswer({ great: 'none', storm: 'ending', restUntil: null }, at)).toBe('started');
    expect(stormCallAnswer({ great: 'none', storm: 'ending', restUntil: at + 1 }, at)).toBe('resting');
    expect(stormCallAnswer({ great: 'ending', storm: 'none', restUntil: null }, at)).toBe('resting');
    expect(stormCallAnswer({ great: 'none', storm: 'none', restUntil: at + 1 }, at)).toBe('resting');
    expect(stormCallAnswer({ great: 'none', storm: 'none', restUntil: at }, at)).toBe('started');
    expect([1, 4, 5, 10, 0].map((nth) => isHungryDay(live, nth))).toEqual([false, false, true, true, false]);
    expect(isHungryDay({ ...live, everyNthStorm: 0 }, 5)).toBe(false);
    expect(greatView(live, [])).toBe('swirl');
    expect(greatView(live, [live.faceFlag])).toBe('face');
    expect(greatView(live, [live.faceFlag, live.friendFlag])).toBe('friend');
    expect(GREAT_AFTER_MS).toBe(12_000);
  });

  it('steps with 20 couriers in under 0.1 ms on average', () => {
    const post = liveMaps.find((each) => each.id === live.island)!;
    const postGround = stormGround(post);
    const rng = createRng(9);
    const walk = Array.from({ length: 400 }, () => Array.from({ length: 20 }, (_, at): StormCourier => ({ id: at + 1, ...rng.pick(postGround.tiles) })));
    const run = () => {
      const random = createRng(1);
      let storm = startGreatStorm({ great: live, island: live.island, ground: postGround, now: 0, couriers: walk[0]!, rng: random });
      walk.forEach((on, tick) => {
        storm = stepGreatStorm(storm, { great: live, ground: postGround, now: tick * 50, couriers: on, rng: random });
        if (tick === walk.length / 2) storm = { ...storm, calm: storm.mark };
      });
      return storm;
    };
    expect(run().stage).toBe('eye');
    const started = performance.now();
    run();
    expect((performance.now() - started) / walk.length).toBeLessThan(0.1);
  });
});
