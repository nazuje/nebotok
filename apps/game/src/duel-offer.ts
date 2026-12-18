import { CLIENT_MESSAGES, canDuel, type Refused, type StringId, type TeamCreature } from '@nebotok/core';

/**
 * What the player card offers for a duel: nothing while arena fights are off or the other courier
 * stands too far, the two asks, or the asks dimmed (`needThree`) while your own team lacks the
 * standing creatures a duel needs, so a tap explains why instead of asking.
 */
export type DuelOffer = 'none' | 'ready' | 'needThree';

export function duelOffer(arena: boolean, inReach: boolean, team: readonly TeamCreature[]): DuelOffer {
  if (!arena || !inReach) return 'none';
  return canDuel(team) ? 'ready' : 'needThree';
}

/** A note the duel card shows in place of a toast: your team cannot duel, or the courier you asked might not be able to. */
export type DuelNote = 'needThree' | 'theyCannot';

export const NOTE_LINES: Readonly<Record<DuelNote, StringId>> = { needThree: 'duel.needThree', theyCannot: 'duel.theyCannot' };

/**
 * Whether the duel card explains this refusal with a note instead of the plain "Not now" toast. The
 * server answers `notNow` to an ask whatever the other courier's reason (fewer than three standing,
 * busy, or a pause after a no), so the note says only that they might not be able to.
 */
export const duelCardExplains = (refused: Refused): boolean => refused.request === CLIENT_MESSAGES.duelAsk && refused.reason === 'notNow';
