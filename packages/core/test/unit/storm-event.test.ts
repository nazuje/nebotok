import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  StormPopMessage,
  StormsFile,
  calmTarget,
  createRng,
  emptyProgress,
  itemCount,
  mapFromRows,
  newCreature,
  pickStormIsland,
  popWisp,
  startStorm,
  stepStorm,
  stormDelayMs,
  stormEnd,
  stormGround,
  stormProblems,
  stormReward,
  touchWisps,
  type StormCourier,
  type StormEvent,
} from '../../src/index.ts';
import { battleContent } from '../support/battle-content.ts';
import { storyContent } from '../support/story-content.ts';

const live = StormsFile.parse(JSON.parse(readFileSync(new URL('../../../../content/storms.json', import.meta.url), 'utf8')));
const storms = StormsFile.parse({ ...live, wisps: { count: 4, gustEvery: 2, driftMs: 1_000, reach: 6 }, calm: { wisp: 1, gust: 3, targets: [4, 6, 8] } });
const map = mapFromRows('isle', ['..........', '..........', '....##....', '..........', '..........']);
const ground = stormGround(map);
const one: StormCourier[] = [{ id: 1, x: 0, y: 0 }];
const two: StormCourier[] = [
  { id: 1, x: 0, y: 0 },
  { id: 2, x: 9, y: 4 },
];

const begin = (couriers: readonly StormCourier[], seed = 7): StormEvent => startStorm({ storms, island: 'isle', ground, now: 1_000, couriers, rng: createRng(seed) });

describe('storm events', () => {
  it('reads content/storms.json, links its flag and items, and refuses bad schedules and falling targets', () => {
    expect(stormProblems(live, storyContent)).toEqual([]);
    expect(stormProblems({ ...live, unlockFlag: 'nope', rewards: { items: [{ item: 'nothing', count: 1 }], xp: 0 } }, storyContent)).toHaveLength(2);
    const bad = [
      { ...live, everyMinutes: { min: 40, max: 20 } },
      { ...live, calm: { ...live.calm, targets: [10, 8] } },
      { ...live, calm: { ...live.calm, targets: [] } },
      { ...live, wisps: { ...live.wisps, count: 0 } },
      { ...live, lastsSeconds: 5 },
      { ...live, extra: true },
    ];
    expect(bad.filter((file) => StormsFile.safeParse(file).success)).toEqual([]);
  });

  it('comes every 20 to 40 minutes, the same for the same seed, to one of the candidate islands', () => {
    const delays = Array.from({ length: 50 }, (_, seed) => stormDelayMs(live, createRng(seed)));
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(20 * 60_000);
    expect(Math.max(...delays)).toBeLessThanOrEqual(40 * 60_000);
    expect(stormDelayMs(live, createRng(3))).toBe(stormDelayMs(live, createRng(3)));
    expect(pickStormIsland([], createRng(1))).toBeNull();
    expect(pickStormIsland(['b', 'a'], createRng(1))).toBe(pickStormIsland(['a', 'b'], createRng(1)));
  });

  it('needs more calm for more couriers, never less, and holds the last target past six', () => {
    expect([0, 1, 2, 3, 6, 12].map((count) => calmTarget(live, count))).toEqual([10, 10, 16, 22, 36, 36]);
  });

  it('starts with its wisps on free path tiles near the couriers, but never beside one', () => {
    const storm = begin(two);
    expect(storm).toMatchObject({ island: 'isle', map: 'isle', calm: 0, target: 6, endsAt: 1_000 + live.lastsSeconds * 1_000, helpers: [] });
    expect(storm.wisps).toHaveLength(4);
    expect(new Set(storm.wisps.map((wisp) => `${wisp.x},${wisp.y}`)).size).toBe(4);
    for (const wisp of storm.wisps) {
      expect(map.walkable[wisp.y * map.width + wisp.x]).toBe(true);
      expect(two.every((courier) => Math.abs(courier.x - wisp.x) + Math.abs(courier.y - wisp.y) >= 2)).toBe(true);
    }
    expect(storm.wisps.filter((wisp) => wisp.gust).map((wisp) => wisp.id)).toEqual([2, 4]);
    expect(begin(one).wisps.some((wisp) => wisp.gust)).toBe(false);
    expect(begin(two, 11)).toEqual(begin(two, 11));
  });

  it('pops a plain wisp for a courier beside it, and refuses one too far or unknown', () => {
    const storm = begin(one);
    const wisp = storm.wisps[0];
    if (!wisp) throw new Error('no wisp');
    expect(popWisp(storm, storms, wisp.id, { id: 1, x: wisp.x + 3, y: wisp.y }, one)).toBe('tooFar');
    expect(popWisp(storm, storms, 99, { id: 1, x: wisp.x, y: wisp.y }, one)).toBe('invalid');
    const done = popWisp(storm, storms, wisp.id, { id: 1, x: wisp.x + 1, y: wisp.y + 1 }, one);
    if (typeof done === 'string') throw new Error(done);
    expect(done.pop.by).toEqual([1]);
    expect(done.storm).toMatchObject({ calm: 1, helpers: [1] });
    expect(done.storm.wisps.some((each) => each.id === wisp.id)).toBe(false);
  });

  it('pops a gust only with two couriers beside it, for both of them', () => {
    const storm = begin(two);
    const gust = storm.wisps.find((wisp) => wisp.gust);
    if (!gust) throw new Error('no gust');
    const first = { id: 1, x: gust.x, y: gust.y };
    expect(popWisp(storm, storms, gust.id, first, [first, { id: 2, x: gust.x + 3, y: gust.y }])).toBe('notNow');
    const both = [first, { id: 2, x: gust.x + 1, y: gust.y }];
    const done = popWisp(storm, storms, gust.id, first, both);
    if (typeof done === 'string') throw new Error(done);
    expect(done.pop.by).toEqual([1, 2]);
    expect(done.storm).toMatchObject({ calm: 3, helpers: [1, 2] });
    const touched = touchWisps(storm, storms, both);
    expect(touched.pops.map((pop) => pop.wisp.id)).toContain(gust.id);
    expect(touchWisps(storm, storms, [first]).pops.map((pop) => pop.wisp.id)).not.toContain(gust.id);
  });

  it('pops a plain wisp a courier walks onto', () => {
    const storm = begin(one);
    const wisp = storm.wisps[1];
    if (!wisp) throw new Error('no wisp');
    const touched = touchWisps(storm, storms, [{ id: 5, x: wisp.x, y: wisp.y }]);
    expect(touched.pops).toEqual([{ wisp, by: [5] }]);
    expect(touched.storm.helpers).toEqual([5]);
  });

  it('drifts each wisp at most a tile on the ground, tops them up, follows the couriers and turns gusts plain when one is left', () => {
    let storm = begin(two);
    const rng = createRng(5);
    for (let tick = 1; tick <= 20; tick += 1) {
      const before = new Map(storm.wisps.map((wisp) => [wisp.id, wisp]));
      storm = stepStorm(storm, { storms, ground, now: 1_000 + tick * 1_000, couriers: two, rng });
      const moves = storm.wisps.flatMap((wisp) => {
        const was = before.get(wisp.id);
        return was ? [Math.abs(was.x - wisp.x) + Math.abs(was.y - wisp.y)] : [];
      });
      expect(Math.max(0, ...moves)).toBeLessThanOrEqual(1);
      expect(storm.wisps.every((wisp) => ground.open.has(wisp.y * map.width + wisp.x))).toBe(true);
    }
    const popped = popWisp(storm, storms, storm.wisps[0]?.id ?? 0, { id: 1, x: storm.wisps[0]?.x ?? 0, y: storm.wisps[0]?.y ?? 0 }, two);
    if (typeof popped === 'string') throw new Error(`the first wisp did not pop: ${popped}`);
    const topped = stepStorm(popped.storm, { storms, ground, now: popped.storm.driftAt, couriers: two, rng });
    expect(topped.wisps).toHaveLength(4);
    const alone = stepStorm(storm, { storms, ground, now: storm.driftAt - 1, couriers: one, rng });
    expect(alone.target).toBe(4);
    expect(alone.wisps.some((wisp) => wisp.gust)).toBe(false);
  });

  it('is calmed once the meter is full, else drifts away when its time is up', () => {
    const storm = begin(one);
    expect(stormEnd(storm, storm.endsAt - 1)).toBeNull();
    expect(stormEnd(storm, storm.endsAt)).toBe('drifted');
    expect(stormEnd({ ...storm, calm: storm.target }, 0)).toBe('calmed');
  });

  it('rewards a helper with the items and experience for every team creature', () => {
    const progress = { ...emptyProgress(), team: [newCreature('glowbun', 3, battleContent), { ...newCreature('glowbun', 4, battleContent), hp: 0 }] };
    const { progress: after, reward } = stormReward(progress, live, storyContent);
    for (const { item, count } of live.rewards.items) expect(itemCount(after, item)).toBe(count);
    expect(reward.items).toEqual(live.rewards.items);
    expect(reward.creatures.map((creature) => creature.index)).toEqual([0, 1]);
    expect(after.team[1]?.hp).toBe(0);
    expect(after.team[0]?.xp ?? 0).toBeGreaterThan(0);
  });

  it('takes a wisp id in storm.pop, and nothing more', () => {
    expect(StormPopMessage.safeParse({ wisp: 3 }).success).toBe(true);
    for (const message of [{}, { wisp: -1 }, { wisp: 1.5 }, { wisp: '3' }, { wisp: 3, x: 1 }]) expect(StormPopMessage.safeParse(message).success).toBe(false);
  });
});
