import type { BattleContent } from './battle/content.ts';
import { MOVES_PER_CREATURE } from './battle/state.ts';
import type { Species } from './content.ts';
import type { Progress } from './creatures.ts';
import type { CreatureInstance } from './save.ts';

/**
 * Every move a creature of `species` at `level` has learned, in learnset order: its species' level-1
 * moves, then each learnset entry at or below `level`. Worked out from the level, never stored, so a
 * move forgotten for another one in a turn battle still counts. Only moves moves.json has.
 */
export function learnedMoves(species: Species, level: number, content: Pick<BattleContent, 'moves'>): string[] {
  const learnset = (species.learnset ?? []).filter((entry) => entry.level <= level).map((entry) => entry.move);
  return [...new Set([...species.moves, ...learnset])].filter((id) => content.moves.has(id));
}

/** What a creature got from growing: its moves now, the moves added to them, and the moves it must choose about, in learnset order. */
export type MoveLearning = {
  readonly creature: CreatureInstance;
  readonly learned: readonly string[];
  readonly offered: readonly string[];
};

/** A move a team creature learned: `index` is its team place. */
export type TeamMove = { readonly index: number; readonly move: string };

/**
 * A move a team creature may learn by forgetting one of its four: `index` is its team place, and
 * `species` the creature's species when it was offered, since the place can hold another creature
 * by the time the player answers (a trade, for one).
 */
export type PendingMove = TeamMove & { readonly species: string };

/**
 * The moves a creature learns by growing from `before` to `after` (the same creature, as `gainXp`
 * returns it): every learnset move above its old level, up to and including its new one, that it
 * does not know yet, in learnset order. While it knows fewer than MOVES_PER_CREATURE moves each is
 * added at once; the rest are offered, for the player to forget a move for or skip.
 */
export function learnMoves(before: CreatureInstance, after: CreatureInstance, content: BattleContent): MoveLearning {
  const learnset = before.species === after.species ? (content.species.get(after.species)?.learnset ?? []) : [];
  const moves = [...after.moves];
  const learned: string[] = [];
  const offered: string[] = [];
  for (const { level, move } of learnset) {
    if (level <= before.level || level > after.level || moves.includes(move) || offered.includes(move)) continue;
    if (moves.length < MOVES_PER_CREATURE) {
      moves.push(move);
      learned.push(move);
    } else offered.push(move);
  }
  return { creature: learned.length > 0 ? { ...after, moves } : after, learned, offered };
}

/**
 * `learnMoves` for a whole team, place by place: `before` and `after` are the same team before and
 * after it gained experience (`awardXp`). Returns the team with the moves learned at once, those
 * moves, and the moves to offer, in team order and then learnset order.
 */
export function learnTeamMoves(before: readonly CreatureInstance[], after: readonly CreatureInstance[], content: BattleContent): { readonly team: CreatureInstance[]; readonly learned: TeamMove[]; readonly offers: PendingMove[] } {
  const learned: TeamMove[] = [];
  const offers: PendingMove[] = [];
  const team = after.map((creature, index) => {
    const was = before[index];
    if (!was) return creature;
    const learning = learnMoves(was, creature, content);
    learned.push(...learning.learned.map((move) => ({ index, move })));
    offers.push(...learning.offered.map((move) => ({ index, move, species: creature.species })));
    return learning.creature;
  });
  return { team, learned, offers };
}

/**
 * The creature after the player's answer to an offered move: `forget` is the slot of the move it
 * gives up, and the new move takes that slot; null skips the new move. Null when the answer cannot
 * be done: the slot is empty, or it already knows the move.
 */
export function chooseMove(creature: CreatureInstance, move: string, forget: number | null): CreatureInstance | null {
  if (forget === null) return creature;
  if (!Number.isInteger(forget) || forget < 0 || forget >= creature.moves.length || creature.moves.includes(move)) return null;
  return { ...creature, moves: creature.moves.with(forget, move) };
}

/** Whether the team place of an offered move still holds a creature of the species it was offered to. */
export const offerFits = (progress: Progress, pending: PendingMove): boolean => progress.team[pending.index]?.species === pending.species;

/** `chooseMove` for the team creature at `pending.index`. Null when there is none there, it is not of the species offered to, or the answer cannot be done. */
export function answerMove(progress: Progress, pending: PendingMove, forget: number | null): Progress | null {
  const creature = offerFits(progress, pending) ? progress.team[pending.index] : undefined;
  const chosen = creature ? chooseMove(creature, pending.move, forget) : null;
  if (!chosen) return null;
  return chosen === creature ? progress : { ...progress, team: progress.team.with(pending.index, chosen) };
}
