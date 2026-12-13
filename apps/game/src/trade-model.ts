import { MAX_TEAM, TRADE_SLOTS, isTradeable, type BagRules, type CreaturePlace, type ItemCount, type StringId, type TradeBlock, type TradeEndReason, type TradeSlot, type TradeSlotView } from '@nebotok/core';

/**
 * The trade screen's pure helpers (docs/protocol.md, "Trading"): the tray you are filling as the
 * page holds it before the server answers, and the words of each block and end.
 */

/** Each creature place and each item once in a tray, as the server wants it. */
export const slotKey = (slot: TradeSlot): string => ('creature' in slot ? `${slot.creature.from}:${slot.creature.index}` : `item:${slot.item}`);

const toggled = (offer: readonly TradeSlot[], slot: TradeSlot): TradeSlot[] => {
  const key = slotKey(slot);
  if (offer.some((each) => slotKey(each) === key)) return offer.filter((each) => slotKey(each) !== key);
  return offer.length < TRADE_SLOTS ? [...offer, slot] : [...offer];
};

/** The creature at `index` of `from` goes into the tray, or comes out when it is in already. A full tray stays as it is. */
export const withCreature = (offer: readonly TradeSlot[], from: CreaturePlace, index: number): TradeSlot[] => toggled(offer, { creature: { from, index } });

/** One of `item` goes into the tray, or the whole stack offered comes out when it is in already. */
export const withItem = (offer: readonly TradeSlot[], item: string): TradeSlot[] => toggled(offer, { item, count: 1 });

/** The tray with `item` offered `count` times, kept between 1 and `most` (what the bag holds). */
export function withCount(offer: readonly TradeSlot[], item: string, count: number, most: number): TradeSlot[] {
  const kept = Math.max(1, Math.min(most, Math.round(count)));
  return offer.map((slot) => ('item' in slot && slot.item === item ? { item, count: kept } : slot));
}

/** The tray without the slot whose key is `key`: a tap on a slot takes it back. */
export const withoutSlot = (offer: readonly TradeSlot[], key: string): TradeSlot[] => offer.filter((slot) => slotKey(slot) !== key);

/** The items in `inventory` that may be traded, with how many the bag holds, in the bag screen's order. */
export function tradeableItems(inventory: readonly ItemCount[], rules: BagRules): ItemCount[] {
  const held = new Map(inventory.map((entry) => [entry.item, entry.count]));
  return rules.inventory.order.flatMap((kind) =>
    [...rules.items.values()].flatMap((item) => {
      const count = held.get(item.id) ?? 0;
      return item.kind === kind && count > 0 && isTradeable(item.id, rules) ? [{ item: item.id, count }] : [];
    }),
  );
}

/**
 * How many of the creatures `got` in a swap went into storage, as core `applyTrade` places them: the
 * creatures `offer` gave from the team leave it first, then each one got fills the team up to
 * MAX_TEAM and the rest go to storage. `teamBefore` is the team's size before the swap. The stored
 * ones are the last creatures of `got`.
 */
export function storedOnArrival(teamBefore: number, offer: readonly TradeSlot[], got: readonly TradeSlotView[]): number {
  const gave = offer.filter((slot) => 'creature' in slot && slot.creature.from === 'team').length;
  const arriving = got.filter((slot) => 'creature' in slot).length;
  return Math.max(0, arriving - Math.max(0, MAX_TEAM - (teamBefore - gave)));
}

/** A creature's first friend as this player should see it: nobody when it is the player's own courier, who traded it away and got it back. */
export const friendShown = (firstFriend: string | null | undefined, viewer: string | null): string | null => (firstFriend && firstFriend !== viewer ? firstFriend : null);

/** The trade's sounds, short and soft: an ask, a no, a slot filled, a tray ready and the swap. */
export const TRADE_SOUNDS = { asked: 'world.trade.asked', declined: 'world.trade.declined', slot: 'world.trade.slot', ready: 'world.trade.ready', done: 'world.trade.done' } as const;

/** What a block says about the trays, and the line a picture of it is read with. */
export const BLOCKED_LINES: Readonly<Record<TradeBlock['reason'], StringId>> = {
  empty: 'trade.blocked.empty',
  noStanding: 'trade.blocked.noStanding',
  full: 'trade.blocked.full',
  bagFull: 'trade.blocked.bagFull',
};

/** The toast each end of an open trade shows. */
export const ENDED_LINES: Readonly<Record<TradeEndReason, StringId>> = {
  cancelled: 'trade.ended.cancelled',
  left: 'trade.ended.left',
  tooFar: 'trade.ended.tooFar',
  battle: 'trade.ended.battle',
  talk: 'trade.ended.talk',
  idle: 'trade.ended.idle',
  failed: 'trade.ended.failed',
};
