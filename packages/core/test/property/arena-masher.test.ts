import { describe, expect, it } from 'vitest';
import { masherWildFights, type MasherWildReport } from '../../src/index.ts';
import { fightContent as content } from '../support/arena-content.ts';

/**
 * A young child's play in wild fights (docs/arena.md, "Balance targets"): `MASHER` walks straight
 * at the wild creature and taps ready buttons twice a second, against every species pair on the
 * live content, as `node scripts/arena-sim.mjs` prints it.
 */

const LEVELS = [5, 10, 20];
const SEEDS = 2;

const winShare = (report: MasherWildReport): number => report.wins / report.fights;
const line = (report: MasherWildReport): string => `level ${report.level}, wild ${report.gap}, turtle ${report.turtle}: ${(100 * winShare(report)).toFixed(1)}% in ${report.meanSeconds.toFixed(1)} s`;

describe('a button-mashing child in wild fights', () => {
  it.each(LEVELS)('at level %i wins at least 85% against a wild creature 1 or 2 levels lower, in 40 s or less on average', (level) => {
    for (const gap of [-2, -1]) {
      const report = masherWildFights({ level, gap, turtle: false, seeds: SEEDS }, content);
      console.info(`masher sim: ${line(report)}`);
      expect(winShare(report)).toBeGreaterThanOrEqual(0.85);
      expect(report.meanSeconds).toBeLessThanOrEqual(40);
    }
  }, 60_000);

  it.each(LEVELS)('at level %i wins at least 60% against a wild creature of the same level', (level) => {
    const report = masherWildFights({ level, gap: 0, turtle: false, seeds: SEEDS }, content);
    console.info(`masher sim: ${line(report)}`);
    expect(winShare(report)).toBeGreaterThanOrEqual(0.6);
  }, 60_000);

  it.each(LEVELS)('at level %i with the turtle on wins at least 95% against a wild creature 1 or 2 levels lower', (level) => {
    for (const gap of [-2, -1]) {
      const report = masherWildFights({ level, gap, turtle: true, seeds: SEEDS }, content);
      console.info(`masher sim: ${line(report)}`);
      expect(winShare(report)).toBeGreaterThanOrEqual(0.95);
    }
  }, 60_000);
});
