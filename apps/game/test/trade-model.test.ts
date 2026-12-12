import { TRADE_SLOTS, type TradeSlot } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { STORY } from '../src/story-content.ts';
import { slotKey, tradeableItems, withCount, withCreature, withItem, withoutSlot } from '../src/trade-model.ts';

const treat: TradeSlot = { item: 'plain-treat', count: 2 };
const first: TradeSlot = { creature: { from: 'team', index: 0 } };

describe('the tray being filled', () => {
  it('adds a creature or an item once, and takes it out on a second tap', () => {
    const one = withCreature([], 'team', 0);
    expect(one).toEqual([first]);
    expect(withCreature(one, 'storage', 0)).toEqual([first, { creature: { from: 'storage', index: 0 } }]);
    expect(withCreature(one, 'team', 0)).toEqual([]);
    expect(withItem(one, 'plain-treat')).toEqual([first, { item: 'plain-treat', count: 1 }]);
    expect(withItem([treat], 'plain-treat')).toEqual([]);
  });

  it('never holds more than TRADE_SLOTS', () => {
    const full = Array.from({ length: TRADE_SLOTS }, (_, index): TradeSlot => ({ creature: { from: 'team', index } }));
    expect(withCreature(full, 'team', TRADE_SLOTS)).toEqual(full);
    expect(withItem(full, 'plain-treat')).toEqual(full);
  });

  it('keeps an item\'s count between one and what the bag holds', () => {
    expect(withCount([first, treat], 'plain-treat', 5, 3)).toEqual([first, { item: 'plain-treat', count: 3 }]);
    expect(withCount([treat], 'plain-treat', 0, 3)).toEqual([{ item: 'plain-treat', count: 1 }]);
  });

  it('takes a slot back by its key', () => {
    expect(withoutSlot([first, treat], slotKey(first))).toEqual([treat]);
    expect(withoutSlot([first, treat], slotKey(treat))).toEqual([first]);
  });
});

describe('what the bag can trade', () => {
  it('offers treats and ingredients the bag holds, never quest items', () => {
    const items = [...STORY.items.values()];
    const quest = items.find((item) => item.kind === 'quest');
    const tradeable = items.filter((item) => item.kind !== 'quest' && STORY.inventory.kinds[item.kind].trade);
    expect(quest).toBeDefined();
    expect(tradeable.length).toBeGreaterThan(0);
    const inventory = [...tradeable.slice(0, 2), ...(quest ? [quest] : [])].map((item) => ({ item: item.id, count: 2 }));
    const offered = tradeableItems([...inventory, { item: 'no-such-item', count: 1 }], STORY).map((entry) => entry.item);
    expect(offered.toSorted()).toEqual(tradeable.slice(0, 2).map((item) => item.id).toSorted());
  });
});
