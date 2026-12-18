import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GreatStormFile,
  STORM_REACH,
  createRng,
  findPath,
  greatStormEnd,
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

/** A bot walks one tile every this many ms: 5 tiles a second. */
const STEP_MS = 200;
const SEEDS = 50;

const near = (a: Point, b: Point): boolean => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= STORM_REACH;
const steps = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (tile: Point) => `${tile.x},${tile.y}`;
const mean = (list: readonly number[]) => list.reduce((sum, each) => sum + each, 0) / list.length;
const nearest = <T extends Point>(from: Point, tiles: readonly T[]): T | null => tiles.reduce<T | null>((best, each) => (best === null || steps(from, each) < steps(from, best) ? each : best), null);

/** One tile on the way from `from` to `to`, or staying put when there or no path. */
function stepToward(from: StormCourier, to: Point): StormCourier {
  const path = findPath(map, from, to);
  const next = path?.[0];
  return next ? { ...from, x: next.x, y: next.y } : from;
}

/**
 * Where each bot heads: in stage `wisps` the nearest wisp no other bot heads for (with two or more,
 * a gust first, which needs two of them), in the eye the nearest lit spot no other bot heads for.
 */
function headings(storm: GreatStormEvent, bots: readonly StormCourier[]): Point[] {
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

type Run = { readonly eye: number; readonly calmed: number | null };
const times = (runs: readonly Run[]) => runs.map((run) => run.calmed ?? Infinity);
const eyes = (runs: readonly Run[]) => mean(runs.map((run) => run.eye)).toFixed(1);

/** Seconds until `count` bots open the eye and calm the great storm with `seed`, or null for a storm that drifts away. */
function calmSeconds(count: number, seed: number): Run {
  const rng = createRng(seed);
  const spawn = map.spawns['player'] as Point;
  let bots: StormCourier[] = Array.from({ length: count }, (_, at) => ({ id: at + 1, x: spawn.x, y: spawn.y }));
  const start = 0;
  let storm = startGreatStorm({ great, island: great.island, ground, now: start, couriers: bots, rng });
  let eye = 0;
  for (let now = start + STEP_MS; ; now += STEP_MS) {
    const heading = headings(storm, bots);
    bots = bots.map((bot, at) => {
      const target = heading[at] as Point;
      return storm.stage === 'eye' || !near(bot, target) ? stepToward(bot, target) : bot;
    });
    for (const bot of bots) {
      const wisp = storm.stage === 'wisps' ? storm.wisps.find((each) => near(bot, each)) : undefined;
      const popped = wisp ? popGreatWisp(storm, great, wisp.id, bot, bots) : null;
      if (popped && typeof popped !== 'string') storm = popped.storm;
    }
    storm = stepGreatStorm(storm, { great, ground, now, couriers: bots, rng });
    if (eye === 0 && storm.stage === 'eye') eye = (now - start) / 1_000;
    const end = greatStormEnd(storm, great, now);
    if (end) return { eye, calmed: end === 'calmed' ? (now - start) / 1_000 : null };
  }
}

describe('the great storm, played by bots', () => {
  // A child alone calms it in a few minutes; friends make it quicker, never trivial.
  it('takes one bot 90 to 210 s for each of 50 seeds, and two bots at least 25% less on average', () => {
    const solo = Array.from({ length: SEEDS }, (_, seed) => calmSeconds(1, seed));
    const pair = Array.from({ length: SEEDS }, (_, seed) => calmSeconds(2, seed));
    console.info(`great storm sim: one bot ${Math.min(...times(solo))}-${Math.max(...times(solo))} s (mean ${mean(times(solo)).toFixed(1)}, eye at ${eyes(solo)}), two bots ${Math.min(...times(pair))}-${Math.max(...times(pair))} s (mean ${mean(times(pair)).toFixed(1)}, eye at ${eyes(pair)})`);
    for (const seconds of times(solo)) {
      expect(seconds).toBeGreaterThanOrEqual(90);
      expect(seconds).toBeLessThanOrEqual(210);
    }
    expect(mean(times(pair))).toBeLessThanOrEqual(mean(times(solo)) * 0.75);
  });
});
