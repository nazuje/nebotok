import { maxHpAt } from '../battle/damage.ts';
import { defaultLoadout } from '../loadout.ts';
import type { WildFightSetup, WildResult } from './fight-state.ts';
import { TICKS_PER_SECOND } from './fixed.ts';
import { MASHER, mindWildFight, wildFightMind, wildLoadout } from './mind.ts';
import type { FightContent } from './rules.ts';
import type { ArenaLoadout } from './state.ts';

/**
 * How a young child fares in wild fights (docs/arena.md, "Balance targets"): `MASHER` plays one
 * full-health creature of every species against a wild creature of every species, the wild one
 * playing the mind the arena room gives it (`wildFightMind`). For `scripts/arena-sim.mjs` and its
 * property test.
 */

export type MasherWildOptions = {
  /** The level of the child's creature. */
  readonly level: number;
  /** The wild creature's level minus the child's: -2 is two levels below. */
  readonly gap: number;
  /** The player's turtle setting. */
  readonly turtle: boolean;
  /** Fights for each pair of species. */
  readonly seeds: number;
};

export type MasherWildReport = MasherWildOptions & {
  readonly fights: number;
  /** Fights the child won: the wild creature knocked out or rung out. */
  readonly wins: number;
  readonly ringOuts: number;
  readonly timeUps: number;
  readonly meanSeconds: number;
};

const WINS: ReadonlySet<WildResult> = new Set(['won', 'wonByRingOut', 'befriended']);

/** A wild fight of `species` at `level`, with no treats, against `wild` at `wildLevel`. */
function setupOf(seed: string, species: string, wild: string, level: number, wildLevel: number, turtle: boolean, content: FightContent): WildFightSetup {
  const owned = content.species.get(species);
  if (!owned) throw new RangeError(`arena: no species "${species}"`);
  const loadout = [...defaultLoadout({ species, level }, content)] as ArenaLoadout;
  return {
    mode: 'wild',
    seed,
    team: [{ place: 0, hp: maxHpAt(owned, level), fighter: { id: 'a1', species, level, loadout, turtle, computer: false } }],
    wild: { id: 'b1', species: wild, level: wildLevel, loadout: wildLoadout(wild, wildLevel, content), turtle: false, computer: true },
    treats: [],
  };
}

/** `MASHER` against every species pair, `seeds` fights each, with the wild creature `gap` levels from the child's. */
export function masherWildFights(options: MasherWildOptions, content: FightContent): MasherWildReport {
  const { level, gap, turtle, seeds } = options;
  const wildLevel = Math.max(1, level + gap);
  const species = [...content.species.keys()].toSorted();
  let fights = 0;
  let wins = 0;
  let ringOuts = 0;
  let timeUps = 0;
  let ticks = 0;
  for (const mine of species) {
    for (const wild of species) {
      for (let seed = 0; seed < seeds; seed += 1) {
        const setup = setupOf(`${mine}:${wild}:${level}:${gap}:${seed}`, mine, wild, level, wildLevel, turtle, content);
        const { outcome } = mindWildFight(setup, [MASHER, wildFightMind(setup, turtle, content.arena)], content);
        if (!outcome) throw new RangeError('arena: a wild fight ended without an outcome');
        fights += 1;
        ticks += outcome.tick;
        if (WINS.has(outcome.result)) wins += 1;
        if (outcome.result === 'wonByRingOut') ringOuts += 1;
        if (outcome.result === 'timeUp') timeUps += 1;
      }
    }
  }
  return { ...options, fights, wins, ringOuts, timeUps, meanSeconds: fights === 0 ? 0 : ticks / fights / TICKS_PER_SECOND };
}
