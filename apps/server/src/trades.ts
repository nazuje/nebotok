import {
  TRADE_ANSWER_MS,
  TRADE_PAUSE_MS,
  applyTrade,
  tradeSlotViews,
  type BagRules,
  type RefusalReason,
  type TradeBlock,
  type TradeRefusal,
  type TradeSide,
  type TradeSlot,
  type TradeStateMessage,
  type TradeStep,
  type Trader,
} from '@nebotok/core';
import { createAskDesk, type Ask } from './asks.ts';

/**
 * Trades in a world room (docs/protocol.md, "Trading"): the asks waiting for an answer, and the open
 * trades with their trays, ready marks and step. Like asks, open trades live only in memory: nothing
 * changes hands until the room swaps them (core `applyTrade`) and saves both players at once.
 */

export type TradeAsk = Ask;

export const createTradeAsks = () => createAskDesk<TradeAsk>({ answerMs: TRADE_ANSWER_MS, pauseMs: TRADE_PAUSE_MS });

/**
 * An open trade, shared by both traders' seats: side 0 asked, side 1 said yes. Each offer is the tray
 * as its player sent it, by places in their team and storage, which stay put while the trade is open.
 */
export type OpenTrade = {
  /** Counted across the room, for the log. */
  readonly id: number;
  readonly sessions: readonly [string, string];
  readonly players: readonly [number, number];
  step: TradeStep;
  offers: [readonly TradeSlot[], readonly TradeSlot[]];
  ready: [boolean, boolean];
  confirmed: [boolean, boolean];
  /** When either player last changed it, by the room's clock: a trade left alone for `TRADE_IDLE_MS` ends. */
  changedAt: number;
};

/** The trade an accepted ask opens: both trays empty, picking. */
export function openTrade(id: number, ask: TradeAsk, at: number): OpenTrade {
  return { id, sessions: [ask.from, ask.to], players: [ask.fromPlayer, ask.toPlayer], step: 'pick', offers: [[], []], ready: [false, false], confirmed: [false, false], changedAt: at };
}

export const sideOf = (trade: OpenTrade, sessionId: string): TradeSide => (trade.sessions[0] === sessionId ? 0 : 1);

export const otherSide = (side: TradeSide): TradeSide => (side === 0 ? 1 : 0);

/** Something changed: both ready marks and confirmations clear, and the trade is back to picking. */
export function backToPick(trade: OpenTrade, at: number) {
  trade.step = 'pick';
  trade.ready = [false, false];
  trade.confirmed = [false, false];
  trade.changedAt = at;
}

/**
 * Why the trays as they are would be refused (core `applyTrade`), or null when they would swap. An
 * offer that no longer fits its player is taken out of the tray first, back to picking, so the
 * trays never show something that cannot be given.
 */
export function tradeRefusal(trade: OpenTrade, parties: readonly [Trader, Trader], rules: BagRules, at: number): TradeRefusal | null {
  const result = applyTrade(parties[0], parties[1], trade.offers[0], trade.offers[1], rules);
  if (result.ok) return null;
  const { reason, side } = result.refusal;
  if (reason !== 'invalid' || side === null || trade.offers[side].length === 0) return result.refusal;
  // Each call empties one more tray, so this goes at most two deep.
  trade.offers[side] = [];
  backToPick(trade, at);
  return tradeRefusal(trade, parties, rules, at);
}

/** `blocked` in `trade.state` for `side`: an empty trade is about both trays; `invalid` never shows, since the trays cannot hold it. */
function blockFor(refusal: TradeRefusal | null, side: TradeSide): TradeBlock | null {
  if (refusal === null || refusal.reason === 'invalid') return null;
  return { reason: refusal.reason, mine: refusal.side === null || refusal.side === side };
}

/** Why `trade.ready` from `side` is refused while the trays would be refused: the reason when it is about their own side, else `notNow`. */
export function readyRefusal(refusal: TradeRefusal, side: TradeSide): RefusalReason {
  const { reason } = refusal;
  return refusal.side === side && (reason === 'noStanding' || reason === 'full' || reason === 'bagFull') ? reason : 'notNow';
}

/** `trade.state` for `side`, with the other trader's session key and both trays as the players hold them now. */
export function tradeState(trade: OpenTrade, side: TradeSide, parties: readonly [Trader, Trader], refusal: TradeRefusal | null): TradeStateMessage {
  const other = otherSide(side);
  const tray = (each: TradeSide) => ({ slots: tradeSlotViews(parties[each].progress, trade.offers[each]), ready: trade.ready[each], confirmed: trade.confirmed[each] });
  return {
    with: trade.sessions[other],
    step: trade.step,
    mine: { ...tray(side), offer: trade.offers[side] },
    theirs: tray(other),
    blocked: blockFor(refusal, side),
  };
}
