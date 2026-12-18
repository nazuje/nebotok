import { CLIENT_MESSAGES, newCreature, type TeamCreature } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { duelCardExplains, duelOffer } from '../src/duel-offer.ts';
import { CONTENT } from '../src/battle-content.ts';

const member = (hp = 10): TeamCreature => ({ ...newCreature('glowbun', 5, CONTENT), hp, learned: [] });
const team = (standing: number, fainted = 0): TeamCreature[] => [...Array.from({ length: standing }, () => member()), ...Array.from({ length: fainted }, () => member(0))];

describe('the duel offer on the player card', () => {
  it('offers both asks with three standing creatures', () => {
    expect(duelOffer(true, true, team(3))).toBe('ready');
    expect(duelOffer(true, true, team(5, 1))).toBe('ready');
  });

  it('dims the asks while fewer than three can fight, fainted ones not counting', () => {
    expect(duelOffer(true, true, team(2))).toBe('needThree');
    expect(duelOffer(true, true, team(2, 2))).toBe('needThree');
    expect(duelOffer(true, true, [])).toBe('needThree');
  });

  it('offers no duel with arena fights off or the other courier too far, whatever the team', () => {
    expect(duelOffer(false, true, team(3))).toBe('none');
    expect(duelOffer(true, false, team(3))).toBe('none');
    expect(duelOffer(false, false, team(1))).toBe('none');
  });
});

describe('a refused duel ask', () => {
  it('is the duel card\'s to explain when it is "not now"', () => {
    expect(duelCardExplains({ request: CLIENT_MESSAGES.duelAsk, reason: 'notNow' })).toBe(true);
  });

  it('leaves other reasons and other requests to the toast', () => {
    expect(duelCardExplains({ request: CLIENT_MESSAGES.duelAsk, reason: 'tooFar' })).toBe(false);
    expect(duelCardExplains({ request: CLIENT_MESSAGES.duelAsk, reason: 'inBattle' })).toBe(false);
    expect(duelCardExplains({ request: CLIENT_MESSAGES.duelAnswer, reason: 'notNow' })).toBe(false);
    expect(duelCardExplains({ request: CLIENT_MESSAGES.tradeAsk, reason: 'notNow' })).toBe(false);
  });
});
