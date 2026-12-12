import { DUEL_ANSWER_MS, DUEL_PAUSE_MS } from '@nebotok/core';
import { createAskDesk, type Ask } from './asks.ts';

/**
 * The duel asks waiting for an answer in a world room, and the pause after a no or a take-back
 * (docs/protocol.md, "Arena fights"). How asks work is in asks.ts.
 */

/** A duel ask, and whether the asker wants the even-match setting. */
export type DuelAsk = Ask & { readonly even: boolean };

export const createDuelDesk = () => createAskDesk<DuelAsk>({ answerMs: DUEL_ANSWER_MS, pauseMs: DUEL_PAUSE_MS });

export type DuelDesk = ReturnType<typeof createDuelDesk>;
