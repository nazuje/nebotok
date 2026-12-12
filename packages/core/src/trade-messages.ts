import { z } from 'zod';
import { ContentId } from './content.ts';
import { MAX_ITEM_COUNT } from './creatures.ts';
import { STORAGE_LIMIT } from './save.ts';
import { CREATURE_PLACES, TRADE_SLOTS, type TradeRefusalReason, type TradeSlotView, type TradeStep } from './trade.ts';

/**
 * The world room's trade messages (docs/protocol.md, "Trading"): one player asks another near them,
 * who answers yes or no; then both fill their trays, mark them ready, confirm the swap and the
 * server swaps. The rules are in trade.ts.
 */

/** A player's key in the world state's `players` (their Colyseus session id). */
const PlayerKey = z.string().min(1).max(32);

/** One tray slot: a creature from the player's team or storage, by its place there, or some of one item from the bag. */
export const TradeSlot = z.union([
  z.strictObject({ creature: z.strictObject({ from: z.enum(CREATURE_PLACES), index: z.number().int().min(0).max(STORAGE_LIMIT - 1) }) }),
  z.strictObject({ item: ContentId, count: z.number().int().min(1).max(MAX_ITEM_COUNT) }),
]);
export type TradeSlot = z.infer<typeof TradeSlot>;

/** Each creature place and each item once. */
function slotsOnce(slots: readonly TradeSlot[]): boolean {
  const keys = slots.map((slot) => ('creature' in slot ? `${slot.creature.from}:${slot.creature.index}` : `item:${slot.item}`));
  return new Set(keys).size === keys.length;
}

/** `trade.ask`: asks the player with key `to` to trade. */
export const TradeAskMessage = z.strictObject({ to: PlayerKey });
export type TradeAskMessage = z.infer<typeof TradeAskMessage>;

/** `trade.answer`: the answer to the ask waiting for you. */
export const TradeAnswerMessage = z.strictObject({ yes: z.boolean() });
export type TradeAnswerMessage = z.infer<typeof TradeAnswerMessage>;

/** `trade.cancel`: takes back your ask, or ends the open trade with nothing swapped. */
export const TradeCancelMessage = z.strictObject({});
export type TradeCancelMessage = z.infer<typeof TradeCancelMessage>;

/** `trade.offer`: everything in your tray now, replacing what was there. Clears both ready marks. */
export const TradeOfferMessage = z.strictObject({ slots: z.array(TradeSlot).max(TRADE_SLOTS).refine(slotsOnce, 'each creature and each item once') });
export type TradeOfferMessage = z.infer<typeof TradeOfferMessage>;

/** `trade.ready`: marks your tray ready, or not. */
export const TradeReadyMessage = z.strictObject({ ready: z.boolean() });
export type TradeReadyMessage = z.infer<typeof TradeReadyMessage>;

/** `trade.confirm`: yes on the "swap?" screen. */
export const TradeConfirmMessage = z.strictObject({});
export type TradeConfirmMessage = z.infer<typeof TradeConfirmMessage>;

/** `trade.asked`: `from` (their key in `players`) asks you to trade. */
export type TradeAskedMessage = { readonly from: string };

/**
 * `trade.answered`: the ask between you is over, sent to both players. `yes` when it was accepted and
 * the trade opens (`trade.state` follows); false when it was declined, declined by itself, taken back,
 * or one of you could no longer trade.
 */
export type TradeAnsweredMessage = { readonly yes: boolean };

/** One tray: what is in it, whether its player marked it ready, and (on the "swap?" screen) whether they confirmed. */
export type TradeTray = { readonly slots: readonly TradeSlotView[]; readonly ready: boolean; readonly confirmed: boolean };

/** Why the trays as they are cannot be swapped, and whether it is about your side (`mine`) or theirs. */
export type TradeBlock = { readonly reason: Exclude<TradeRefusalReason, 'invalid'>; readonly mine: boolean };

/**
 * `trade.state`: the open trade with the player whose key is `with`, sent to both after every change:
 * the step, your tray (with your `offer` as you sent it) and theirs, and `blocked` when the trays as
 * they are would be refused (core `applyTrade`), so ready waits until it is fixed.
 */
export type TradeStateMessage = {
  readonly with: string;
  readonly step: TradeStep;
  readonly mine: TradeTray & { readonly offer: readonly TradeSlot[] };
  readonly theirs: TradeTray;
  readonly blocked: TradeBlock | null;
};

/** `trade.done`: the swap happened. What you gave and what you got, as the player who has each now holds it. `progress` follows. */
export type TradeDoneMessage = { readonly gave: readonly TradeSlotView[]; readonly got: readonly TradeSlotView[] };

/**
 * Why an open trade ended with nothing swapped: a player tapped the cross (`cancelled`), left, was
 * replaced or the room closed (`left`), you walked out of reach (`tooFar`), a battle or a talk started,
 * nothing changed for `TRADE_IDLE_MS` (`idle`), or the server could not save the swap (`failed`).
 */
export const TRADE_END_REASONS = ['cancelled', 'left', 'tooFar', 'battle', 'talk', 'idle', 'failed'] as const;
export type TradeEndReason = (typeof TRADE_END_REASONS)[number];

/** `trade.ended`: the open trade is over and nothing was swapped. */
export type TradeEndedMessage = { readonly reason: TradeEndReason };
