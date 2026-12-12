import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_TEAM, STORAGE_LIMIT, TRADE_SLOTS, applyTrade, emptyProgress, validOffer, type CreatureInstance, type ItemCount, type Progress, type TradeSlot, type Trader } from '../../src/index.ts';
import { storyContent } from '../support/story-content.ts';

const POOL: readonly CreatureInstance[] = [
  { species: 'glowbun', level: 15, xp: 20, hp: 46, moves: ['sun-tap', 'sun-ray', 'storm-tap', 'sun-call'], loadout: ['storm-tap', 'sun-wallop', 'sun-call'] },
  { species: 'pinwhirl', level: 8, xp: 4, hp: 28, moves: ['gust-push', 'twirl', 'gale-tap', 'gale-call'], loadout: ['gale-tap', 'twirl', null], nickname: 'Vrtavka' },
  { species: 'snowsnoot', level: 3, xp: 0, hp: 17, moves: ['snow-puff', 'icicle-poke', 'rain-tap', 'frost-call'], loadout: ['snow-puff', null, null], firstFriend: 'Mavrica' },
];
/** Tradeable items and one quest item, so offers of every kind come up. */
const ITEMS = ['plain-treat', 'sun-treat', 'cloudberry', 'hello-note'];

/** A creature from the pool, now and then fainted. */
const creature = fc.record({ base: fc.constantFrom(...POOL), fainted: fc.integer({ min: 0, max: 3 }) }).map(({ base, fainted }): CreatureInstance => Object.assign(structuredClone(base), { hp: fainted === 0 ? 0 : base.hp }));

const bag = fc
  .uniqueArray(fc.record({ item: fc.constantFrom(...ITEMS), count: fc.oneof(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 90, max: 99 })) }), { selector: (entry) => entry.item, maxLength: ITEMS.length })
  .map((entries) => entries.map((entry): ItemCount => (entry.item === 'hello-note' ? { item: entry.item, count: 1 } : entry)));

/** Nicknames each creature by its side, list and place, so it can be followed through a trade. */
function tagged(list: readonly CreatureInstance[], prefix: string): CreatureInstance[] {
  const out: CreatureInstance[] = [];
  list.forEach((each, at) => out.push(Object.assign(structuredClone(each), { nickname: `${prefix}${at}` })));
  return out;
}

/** A player with a team of 1 to 6 (now and then all fainted) and a little storage, or now and then a nearly full one. */
function progress(side: string): fc.Arbitrary<Progress> {
  return fc
    .record({
      team: fc.array(creature, { minLength: 1, maxLength: MAX_TEAM }),
      storage: fc.array(creature, { maxLength: 3 }),
      packed: fc.integer({ min: 0, max: 5 }),
      inventory: bag,
    })
    .map(({ team, storage, packed, inventory }): Progress => {
      const stored = packed === 0 ? tagged(Array.from({ length: STORAGE_LIMIT - 1 }, () => POOL[0]!), `${side}p`) : tagged(storage, `${side}s`);
      return Object.assign(emptyProgress(), { team: tagged(team, `${side}t`), storage: stored, inventory });
    });
}

/** Up to TRADE_SLOTS slots, now and then one more, anywhere: most of these do not fit the player. */
const slot = fc.oneof(
  fc.record({ from: fc.constantFrom('team' as const, 'storage' as const), index: fc.integer({ min: 0, max: 7 }) }).map((at): TradeSlot => ({ creature: at })),
  fc.record({ item: fc.constantFrom(...ITEMS), count: fc.integer({ min: 1, max: 12 }) }),
);
const anyOffer: fc.Arbitrary<TradeSlot[]> = fc.array(slot, { maxLength: TRADE_SLOTS + 1 });

/** Up to TRADE_SLOTS different things the player has, in some of the counts they carry: these fit, unless a quest item comes up. */
function fittingOffer(player: Progress): fc.Arbitrary<TradeSlot[]> {
  const creatures = [...player.team.keys()].map((index): fc.Arbitrary<TradeSlot> => fc.constant({ creature: { from: 'team', index } }));
  for (const index of player.storage.keys()) creatures.push(fc.constant({ creature: { from: 'storage', index } }));
  const items = player.inventory.map(({ item, count }) => fc.integer({ min: 1, max: count }).map((some): TradeSlot => ({ item, count: some })));
  const choices = creatures.concat(items);
  return fc
    .uniqueArray(fc.integer({ min: 0, max: choices.length - 1 }), { maxLength: Math.min(TRADE_SLOTS, choices.length) })
    .chain((picks) => (picks.length === 0 ? fc.constant([]) : fc.tuple(...picks.map((pick) => choices[pick]!))));
}

/** An offer for this player: mostly one of what they have, now and then one aimed anywhere. */
const offerFor = (player: Progress): fc.Arbitrary<TradeSlot[]> => fc.oneof({ arbitrary: fittingOffer(player), weight: 4 }, { arbitrary: anyOffer, weight: 1 });

const side = (tag: string) => progress(tag).chain((player) => offerFor(player).map((offer) => ({ player, offer })));

const trade = fc
  .record({ a: side('a'), b: side('b'), nameA: fc.constantFrom('Mavrica', 'Čmrljček Šumež', ''), nameB: fc.constantFrom('Oblaček', 'Test Friend') })
  .map(({ a, b, nameA, nameB }) => ({ a: a.player, offerA: a.offer, b: b.player, offerB: b.offer, nameA, nameB }));

/** The creatures of both players, without the first friend a trade may add, in a fixed order. */
function creaturesOf(...players: Progress[]): string[] {
  const all: string[] = [];
  for (const player of players) {
    for (const { firstFriend: _friend, ...rest } of player.team.concat(player.storage)) all.push(JSON.stringify(rest));
  }
  return all.toSorted();
}

function itemTotals(...players: Progress[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const entry of players.flatMap((p): readonly ItemCount[] => p.inventory)) totals[entry.item] = (totals[entry.item] ?? 0) + entry.count;
  return totals;
}

describe('trades', () => {
  it('keep every creature and item between the two players: nothing made, nothing lost', () => {
    let swaps = 0;
    fc.assert(
      fc.property(trade, ({ a, b, offerA, offerB, nameA, nameB }) => {
        const result = applyTrade({ progress: a, name: nameA }, { progress: b, name: nameB }, offerA, offerB, storyContent);
        if (!result.ok) return;
        swaps += 1;
        expect(creaturesOf(result.a, result.b)).toEqual(creaturesOf(a, b));
        expect(itemTotals(result.a, result.b)).toEqual(itemTotals(a, b));
        for (const [player, other] of [[result.a, 'b'], [result.b, 'a']] as const) {
          expect(player.team.length).toBeGreaterThan(0);
          expect(player.team.length).toBeLessThanOrEqual(MAX_TEAM);
          expect(player.storage.length).toBeLessThanOrEqual(STORAGE_LIMIT);
          expect(player.team.some((c) => c.hp > 0)).toBe(true);
          expect(player.inventory.every((entry) => entry.count <= 99)).toBe(true);
          const received = [...player.team, ...player.storage].filter((c) => c.nickname?.startsWith(other));
          expect(received.filter((c) => !player.befriended.includes(c.species) || !player.seen.includes(c.species))).toEqual([]);
        }
      }),
      { numRuns: 400 },
    );
    // Enough of the generated trades go through for the checks above to mean something.
    expect(swaps).toBeGreaterThan(100);
  });

  it('give each received creature a first friend: the one it had, else its giver when their name is a courier name', () => {
    fc.assert(
      fc.property(trade, ({ a, b, offerA, offerB, nameA, nameB }) => {
        const result = applyTrade({ progress: a, name: nameA }, { progress: b, name: nameB }, offerA, offerB, storyContent);
        if (!result.ok) return;
        const before = new Map([...a.team, ...a.storage, ...b.team, ...b.storage].map((c) => [c.nickname, c.firstFriend]));
        const check = (receiver: Progress, giverPrefix: string, giverName: string) => {
          for (const c of [...receiver.team, ...receiver.storage].filter((each) => each.nickname?.startsWith(giverPrefix))) {
            expect(c.firstFriend).toBe(before.get(c.nickname) ?? (giverName === '' ? undefined : giverName));
          }
        };
        check(result.a, 'b', nameB);
        check(result.b, 'a', nameA);
      }),
      { numRuns: 300 },
    );
  });

  it('refused or not, never change the players passed in, and refuse every offer that does not fit', () => {
    fc.assert(
      fc.property(trade, ({ a, b, offerA, offerB, nameA, nameB }) => {
        const snapshot = JSON.stringify([a, b, offerA, offerB]);
        const traders: [Trader, Trader] = [{ progress: a, name: nameA }, { progress: b, name: nameB }];
        const result = applyTrade(traders[0], traders[1], offerA, offerB, storyContent);
        expect(JSON.stringify([a, b, offerA, offerB])).toBe(snapshot);
        const fits = validOffer(a, offerA, storyContent) && validOffer(b, offerB, storyContent);
        const empty = offerA.length + offerB.length === 0;
        const refusal = result.ok ? null : result.refusal.reason;
        expect(refusal === 'invalid').toBe(!fits);
        expect(refusal === 'empty').toBe(fits && empty);
      }),
      { numRuns: 400 },
    );
  });
});
