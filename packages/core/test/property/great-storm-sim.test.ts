import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GreatStormFile,
  STORM_REACH,
  createRng,
  findPath,
  greatStormEnd,
  lightBeacon,
  popGreatWisp,
  readTiledMap,
  startGreatStorm,
  stepGreatStorm,
  stormGround,
  type GreatStormEvent,
  type Point,
  type StormCourier,
  type WorldMap,
} from '../../src/index.ts';

const content = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../../content/${path}`, import.meta.url), 'utf8'));
const great = GreatStormFile.parse(content('great-storm.json'));
const read = readTiledMap(great.island, content(`maps/${great.island}.tmj`));
if (!read.ok) throw new Error(read.problems.join('\n'));
const map: WorldMap = read.map;
const ground = stormGround(map);

/** The sim moves on this many ms at a time. */
const TICK_MS = 100;
const SEEDS = 50;

/**
 * How a bot plays: ms per tile walked, ms before it sets off after the storm starts or the lit spots
 * move, ms between wisp taps, one tap in `missOneIn` missed (0 never), and whether bots share out
 * the wisps and spots between them or each heads off on their own.
 */
type Mind = { readonly tileMs: number; readonly reactMs: number; readonly tapMs: number; readonly missOneIn: number; readonly shares: boolean };

/** Walks 5 tiles a second, never waits or misses, and the bots split the spots and take gusts together. */
const PERFECT: Mind = { tileMs: 200, reactMs: 0, tapMs: 0, missOneIn: 0, shares: true };
/**
 * A child: walks 3 tiles a second, sets off 1.5 s after the spots move, taps a wisp at most every
 * 1.5 s and misses one tap in four, and heads for the nearest wisp or the nearest spot nobody else
 * holds without planning with the others, so pops a gust only when someone happens to stand by it too.
 */
const CHILD: Mind = { tileMs: 1_000 / 3, reactMs: 1_500, tapMs: 1_500, missOneIn: 4, shares: false };

/** A courier in the sim, and when it next takes a tile while walking. */
type Bot = StormCourier & { readonly stepAt: number | null };

/** A second courier who first lights their own island's shrine, then glides in. */
type Late = { readonly beaconMs: number; readonly arriveMs: number };

const near = (a: Point, b: Point): boolean => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= STORM_REACH;
const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;
const steps = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (tile: Point) => `${tile.x},${tile.y}`;
const mean = (list: readonly number[]) => list.reduce((sum, each) => sum + each, 0) / list.length;
const nearest = <T extends Point>(from: Point, tiles: readonly T[]): T | null => tiles.reduce<T | null>((best, each) => (best === null || steps(from, each) < steps(from, best) ? each : best), null);

/**
 * Where perfect bots head: in stage `wisps` the nearest wisp no other bot heads for (with two or
 * more, a gust first, which needs two of them), in the eye the nearest lit spot no other bot heads for.
 */
function shared(storm: GreatStormEvent, bots: readonly Bot[]): Point[] {
  const taken = new Set<string>();
  const gust = bots.length >= 2 ? nearest(bots[0] as Point, storm.wisps.filter((wisp) => wisp.gust)) : null;
  return bots.map((bot) => {
    if (gust) return gust;
    const pool: readonly Point[] = storm.stage === 'eye' ? storm.spots : storm.wisps.filter((wisp) => !wisp.gust);
    const free = pool.filter((tile) => !taken.has(key(tile)));
    const target = nearest(bot, free.length > 0 ? free : pool) ?? bot;
    taken.add(key(target));
    return target;
  });
}

/**
 * Where children head, each on their own: in the eye the spot they hold (the first to step on it
 * keeps it), else the nearest nobody holds, else the nearest; in stage `wisps` the nearest plain
 * wisp, else the nearest gust.
 */
function onTheirOwn(storm: GreatStormEvent, bots: readonly Bot[]): Point[] {
  return bots.map((bot) => {
    if (storm.stage === 'wisps') return nearest(bot, storm.wisps.filter((wisp) => !wisp.gust)) ?? nearest(bot, storm.wisps) ?? bot;
    const holding = storm.spots.find((spot) => bots.find((each) => same(each, spot)) === bot);
    const free = storm.spots.filter((spot) => !spot.held);
    return holding ?? nearest(bot, free) ?? nearest(bot, storm.spots) ?? bot;
  });
}

/** The bot a tile on toward `target` whenever its next step is due, or standing once there or before `readyAt`. */
function walk(bot: Bot, target: Point, there: boolean, now: number, readyAt: number, mind: Mind): Bot {
  if (there || now < readyAt) return { ...bot, stepAt: null };
  const stepAt = bot.stepAt ?? now + mind.tileMs;
  if (now < stepAt) return { ...bot, stepAt };
  const next = findPath(map, bot, target)?.[0];
  return next ? { ...bot, x: next.x, y: next.y, stepAt: stepAt + mind.tileMs } : { ...bot, stepAt: null };
}

type Run = { readonly eye: number; readonly calmed: number | null; readonly together: number };
const times = (runs: readonly Run[]) => runs.map((run) => run.calmed ?? Infinity);

/**
 * Seconds from the bell until `count` bots with `mind` open the eye and calm the great storm with
 * `seed`, or null for a storm that drifts away. With `late`, every bot after the first lights a
 * shrine and glides in.
 */
function calmSeconds(mind: Mind, count: number, seed: number, late: Late | null = null): Run {
  const rng = createRng(seed);
  const hands = createRng(`hands-${seed}`);
  const spawn = map.spawns['player'] as Point;
  const arrives = (at: number) => (at > 0 && late ? late.arriveMs : 0);
  let bots: Bot[] = Array.from({ length: count }, (_, at) => ({ id: at + 1, x: spawn.x, y: spawn.y, stepAt: null }));
  const here = (now: number) => bots.filter((bot) => arrives(bot.id - 1) <= now);
  const couriers = (now: number): StormCourier[] => here(now).map(({ id, x, y }) => ({ id, x, y }));
  let storm = startGreatStorm({ great, island: great.island, ground, now: 0, couriers: couriers(0), rng });
  let beaconed = late === null;
  // Every bot sets off this long after the storm starts and after each time the spots move.
  let readyAt = mind.reactMs;
  /** When each bot may tap a wisp again, by id. */
  const tapAt = new Map<number, number>();
  let eye = 0;
  for (let now = TICK_MS; ; now += TICK_MS) {
    if (!beaconed && late && now >= late.beaconMs) {
      storm = lightBeacon(storm, great, 'vetrnica', 2) ?? storm;
      beaconed = true;
    }
    const playing = here(now);
    const heading = (mind.shares ? shared : onTheirOwn)(storm, playing);
    const moved = new Map(
      playing.map((bot, at) => {
        const target = heading[at] as Point;
        return [bot.id, walk(bot, target, storm.stage === 'eye' ? same(bot, target) : near(bot, target), now, readyAt, mind)];
      }),
    );
    bots = bots.map((bot) => moved.get(bot.id) ?? bot);
    for (const bot of here(now)) {
      if (storm.stage !== 'wisps' || now < (tapAt.get(bot.id) ?? 0) || now < readyAt) continue;
      const others = couriers(now).filter((each) => each.id !== bot.id);
      const wisp = storm.wisps.find((each) => near(bot, each) && (!each.gust || others.some((other) => near(other, each))));
      if (!wisp) continue;
      tapAt.set(bot.id, now + mind.tapMs);
      if (mind.missOneIn > 0 && hands.int(1, mind.missOneIn) === 1) continue;
      const popped = popGreatWisp(storm, great, wisp.id, bot, couriers(now));
      if (typeof popped !== 'string') storm = popped.storm;
    }
    const lit = storm.spots;
    storm = stepGreatStorm(storm, { great, ground, now, couriers: couriers(now), rng });
    if (storm.spots !== lit && storm.spots.some((spot) => !lit.some((before) => same(before, spot)))) readyAt = now + mind.reactMs;
    if (eye === 0 && storm.stage === 'eye') eye = now / 1_000;
    const end = greatStormEnd(storm, great, now);
    if (end) return { eye, calmed: end === 'calmed' ? now / 1_000 : null, together: storm.together };
  }
}

/** Every seed's run, and a line for the sim table: the range and mean of the time to calm, when the eye opened, the together bursts, and the share of `alone`. */
function play(label: string, mind: Mind, count: number, alone: number | null, late: Late | null = null): { readonly runs: Run[]; readonly mean: number } {
  const runs = Array.from({ length: SEEDS }, (_, seed) => calmSeconds(mind, count, seed, late));
  const seconds = times(runs);
  const average = mean(seconds);
  const share = alone === null ? '' : `, ${Math.round((average / alone) * 100)}% of one alone`;
  console.info(`great storm sim, ${label}: ${Math.min(...seconds)}-${Math.max(...seconds)} s (mean ${average.toFixed(1)}, eye at ${mean(runs.map((run) => run.eye)).toFixed(1)}, ${mean(runs.map((run) => run.together)).toFixed(1)} together bursts${share})`);
  return { runs, mean: average };
}

describe('the great storm, played by bots', () => {
  // A bot that never waits or misses is the floor: quick, but never over in a moment.
  it('takes one perfect bot 70 to 120 s for each of 50 seeds, and two at least 25% less on average', () => {
    const solo = play('one perfect bot', PERFECT, 1, null);
    const pair = play('two perfect bots', PERFECT, 2, solo.mean);
    for (const seconds of times(solo.runs)) {
      expect(seconds).toBeGreaterThanOrEqual(70);
      expect(seconds).toBeLessThanOrEqual(120);
    }
    expect(pair.mean).toBeLessThanOrEqual(solo.mean * 0.75);
  });

  // A child alone calms it in about two and a half minutes; brothers and sisters clearly sooner,
  // even when one first lights a shrine elsewhere and glides over.
  it('takes one child 120 to 170 s for each of 50 seeds, two at most 70% of that, three at most 60%', () => {
    const solo = play('one child', CHILD, 1, null);
    const pair = play('two children', CHILD, 2, solo.mean);
    const three = play('three children', CHILD, 3, solo.mean);
    const glided = play('two children, the second lighting a shrine at 5 s and landing at 15 s', CHILD, 2, solo.mean, { beaconMs: 5_000, arriveMs: 15_000 });
    for (const seconds of times(solo.runs)) {
      expect(seconds).toBeGreaterThanOrEqual(120);
      expect(seconds).toBeLessThanOrEqual(170);
    }
    expect(pair.mean).toBeLessThanOrEqual(solo.mean * 0.7);
    expect(glided.mean).toBeLessThanOrEqual(solo.mean * 0.7);
    expect(three.mean).toBeLessThanOrEqual(solo.mean * 0.6);
  });
});
