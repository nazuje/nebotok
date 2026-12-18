import type { ArenaResultMessage, WildResult } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { TURTLE_OFFER_LOSSES, createTurtleOffer } from '../src/arena/turtle-offer.ts';

const ending = (result: WildResult): ArenaResultMessage => ({ fightId: 'f', outcome: { result, tick: 600 }, rewards: [], befriended: null, learned: [], rounds: [], woke: null });
const lost = ending('lost');

describe('the turtle offer', () => {
  it('comes after two wild fights lost in a row, with the turtle setting off', () => {
    expect(TURTLE_OFFER_LOSSES).toBe(2);
    const offers = createTurtleOffer();
    expect(offers.ended(lost, true, false)).toBe(false);
    expect(offers.ended(lost, true, false)).toBe(true);
  });

  it('comes once a session, until reset', () => {
    const offers = createTurtleOffer();
    const answers = Array.from({ length: 6 }, () => offers.ended(lost, true, false));
    expect(answers).toEqual([false, true, false, false, false, false]);
    offers.reset();
    expect([offers.ended(lost, true, false), offers.ended(lost, true, false)]).toEqual([false, true]);
  });

  it('starts counting again after a win or a befriending, and not after leaving or the time running out', () => {
    for (const result of ['won', 'wonByRingOut', 'befriended'] as const) {
      const offers = createTurtleOffer();
      offers.ended(lost, true, false);
      offers.ended(ending(result), true, false);
      expect(offers.ended(lost, true, false)).toBe(false);
    }
    for (const result of ['ran', 'timeUp'] as const) {
      const offers = createTurtleOffer();
      offers.ended(lost, true, false);
      expect(offers.ended(ending(result), true, false)).toBe(false);
      expect(offers.ended(lost, true, false)).toBe(true);
    }
  });

  it('never comes with the turtle on or unknown, nor for a duel or a trainer’s best of 3', () => {
    const on = createTurtleOffer();
    expect([on.ended(lost, true, true), on.ended(lost, true, true), on.ended(lost, true, null)]).toEqual([false, false, false]);
    const rounds = createTurtleOffer();
    expect([rounds.ended(lost, false, false), rounds.ended(lost, false, false), rounds.ended(lost, false, false)]).toEqual([false, false, false]);
  });
});
