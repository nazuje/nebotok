import { describe, expect, it } from 'vitest';
import {
  InventoryFile,
  TRADE_REACH,
  TRADE_SLOTS,
  TradeOfferMessage,
  applyTrade,
  canTrade,
  emptyProgress,
  inTradeReach,
  isTradeable,
  validOffer,
  tradeSlotViews,
  type CreatureInstance,
  type Progress,
  type TradeSlot,
  type Trader,
} from '../../src/index.ts';
import { storyContent } from '../support/story-content.ts';

const glowbun: CreatureInstance = { species: 'glowbun', level: 15, xp: 20, hp: 46, moves: ['sun-tap', 'sun-ray', 'storm-tap', 'sun-call'], loadout: ['storm-tap', 'sun-wallop', 'sun-call'] };
const pinwhirl: CreatureInstance = { species: 'pinwhirl', level: 8, xp: 4, hp: 28, moves: ['gust-push', 'twirl', 'gale-tap', 'gale-call'], loadout: ['gale-tap', 'twirl', null] };
const snowsnoot: CreatureInstance = { species: 'snowsnoot', level: 3, xp: 0, hp: 17, moves: ['snow-puff', 'icicle-poke', 'rain-tap', 'frost-call'], loadout: ['snow-puff', null, null] };
const fainted = (creature: CreatureInstance): CreatureInstance => ({ ...creature, hp: 0 });

const courier = (team: CreatureInstance[], more: Partial<Progress> = {}): Progress => ({ ...emptyProgress(), team, seen: team.map((c) => c.species), befriended: team.map((c) => c.species), ...more });
const trader = (name: string, progress: Progress): Trader => ({ name, progress });
const fromTeam = (index: number): TradeSlot => ({ creature: { from: 'team', index } });
const fromStorage = (index: number): TradeSlot => ({ creature: { from: 'storage', index } });

/** A tile on the island map `map`. */
const at = (x: number, y: number, map = 'post-island') => ({ map, x, y });

describe('who may trade', () => {
  it('reaches TRADE_REACH tiles along either axis, and no further, on the same island only', () => {
    expect(inTradeReach(at(5, 5), at(5 + TRADE_REACH, 5 - TRADE_REACH))).toBe(true);
    expect(inTradeReach(at(5, 5), at(5 + TRADE_REACH + 1, 5))).toBe(false);
    expect(inTradeReach(at(5, 5), at(5, 5, 'test-cove'))).toBe(false);
  });

  it('turns away a player with no creature yet', () => {
    expect(canTrade(emptyProgress())).toBe(false);
    expect(canTrade(courier([glowbun]))).toBe(true);
    const result = applyTrade(trader('Asker', courier([glowbun])), trader('Newcomer', emptyProgress()), [fromTeam(0)], [], storyContent);
    expect(result).toEqual({ ok: false, refusal: { reason: 'invalid', side: 1 } });
  });
});

describe('what may be offered', () => {
  const progress = courier([glowbun, pinwhirl], { storage: [snowsnoot], inventory: [{ item: 'plain-treat', count: 5 }, { item: 'cloudberry', count: 2 }, { item: 'hello-note', count: 1 }] });

  it('trades treats and ingredients, never quest items or items content does not have', () => {
    expect(isTradeable('plain-treat', storyContent)).toBe(true);
    expect(isTradeable('cloudberry', storyContent)).toBe(true);
    expect(isTradeable('hello-note', storyContent)).toBe(false);
    expect(isTradeable('gone-treat', storyContent)).toBe(false);
  });

  it('takes up to TRADE_SLOTS slots of creatures the player has and items they carry, each once', () => {
    expect(validOffer(progress, [], storyContent)).toBe(true);
    expect(validOffer(progress, [fromTeam(1), fromStorage(0), { item: 'plain-treat', count: 5 }], storyContent)).toBe(true);
    const misfits: TradeSlot[][] = [
      [fromTeam(0), fromTeam(1), fromStorage(0), { item: 'plain-treat', count: 1 }],
      [fromTeam(2)],
      [fromStorage(1)],
      [fromTeam(-1)],
      [fromTeam(0), fromTeam(0)],
      [{ item: 'plain-treat', count: 6 }],
      [{ item: 'plain-treat', count: 0 }],
      [{ item: 'plain-treat', count: 1 }, { item: 'plain-treat', count: 1 }],
      [{ item: 'hello-note', count: 1 }],
      [{ item: 'sun-treat', count: 1 }],
    ];
    expect(misfits.filter((offer) => validOffer(progress, offer, storyContent))).toEqual([]);
    expect(TRADE_SLOTS).toBe(3);
  });

  it('refuses a message with more than TRADE_SLOTS slots or a slot of neither kind', () => {
    expect(TradeOfferMessage.safeParse({ slots: [fromTeam(0), { item: 'plain-treat', count: 2 }] }).success).toBe(true);
    const bad = [[fromTeam(0), fromTeam(1), fromTeam(2), fromTeam(3)], [{ creature: { from: 'bag', index: 0 } }], [{ item: 'plain-treat', count: 1.5 }], [{ item: 'plain-treat' }], [{ creature: { from: 'team', index: 0 }, item: 'plain-treat', count: 1 }]];
    expect(bad.filter((slots) => TradeOfferMessage.safeParse({ slots }).success)).toEqual([]);
  });

  it('shows an offer in the trays, creature by creature', () => {
    expect(tradeSlotViews(progress, [fromStorage(0), { item: 'cloudberry', count: 2 }])).toEqual([{ creature: { species: 'snowsnoot', level: 3, nickname: null, firstFriend: null } }, { item: 'cloudberry', count: 2 }]);
  });
});

describe('a swap', () => {
  it('swaps creatures and items at once, marks the species befriended and remembers the giver as first friend', () => {
    const a = trader('Mavrica', courier([glowbun, pinwhirl], { inventory: [{ item: 'plain-treat', count: 4 }] }));
    const b = trader('Oblaček', courier([snowsnoot]));
    const result = applyTrade(a, b, [fromTeam(1), { item: 'plain-treat', count: 3 }], [], storyContent);
    if (!result.ok) throw new Error(JSON.stringify(result.refusal));
    expect(result.a.team).toEqual([glowbun]);
    expect(result.a.inventory).toEqual([{ item: 'plain-treat', count: 1 }]);
    expect(result.b.team).toEqual([snowsnoot, { ...pinwhirl, firstFriend: 'Mavrica' }]);
    expect(result.b.inventory).toEqual([{ item: 'plain-treat', count: 3 }]);
    expect(result.b.befriended).toEqual(['snowsnoot', 'pinwhirl']);
    expect(result.gave).toEqual([[{ creature: { species: 'pinwhirl', level: 8, nickname: null, firstFriend: 'Mavrica' } }, { item: 'plain-treat', count: 3 }], []]);
  });

  it('keeps the first friend a creature already has when it is traded on, and sets none for a name that is not a courier\'s', () => {
    const traded = { ...pinwhirl, firstFriend: 'Mavrica' };
    const passedOn = applyTrade(trader('Oblaček', courier([snowsnoot, traded])), trader('Kapljica', courier([glowbun])), [fromTeam(1)], [], storyContent);
    if (!passedOn.ok) throw new Error(JSON.stringify(passedOn.refusal));
    expect(passedOn.b.team[1]?.firstFriend).toBe('Mavrica');
    const nameless = applyTrade(trader('', courier([snowsnoot, pinwhirl])), trader('Kapljica', courier([glowbun])), [fromTeam(1)], [], storyContent);
    if (!nameless.ok) throw new Error(JSON.stringify(nameless.refusal));
    expect(nameless.b.team[1]).toEqual(pinwhirl);
  });

  it('lets a whole team go when standing creatures come back, and gives offered creatures from the right places', () => {
    const a = trader('Mavrica', courier([glowbun], { storage: [pinwhirl, snowsnoot] }));
    const b = trader('Oblaček', courier([snowsnoot, pinwhirl]));
    const result = applyTrade(a, b, [fromTeam(0), fromStorage(1)], [fromTeam(0)], storyContent);
    if (!result.ok) throw new Error(JSON.stringify(result.refusal));
    expect(result.a.team).toEqual([{ ...snowsnoot, firstFriend: 'Oblaček' }]);
    expect(result.a.storage).toEqual([pinwhirl]);
    expect(result.b.team.map((c) => c.species)).toEqual(['pinwhirl', 'glowbun', 'snowsnoot']);
  });

  it('puts a received creature in storage when the team is full', () => {
    const six = [glowbun, pinwhirl, snowsnoot, glowbun, pinwhirl, snowsnoot];
    const result = applyTrade(trader('Mavrica', courier([glowbun, pinwhirl])), trader('Oblaček', courier(six)), [fromTeam(1)], [], storyContent);
    if (!result.ok) throw new Error(JSON.stringify(result.refusal));
    expect(result.b.team).toEqual(six);
    expect(result.b.storage).toEqual([{ ...pinwhirl, firstFriend: 'Mavrica' }]);
  });
});

describe('a refused trade', () => {
  it('refuses two empty trays', () => {
    expect(applyTrade(trader('A', courier([glowbun])), trader('B', courier([pinwhirl])), [], [], storyContent)).toEqual({ ok: false, refusal: { reason: 'empty', side: null } });
  });

  it('refuses an offer that does not fit, naming whose', () => {
    const result = applyTrade(trader('A', courier([glowbun])), trader('B', courier([pinwhirl])), [], [fromTeam(1)], storyContent);
    expect(result).toEqual({ ok: false, refusal: { reason: 'invalid', side: 1 } });
  });

  it('refuses leaving a player with no standing creature on their team', () => {
    const gaveLastStanding = applyTrade(trader('A', courier([glowbun, fainted(pinwhirl)])), trader('B', courier([snowsnoot])), [fromTeam(0)], [], storyContent);
    expect(gaveLastStanding).toEqual({ ok: false, refusal: { reason: 'noStanding', side: 0 } });
    const gotOnlyFainted = applyTrade(trader('A', courier([glowbun, fainted(pinwhirl)])), trader('B', courier([snowsnoot])), [fromTeam(1)], [fromTeam(0)], storyContent);
    expect(gotOnlyFainted).toEqual({ ok: false, refusal: { reason: 'noStanding', side: 1 } });
  });

  it('refuses a creature with nowhere to go, and items past a stack', () => {
    const storage = Array.from({ length: 200 }, () => snowsnoot);
    const full = courier([glowbun, pinwhirl, snowsnoot, glowbun, pinwhirl, snowsnoot], { storage });
    expect(applyTrade(trader('A', courier([glowbun, pinwhirl])), trader('B', full), [fromTeam(1)], [], storyContent)).toEqual({ ok: false, refusal: { reason: 'full', side: 1 } });
    const bagFull = applyTrade(trader('A', courier([glowbun], { inventory: [{ item: 'plain-treat', count: 5 }] })), trader('B', courier([pinwhirl], { inventory: [{ item: 'plain-treat', count: 97 }] })), [{ item: 'plain-treat', count: 3 }], [], storyContent);
    expect(bagFull).toEqual({ ok: false, refusal: { reason: 'bagFull', side: 1 } });
  });

  it('counts both sides giving first, so an item in both trays fits', () => {
    const result = applyTrade(trader('A', courier([glowbun], { inventory: [{ item: 'plain-treat', count: 99 }] })), trader('B', courier([pinwhirl], { inventory: [{ item: 'plain-treat', count: 99 }] })), [{ item: 'plain-treat', count: 10 }], [{ item: 'plain-treat', count: 10 }], storyContent);
    if (!result.ok) throw new Error(JSON.stringify(result.refusal));
    expect([result.a.inventory, result.b.inventory]).toEqual([[{ item: 'plain-treat', count: 99 }], [{ item: 'plain-treat', count: 99 }]]);
  });
});

describe('inventory.json trade flags', () => {
  it('trade nothing unless a kind says so, and never quest items', () => {
    const kinds = { quest: { stack: 1 }, treat: { stack: 99, trade: true }, ingredient: { stack: 99 }, material: { stack: 99 } };
    const order = ['quest', 'treat', 'ingredient', 'material'];
    expect(InventoryFile.parse({ kinds, order }).kinds.ingredient.trade).toBe(false);
    expect(InventoryFile.safeParse({ kinds: { ...kinds, quest: { stack: 1, trade: true } }, order }).success).toBe(false);
  });
});
