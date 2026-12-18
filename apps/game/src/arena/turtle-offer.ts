import type { ArenaResultMessage } from '@nebotok/core';

/** Wild fights lost in a row before the turtle setting is offered. */
export const TURTLE_OFFER_LOSSES = 2;

export type TurtleOffer = {
  /**
   * A fight of your own ended with `result`; `wild` is whether it was a wild fight and `turtle` the
   * player's turtle setting (null before the server has said). Returns whether its result offers the
   * turtle setting.
   */
  ended(result: ArenaResultMessage, wild: boolean, turtle: boolean | null): boolean;
  /** Forgets the lost fights and the offer, as when the player leaves the world. */
  reset(): void;
};

/**
 * Counts the wild fights the player lost in a row: after `TURTLE_OFFER_LOSSES`, with the turtle
 * setting off, the next result offers it, once a session. A win or a befriending starts the count
 * again; leaving a fight, the time running out and best of 3s leave it as it is.
 */
export function createTurtleOffer(): TurtleOffer {
  let losses = 0;
  let offered = false;
  return {
    ended: (result, wild, turtle) => {
      const how = result.outcome?.result;
      if (!wild || how === undefined) return false;
      if (how === 'lost') losses += 1;
      else if (how === 'won' || how === 'wonByRingOut' || how === 'befriended') losses = 0;
      if (offered || turtle !== false || losses < TURTLE_OFFER_LOSSES) return false;
      offered = true;
      return true;
    },
    reset: () => {
      losses = 0;
      offered = false;
    },
  };
}
