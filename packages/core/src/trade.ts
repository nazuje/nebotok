import type { Placed } from './islands.ts';
import { addCreature, itemCount, markBefriended, needsStarter, type Progress } from './creatures.ts';
import { giveItems, takeItems, type BagRules, type ItemCount } from './inventory.ts';
import { CourierName } from './profile.ts';
import type { CreatureInstance } from './save.ts';
import type { TradeSlot } from './trade-messages.ts';

/**
 * Trades between two players (docs/design.md, "Together"; docs/protocol.md, "Trading"): who may ask
 * whom, which offers are allowed, and the swap itself. Every function here is pure. The server holds
 * the open trade and calls `applyTrade` when both players have confirmed.
 */

/** Each player offers at most this many slots: a creature or a stack of one item each. */
export const TRADE_SLOTS = 3;
/** Another courier can be asked from this many tiles away or nearer, along either axis, and the trade ends beyond it. */
export const TRADE_REACH = 4;
/** An ask with no answer this long declines by itself. */
export const TRADE_ANSWER_MS = 20_000;
/** After a no, no answer or a take-back the same two players wait this long before either asks the other again. */
export const TRADE_PAUSE_MS = 30_000;
/** An open trade ends after this long without a change. */
export const TRADE_IDLE_MS = 180_000;

/** Where an offered creature comes from. */
export const CREATURE_PLACES = ['team', 'storage'] as const;
export type CreaturePlace = (typeof CREATURE_PLACES)[number];

/** The two steps of an open trade: picking what goes in the trays, then the "swap?" screen. */
export const TRADE_STEPS = ['pick', 'confirm'] as const;
export type TradeStep = (typeof TRADE_STEPS)[number];

/** Why two offers cannot be swapped: an offer that does not fit its player, both trays empty, or what one player would have afterwards. */
export const TRADE_REFUSALS = ['invalid', 'empty', 'noStanding', 'full', 'bagFull'] as const;
export type TradeRefusalReason = (typeof TRADE_REFUSALS)[number];

/** 0 for the player who asked (`a`), 1 for the other (`b`). */
export type TradeSide = 0 | 1;

/** A refused trade: the reason, and the side whose offer or progress it is about (null for an empty trade). */
export type TradeRefusal = { readonly reason: TradeRefusalReason; readonly side: TradeSide | null };

/** One side of a trade: their progress and the courier name a creature they give away remembers. */
export type Trader = { readonly progress: Progress; readonly name: string };

/** A creature as a trade tray shows it. */
export type TradeCreatureView = { readonly species: string; readonly level: number; readonly nickname: string | null; readonly firstFriend: string | null };

/** One tray slot as both players see it: a creature, or some of one item. */
export type TradeSlotView = { readonly creature: TradeCreatureView } | { readonly item: string; readonly count: number };

/**
 * A finished swap: both players' progress afterwards, and what each side gave, as the player who got
 * it now holds it (with its first friend), in the order offered.
 */
export type TradeSwap = { readonly ok: true; readonly a: Progress; readonly b: Progress; readonly gave: readonly [readonly TradeSlotView[], readonly TradeSlotView[]] };

export type TradeResult = TradeSwap | { readonly ok: false; readonly refusal: TradeRefusal };

/** Whether two couriers are on the same island and near enough to trade. */
export const inTradeReach = (from: Placed, to: Placed): boolean => from.map === to.map && Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y)) <= TRADE_REACH;

/** A player who has not chosen a starter yet cannot trade: a gift would take the place of their starter. */
export const canTrade = (progress: Progress): boolean => !needsStarter(progress);

/** Whether items of this id may be traded: content has it, its kind is marked `trade` in inventory.json, and it is never a quest item. */
export function isTradeable(item: string, rules: BagRules): boolean {
  const kind = rules.items.get(item)?.kind;
  return kind !== undefined && kind !== 'quest' && rules.inventory.kinds[kind].trade;
}

const creatureKey = (from: CreaturePlace, index: number) => `${from}:${index}`;

/**
 * Whether the player can give everything in `offer` now: at most `TRADE_SLOTS` slots, each creature
 * at its place once, and each item tradeable, once, and in the bag in at least that count. An empty
 * offer fits (a gift is one empty tray).
 */
export function validOffer(progress: Progress, offer: readonly TradeSlot[], rules: BagRules): boolean {
  if (offer.length > TRADE_SLOTS) return false;
  const seen = new Set<string>();
  for (const slot of offer) {
    if ('creature' in slot) {
      const { from, index } = slot.creature;
      const list = from === 'team' ? progress.team : progress.storage;
      if (!Number.isInteger(index) || index < 0 || index >= list.length) return false;
      const key = creatureKey(from, index);
      if (seen.has(key)) return false;
      seen.add(key);
    } else {
      const { item, count } = slot;
      if (!Number.isInteger(count) || count < 1 || !isTradeable(item, rules) || itemCount(progress, item) < count) return false;
      const key = `item:${item}`;
      if (seen.has(key)) return false;
      seen.add(key);
    }
  }
  return true;
}

const creatureView = ({ species, level, nickname, firstFriend }: CreatureInstance): TradeCreatureView => ({ species, level, nickname: nickname ?? null, firstFriend: firstFriend ?? null });

/** The offered creature at a slot, or undefined when there is none there. */
function offeredCreature(progress: Progress, slot: TradeSlot): CreatureInstance | undefined {
  if (!('creature' in slot)) return undefined;
  const { from, index } = slot.creature;
  return (from === 'team' ? progress.team : progress.storage)[index];
}

/** An offer as the trays show it. Slots naming no creature are left out; check the offer with `validOffer` first. */
export function tradeSlotViews(progress: Progress, offer: readonly TradeSlot[]): TradeSlotView[] {
  return offer.flatMap((slot): TradeSlotView[] => {
    if (!('creature' in slot)) return [{ item: slot.item, count: slot.count }];
    const creature = offeredCreature(progress, slot);
    return creature ? [{ creature: creatureView(creature) }] : [];
  });
}

/** What one side gives: its progress without them, and the creatures and items, in the order offered. */
type Given = { readonly progress: Progress; readonly creatures: readonly CreatureInstance[]; readonly items: readonly ItemCount[] };

/** Takes a valid offer out of the player's progress. Creatures leave each list from the highest index down, so the lower indexes still name the creatures offered. */
function giveAway(progress: Progress, offer: readonly TradeSlot[]): Given {
  const creatures = offer.flatMap((slot) => offeredCreature(progress, slot) ?? []);
  const leaving = (place: CreaturePlace) =>
    offer
      .flatMap((slot) => ('creature' in slot && slot.creature.from === place ? [slot.creature.index] : []))
      .toSorted((x, y) => y - x);
  let team = [...progress.team];
  let storage = [...progress.storage];
  for (const index of leaving('team')) team = team.toSpliced(index, 1);
  for (const index of leaving('storage')) storage = storage.toSpliced(index, 1);
  let next: Progress = { ...progress, team, storage };
  const items: ItemCount[] = [];
  for (const slot of offer) {
    if ('creature' in slot) continue;
    const taken = takeItems(next, slot.item, slot.count);
    if (!taken) throw new RangeError(`giveAway() was given an offer of ${slot.count} "${slot.item}" the player does not have; check it with validOffer first`);
    next = taken;
    items.push({ item: slot.item, count: slot.count });
  }
  return { progress: next, creatures, items };
}

/** A traded creature remembers the courier who gave it away the first time; after that, never another. */
function withFirstFriend(creature: CreatureInstance, giver: string): CreatureInstance {
  if (creature.firstFriend !== undefined || !CourierName.safeParse(giver).success) return creature;
  return { ...creature, firstFriend: giver };
}

/** Gives what the other side gave: creatures onto the end of the team, then into storage, and items into the bag, all or nothing. */
function receive(progress: Progress, given: Given, giver: string, rules: BagRules): { readonly progress: Progress; readonly creatures: readonly CreatureInstance[] } | Exclude<TradeRefusalReason, 'invalid' | 'empty'> {
  let next = progress;
  const creatures: CreatureInstance[] = [];
  for (const creature of given.creatures) {
    const friend = withFirstFriend(creature, giver);
    const placed = addCreature(next, friend);
    if (!placed) return 'full';
    next = markBefriended(placed.progress, friend.species);
    creatures.push(friend);
  }
  const gift = giveItems(next, given.items, rules);
  if (gift.extra.length > 0) return 'bagFull';
  if (!gift.progress.team.some((creature) => creature.hp > 0)) return 'noStanding';
  return { progress: gift.progress, creatures };
}

const refuse = (reason: TradeRefusalReason, side: TradeSide | null): TradeResult => ({ ok: false, refusal: { reason, side } });

/** What a side gave, in its offer's order, with each creature as the other side now holds it. */
function gaveViews(offer: readonly TradeSlot[], creatures: readonly CreatureInstance[]): TradeSlotView[] {
  let next = 0;
  return offer.map((slot): TradeSlotView => {
    if (!('creature' in slot)) return { item: slot.item, count: slot.count };
    const creature = creatures[next];
    next += 1;
    if (!creature) throw new RangeError('gaveViews() needs one received creature for each creature slot');
    return { creature: creatureView(creature) };
  });
}

/**
 * Swaps `offerA` from `a` for `offerB` from `b`, all at once, or refuses the whole trade and changes
 * nothing. Refused when an offer does not fit its player (`validOffer`) or a player has no creature
 * yet (`invalid`), when both trays are empty (`empty`), or when afterwards either player would have no
 * standing creature on their team (`noStanding`), more creatures than the team and storage hold
 * (`full`) or more of an item than its stack holds (`bagFull`). Both sides give before either
 * receives, so an item in both trays and a whole team given for standing creatures work out. A
 * received creature keeps everything it had, goes onto the end of the team or else into storage,
 * marks its species seen and befriended, and remembers the giver as its first friend unless it
 * already has one.
 */
export function applyTrade(a: Trader, b: Trader, offerA: readonly TradeSlot[], offerB: readonly TradeSlot[], rules: BagRules): TradeResult {
  if (!canTrade(a.progress) || !validOffer(a.progress, offerA, rules)) return refuse('invalid', 0);
  if (!canTrade(b.progress) || !validOffer(b.progress, offerB, rules)) return refuse('invalid', 1);
  if (offerA.length === 0 && offerB.length === 0) return refuse('empty', null);
  const fromA = giveAway(a.progress, offerA);
  const fromB = giveAway(b.progress, offerB);
  const toA = receive(fromA.progress, fromB, b.name, rules);
  if (typeof toA === 'string') return refuse(toA, 0);
  const toB = receive(fromB.progress, fromA, a.name, rules);
  if (typeof toB === 'string') return refuse(toB, 1);
  return { ok: true, a: toA.progress, b: toB.progress, gave: [gaveViews(offerA, toB.creatures), gaveViews(offerB, toA.creatures)] };
}
