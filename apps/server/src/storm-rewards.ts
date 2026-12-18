import type { StormKind } from '@nebotok/core';

/** The most storm rewards one profile can be owed at once; a fifth drops the oldest ordinary one first. */
export const MAX_OWED_REWARDS = 4;

/** A reward a helper is owed: the kind of storm and its island, and `at`, when it ended. */
export type OwedReward = { readonly kind: StormKind; readonly island: string; readonly at: number };

/**
 * Storm rewards each profile helped earn and has not had yet, because they were busy or had left,
 * in the order the storms ended. A later storm never overwrites an earlier one: a great storm's reward
 * carries a chapter step. Kept only in the room's memory, like the storm itself.
 */
export type OwedRewards = {
  owe(playerId: number, reward: OwedReward): void;
  /** The oldest reward owed to `playerId`, forgotten, or undefined. */
  shift(playerId: number): OwedReward | undefined;
  /** The oldest reward owed to `playerId`, kept, or undefined. */
  peek(playerId: number): OwedReward | undefined;
  /** Every reward owed to `playerId`, oldest first, kept. */
  all(playerId: number): readonly OwedReward[];
  /** How many profiles are owed something. */
  readonly size: number;
};

export function createOwedRewards(): OwedRewards {
  const owed = new Map<number, OwedReward[]>();
  return {
    owe(playerId, reward) {
      const list = [...(owed.get(playerId) ?? []), reward];
      while (list.length > MAX_OWED_REWARDS) {
        const ordinary = list.findIndex((each) => each.kind === 'storm');
        list.splice(Math.max(ordinary, 0), 1);
      }
      owed.set(playerId, list);
    },
    shift(playerId) {
      const [first, ...rest] = owed.get(playerId) ?? [];
      if (rest.length === 0) owed.delete(playerId);
      else owed.set(playerId, rest);
      return first;
    },
    peek: (playerId) => owed.get(playerId)?.[0],
    all: (playerId) => owed.get(playerId) ?? [],
    get size() {
      return owed.size;
    },
  };
}
