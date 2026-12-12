import {
  BUBBLE_GAP_MS,
  DIRECTIONS,
  PROTOCOL_VERSION,
  BUBBLE_MS,
  TRADE_ANSWER_MS,
  TRADE_IDLE_MS,
  TRADE_PAUSE_MS,
  encounterZoneAt,
  isWalkable,
  newCreature,
  shrineAt,
  stepFrom,
  type CreatureInstance,
  type Point,
  type Progress,
  type ProgressMessage,
  type Refused,
  type TradeAnsweredMessage,
  type TradeAskedMessage,
  type TradeDoneMessage,
  type TradeEndedMessage,
  type TradeSlot,
  type TradeStateMessage,
} from '@nebotok/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WorldRoom } from '../src/world-room.ts';
import { repeat, until } from './helpers.ts';
import { send, sleep, storyServer, type Player } from './story-server.ts';

let server: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  server = await storyServer({ arenaBattles: true });
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  server.clock.offset = 0;
  await server.reset();
});

const map = () => server.world.map;
const spawn = () => map().spawns['player']!;
const creature = (species: string, level: number): CreatureInstance => newCreature(species, level, server.world.battle);
const treats = (count: number) => [{ item: 'plain-treat', count }];

/** A tile `distance` tiles from the spawn along one axis, walkable, out of the grass and off shrines. */
function tileAway(distance: number): Point {
  const from = spawn();
  const found = [
    { x: from.x + distance, y: from.y },
    { x: from.x - distance, y: from.y },
    { x: from.x, y: from.y + distance },
    { x: from.x, y: from.y - distance },
  ].find((tile) => isWalkable(map(), tile) && encounterZoneAt(map(), tile) === null && shrineAt(map(), tile) === null);
  if (!found) throw new Error(`nothing free ${distance} tiles from the spawn`);
  return found;
}

type Trader = Player & { readonly token: string };
const trader = (name: string, at: Point, progress: Partial<Progress>) => server.player(name, at, progress);
/** The asker with a glowbun and a puddlepip and 5 treats; the answerer a tile away with a pinwhirl and 2 treats. */
const pair = async (asker: Partial<Progress> = {}, answerer: Partial<Progress> = {}): Promise<[Trader, Trader]> => [
  await trader('Test Asker', spawn(), { team: [creature('glowbun', 6), creature('puddlepip', 7)], inventory: treats(5), seen: ['glowbun', 'puddlepip'], befriended: ['glowbun', 'puddlepip'], ...asker }),
  await trader('Test Answerer', tileAway(1), { team: [creature('pinwhirl', 8)], inventory: treats(2), seen: ['pinwhirl'], befriended: ['pinwhirl'], ...answerer }),
];

const keyOf = (who: Player) => who.room.sessionId;
const shown = (who: Player, of: Player = who) => who.room.state.players.get(keyOf(of));
const refusal = async (who: Player, request: string) => {
  const refused = await who.box.take<Refused>('refused');
  expect(refused.request).toBe(request);
  return refused.reason;
};
const states = (...who: Player[]) => Promise.all(who.map((each) => each.box.take<TradeStateMessage>('trade.state')));
const ended = async (...who: Player[]) => Promise.all(who.map(async (each) => (await each.box.take<TradeEndedMessage>('trade.ended')).reason));
const tradeRows = () => (server.temp.services.db.prepare('SELECT count(*) AS n FROM trades').get() as { n: number }).n;
const logged = (msg: string) => server.logged.lines.filter((line) => line['msg'] === msg);
const roomOf = (who: Player) => server.colyseus.getRoomById<WorldRoom>(who.room.roomId);

async function ask(from: Player, to: Player): Promise<TradeAskedMessage> {
  await send(from, 'trade.ask', { to: keyOf(to) });
  return to.box.take<TradeAskedMessage>('trade.asked');
}

async function answered(...who: Player[]): Promise<boolean[]> {
  return Promise.all(who.map(async (each) => (await each.box.take<TradeAnsweredMessage>('trade.answered')).yes));
}

/** Asks and says yes; both get the empty trade's first `trade.state`. */
async function open(asker: Player, answerer: Player) {
  await ask(asker, answerer);
  await send(answerer, 'trade.answer', { yes: true });
  expect(await answered(asker, answerer)).toEqual([true, true]);
  const [mine, theirs] = await states(asker, answerer);
  expect(mine).toMatchObject({ with: keyOf(answerer), step: 'pick', mine: { slots: [], offer: [], ready: false }, theirs: { slots: [] } });
  expect(theirs?.with).toBe(keyOf(asker));
  await until(() => shown(asker)?.trading === true && shown(answerer, asker)?.trading === true, 'both couriers to show trading');
}

async function offer(who: Player, slots: TradeSlot[], ...both: Player[]) {
  await send(who, 'trade.offer', { slots });
  return states(...both);
}

/** Both mark ready; the trade moves to `confirm`. */
async function bothReady(asker: Player, answerer: Player) {
  await send(asker, 'trade.ready', { ready: true });
  await states(asker, answerer);
  await send(answerer, 'trade.ready', { ready: true });
  const [after] = await states(asker, answerer);
  expect(after!.step).toBe('confirm');
}

/** The test story's treat kind is tradeable; its quest kind never is. */
const gaveGlowbunAndTreats: TradeSlot[] = [{ creature: { from: 'team', index: 0 } }, { item: 'plain-treat', count: 3 }];

describe('asking to trade', () => {
  it('asks a courier nearby, who declines; the pair then waits 30 s', async () => {
    const [asker, answerer] = await pair();
    expect(await ask(asker, answerer)).toEqual({ from: keyOf(asker) });
    await send(answerer, 'trade.answer', { yes: false });
    expect(await answered(asker, answerer)).toEqual([false, false]);
    await send(answerer, 'trade.ask', { to: keyOf(asker) });
    expect(await refusal(answerer, 'trade.ask')).toBe('notNow');
    server.clock.offset = TRADE_PAUSE_MS;
    await ask(asker, answerer);
    expect(logged('trade answered').map((line) => line['end'])).toEqual(['declined']);
  });

  it('declines by itself after 20 s, and a take-back pauses the pair too', async () => {
    const [asker, answerer] = await pair();
    await ask(asker, answerer);
    server.clock.offset = TRADE_ANSWER_MS;
    expect(await answered(asker, answerer)).toEqual([false, false]);
    await send(answerer, 'trade.answer', { yes: true });
    expect(await refusal(answerer, 'trade.answer')).toBe('notNow');

    server.clock.offset = TRADE_ANSWER_MS + TRADE_PAUSE_MS;
    await ask(asker, answerer);
    await send(asker, 'trade.cancel', {});
    expect(await answered(asker, answerer)).toEqual([false, false]);
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    expect(await refusal(asker, 'trade.ask')).toBe('notNow');
    expect(logged('trade answered').map((line) => line['end'])).toEqual(['timedOut', 'cancelled']);
  });

  it('refuses a courier too far away, oneself, an unknown key and a player without a starter', async () => {
    const asker = await trader('Test Asker', spawn(), { team: [creature('glowbun', 6)] });
    const far = await trader('Test Far', tileAway(5), { team: [creature('pinwhirl', 6)] });
    await send(asker, 'trade.ask', { to: keyOf(far) });
    expect(await refusal(asker, 'trade.ask')).toBe('tooFar');
    await send(asker, 'trade.ask', { to: keyOf(asker) });
    expect(await refusal(asker, 'trade.ask')).toBe('invalid');
    await send(asker, 'trade.ask', { to: 'nobody' });
    expect(await refusal(asker, 'trade.ask')).toBe('invalid');
    const starterless = await trader('Test Starterless', tileAway(1), {});
    await send(asker, 'trade.ask', { to: keyOf(starterless) });
    expect(await refusal(asker, 'trade.ask')).toBe('notNow');
    await send(starterless, 'trade.ask', { to: keyOf(asker) });
    expect(await refusal(starterless, 'trade.ask')).toBe('notNow');
    expect(far.box.has('trade.asked') || starterless.box.has('trade.asked')).toBe(false);
  });

  it('cannot ask a busy courier: in a duel or trade ask, trading, or in a battle', async () => {
    const [asker, answerer] = await pair();
    const third = await trader('Test Third', tileAway(2), { team: [creature('glowbun', 6)] });
    await ask(asker, answerer);
    await send(third, 'trade.ask', { to: keyOf(answerer) });
    expect(await refusal(third, 'trade.ask')).toBe('notNow');
    // A duel ask waits on the trade ask too.
    await send(third, 'duel.ask', { to: keyOf(asker), even: true });
    expect(await refusal(third, 'duel.ask')).toBe('notNow');
    await send(answerer, 'trade.answer', { yes: true });
    await answered(asker, answerer);
    await states(asker, answerer);

    await send(third, 'trade.ask', { to: keyOf(asker) });
    expect(await refusal(third, 'trade.ask')).toBe('notNow');
    await send(asker, 'trade.ask', { to: keyOf(third) });
    expect(await refusal(asker, 'trade.ask')).toBe('notNow');
    await send(third, 'duel.ask', { to: keyOf(answerer), even: true });
    expect(await refusal(third, 'duel.ask')).toBe('notNow');

    expect(await roomOf(third).startWildFight(third.id, { species: 'drizzlesnail', level: 3 })).not.toBeNull();
    await send(asker, 'trade.cancel', {});
    expect(await ended(asker, answerer)).toEqual(['cancelled', 'cancelled']);
    server.clock.offset = TRADE_PAUSE_MS;
    await send(asker, 'trade.ask', { to: keyOf(third) });
    expect(await refusal(asker, 'trade.ask')).toBe('notNow');
    await send(third, 'trade.ask', { to: keyOf(asker) });
    expect(await refusal(third, 'trade.ask')).toBe('inBattle');
  });
});

describe('an open trade', () => {
  it('swaps creatures and items once both are ready and confirm, saves both and writes one row', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    const [mine, theirs] = await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    expect(mine!.mine.offer).toEqual(gaveGlowbunAndTreats);
    expect(theirs!.theirs.slots).toEqual([{ creature: { species: 'glowbun', level: 6, nickname: null, firstFriend: null } }, { item: 'plain-treat', count: 3 }]);
    await offer(answerer, [{ item: 'plain-treat', count: 1 }], asker, answerer);

    // Confirm waits for both ready marks.
    await send(asker, 'trade.confirm', {});
    expect(await refusal(asker, 'trade.confirm')).toBe('notNow');
    await bothReady(asker, answerer);
    await send(asker, 'trade.confirm', {});
    const [waiting] = await states(asker, answerer);
    expect(waiting!.mine.confirmed).toBe(true);
    // A second yes from the same player changes nothing.
    await send(asker, 'trade.confirm', {});
    await sleep(100);
    expect(asker.box.has('trade.state') || asker.box.has('trade.done')).toBe(false);

    await send(answerer, 'trade.confirm', {});
    const [doneA, doneB] = await Promise.all([asker.box.take<TradeDoneMessage>('trade.done'), answerer.box.take<TradeDoneMessage>('trade.done')]);
    expect(doneA).toEqual({ gave: [{ creature: { species: 'glowbun', level: 6, nickname: null, firstFriend: 'Test Asker' } }, { item: 'plain-treat', count: 3 }], got: [{ item: 'plain-treat', count: 1 }] });
    expect(doneB).toEqual({ gave: doneA.got, got: doneA.gave });
    const [progressA, progressB] = await Promise.all([asker.box.take<ProgressMessage>('progress'), answerer.box.take<ProgressMessage>('progress')]);
    expect(progressA.team.map((each) => each.species)).toEqual(['puddlepip']);
    expect(progressB.team.map((each) => each.species)).toEqual(['pinwhirl', 'glowbun']);
    expect(server.stored(asker.id)).toMatchObject({ team: [{ species: 'puddlepip' }], inventory: treats(3) });
    expect(server.stored(answerer.id)).toMatchObject({ team: [{ species: 'pinwhirl' }, { species: 'glowbun', firstFriend: 'Test Asker' }], inventory: treats(4), befriended: ['pinwhirl', 'glowbun'] });
    expect(tradeRows()).toBe(1);
    await until(() => shown(asker)?.trading === false, 'the trade to end on the courier');
    // Another confirm after the swap finds no trade.
    await send(answerer, 'trade.confirm', {});
    expect(await refusal(answerer, 'trade.confirm')).toBe('notNow');
    expect(tradeRows()).toBe(1);
    expect(logged('trade swapped')).toHaveLength(1);
    // Leaving saves nothing older over the swap.
    await asker.room.leave();
    await answerer.room.leave();
    await sleep(200);
    expect(server.stored(asker.id)).toMatchObject({ team: [{ species: 'puddlepip' }], inventory: treats(3) });
    expect(server.stored(answerer.id)?.team).toHaveLength(2);
  });

  it('clears both ready marks when a tray changes, and goes back to picking from the swap screen', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    await send(asker, 'trade.ready', { ready: true });
    const [readyOne] = await states(asker, answerer);
    expect(readyOne!.mine.ready).toBe(true);
    const [changed] = await offer(answerer, [{ item: 'plain-treat', count: 2 }], asker, answerer);
    expect(changed).toMatchObject({ step: 'pick', mine: { ready: false }, theirs: { ready: false } });

    await bothReady(asker, answerer);
    await send(answerer, 'trade.confirm', {});
    await states(asker, answerer);
    const [back] = await offer(asker, [{ item: 'plain-treat', count: 1 }], asker, answerer);
    expect(back).toMatchObject({ step: 'pick', mine: { ready: false, confirmed: false }, theirs: { ready: false, confirmed: false } });
    await send(asker, 'trade.confirm', {});
    expect(await refusal(asker, 'trade.confirm')).toBe('notNow');
    expect(tradeRows()).toBe(0);
  });

  it('refuses offers the player cannot give and trays that would leave a team standing nothing, full or over a stack', async () => {
    const full = Array.from({ length: 6 }, () => creature('pinwhirl', 3));
    const stored = Array.from({ length: 200 }, () => creature('pinwhirl', 2));
    const [asker, answerer] = await pair({}, { team: full, storage: stored, inventory: treats(98) });
    await open(asker, answerer);
    const unfit: TradeSlot[][] = [[{ creature: { from: 'storage', index: 0 } }], [{ creature: { from: 'team', index: 2 } }], [{ item: 'plain-treat', count: 6 }], [{ item: 'test-note', count: 1 }]];
    await repeat(unfit.length, async (index) => {
      await send(asker, 'trade.offer', { slots: unfit[index]! });
      expect(await refusal(asker, 'trade.offer')).toBe('invalid');
    });
    await send(asker, 'trade.ready', { ready: true });
    expect(await refusal(asker, 'trade.ready')).toBe('notNow');

    // The whole team for nothing: no standing creature left.
    const [blocked] = await offer(asker, [{ creature: { from: 'team', index: 0 } }, { creature: { from: 'team', index: 1 } }], asker, answerer);
    expect(blocked!.blocked).toEqual({ reason: 'noStanding', mine: true });
    await send(asker, 'trade.ready', { ready: true });
    expect(await refusal(asker, 'trade.ready')).toBe('noStanding');
    // One creature into a full team and storage.
    const [fullTray, fullOther] = await offer(asker, [{ creature: { from: 'team', index: 0 } }], asker, answerer);
    expect(fullTray!.blocked).toEqual({ reason: 'full', mine: false });
    expect(fullOther!.blocked).toEqual({ reason: 'full', mine: true });
    await send(answerer, 'trade.ready', { ready: true });
    expect(await refusal(answerer, 'trade.ready')).toBe('full');
    // Two treats onto 98 of a stack of 99.
    const [bagTray] = await offer(asker, [{ item: 'plain-treat', count: 2 }], asker, answerer);
    expect(bagTray!.blocked).toEqual({ reason: 'bagFull', mine: false });
    await send(asker, 'trade.ready', { ready: true });
    expect(await refusal(asker, 'trade.ready')).toBe('notNow');
    expect(server.stored(asker.id)).toMatchObject({ inventory: treats(5) });
    expect(server.stored(answerer.id)?.team).toHaveLength(6);
    expect(tradeRows()).toBe(0);
  });

  it('checks both trays again at the swap and refuses a slot that no longer fits, swapping nothing', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    await bothReady(asker, answerer);
    await send(asker, 'trade.confirm', {});
    await states(asker, answerer);
    // The treats went some other way meanwhile.
    const seats = (roomOf(asker) as unknown as { seats: Map<string, { progress: Progress }> }).seats;
    const seat = seats.get(keyOf(asker))!;
    seat.progress = { ...seat.progress, inventory: [] };
    await send(answerer, 'trade.confirm', {});
    const [after] = await states(asker, answerer);
    expect(after).toMatchObject({ step: 'pick', mine: { offer: [], ready: false }, theirs: { ready: false } });
    expect(asker.box.has('trade.done')).toBe(false);
    expect(server.stored(answerer.id)?.team).toHaveLength(1);
    expect(tradeRows()).toBe(0);
    expect(logged('trade refused at the swap')).toHaveLength(1);
  });

  it('goes back to picking when a trader rests at a shrine on the swap screen, so both agree to the trays again', async () => {
    const shrine = map().shrines['post-shrine']!;
    const free = (tile: Point) => isWalkable(map(), tile) && encounterZoneAt(map(), tile) === null;
    // A tile one step from a resting tile beside the shrine, out of its reach; both start there.
    const [resting, start] = DIRECTIONS.map((way) => stepFrom(shrine, way))
      .filter(free)
      .flatMap((tile) => DIRECTIONS.map((way) => [tile, stepFrom(tile, way)] as const))
      .find(([, from]) => free(from) && shrineAt(map(), from) === null)!;
    const asker = await trader('Test Asker', start, { team: [creature('glowbun', 6), { ...creature('puddlepip', 7), hp: 1 }] });
    const answerer = await trader('Test Answerer', start, { team: [creature('pinwhirl', 8)] });
    await open(asker, answerer);
    await offer(asker, [{ creature: { from: 'team', index: 1 } }], asker, answerer);
    await bothReady(asker, answerer);
    asker.room.send('walk.to', resting);
    const [mine, theirs] = await states(asker, answerer);
    expect(mine).toMatchObject({ step: 'pick', mine: { ready: false, slots: [{ creature: { species: 'puddlepip' } }] }, theirs: { ready: false } });
    expect(theirs!.step).toBe('pick');
    expect(asker.box.has('trade.ended')).toBe(false);
  });

  it('changes nothing, in memory or on disk, when the swap cannot be saved', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    await bothReady(asker, answerer);
    const { db } = server.temp.services;
    // The trade's row fails after both saves were written in the same transaction.
    db.exec("CREATE TRIGGER refuse_trades BEFORE INSERT ON trades BEGIN SELECT RAISE(ABORT, 'test refusal'); END");
    try {
      await send(asker, 'trade.confirm', {});
      await states(asker, answerer);
      await send(answerer, 'trade.confirm', {});
      expect(await ended(asker, answerer)).toEqual(['failed', 'failed']);
    } finally {
      db.exec('DROP TRIGGER refuse_trades');
    }
    expect(asker.box.has('trade.done') || asker.box.has('progress')).toBe(false);
    expect(server.stored(asker.id)).toMatchObject({ team: [{ species: 'glowbun' }, { species: 'puddlepip' }], inventory: treats(5) });
    expect(server.stored(answerer.id)).toMatchObject({ team: [{ species: 'pinwhirl' }], inventory: treats(2) });
    expect(tradeRows()).toBe(0);
    // Memory too: the same trade opens and swaps afterwards.
    server.clock.offset = TRADE_PAUSE_MS;
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    await bothReady(asker, answerer);
    await send(asker, 'trade.confirm', {});
    await states(asker, answerer);
    await send(answerer, 'trade.confirm', {});
    expect((await asker.box.take<TradeDoneMessage>('trade.done')).gave).toHaveLength(2);
    expect(server.stored(asker.id)).toMatchObject({ team: [{ species: 'puddlepip' }], inventory: treats(2) });
    expect(tradeRows()).toBe(1);
  });

  it('keeps every request that would move a tray slot or start something else waiting', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    const requests: [string, object][] = [
      ['team.reorder', { order: [1, 0] }],
      ['storage.swap', { team: 0, storage: null }],
      ['loadout.set', { index: 0, loadout: ['sun-tap', 'sun-wallop', 'noon-blaze'] }],
      ['move.choose', { offer: 1, forget: null }],
      ['talk.start', { npc: 'bavko' }],
      ['gather.start', { spot: 'any-spot' }],
      ['duel.ask', { to: keyOf(answerer), even: true }],
    ];
    await repeat(requests.length, async (index) => {
      const [request, payload] = requests[index]!;
      await send(asker, request, payload);
      expect([request, await refusal(asker, request)]).toEqual([request, 'notNow']);
    });
    expect(asker.box.has('trade.ended')).toBe(false);
  });
});

describe('a trade ends with nothing swapped', () => {
  it('when either player cancels', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    await send(answerer, 'trade.cancel', {});
    expect(await ended(asker, answerer)).toEqual(['cancelled', 'cancelled']);
    await until(() => shown(asker)?.trading === false && shown(asker, answerer)?.trading === false, 'both couriers to stop trading');
    await send(asker, 'trade.offer', { slots: [] });
    expect(await refusal(asker, 'trade.offer')).toBe('notNow');
  });

  it('when a player leaves', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await asker.room.leave();
    expect(await ended(answerer)).toEqual(['left']);
    expect(server.stored(answerer.id)?.team).toHaveLength(1);
  });

  it('when the same profile joins again and takes the seat over', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    const login = await server.temp.services.profiles.login({ profileId: asker.id });
    if (!login.ok) throw new Error(login.error);
    server.colyseus.sdk.auth.token = login.value.token;
    const again = await server.colyseus.sdk.joinOrCreate('world', { protocol: PROTOCOL_VERSION });
    again.reconnection.enabled = false;
    expect(await ended(answerer)).toEqual(['left']);
    await until(() => shown(answerer)?.trading === false, 'the trade to end on the courier');
    await again.leave();
  });

  it('when a profile was deleted from another process before the swap', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    await bothReady(asker, answerer);
    await send(asker, 'trade.confirm', {});
    await states(asker, answerer);
    // As admin.ts does from its own process: the room hears nothing of it.
    server.temp.services.db.prepare('DELETE FROM players WHERE id = ?').run(answerer.id);
    await send(answerer, 'trade.confirm', {});
    expect(await ended(asker, answerer)).toEqual(['failed', 'failed']);
    expect(server.stored(asker.id)).toMatchObject({ team: [{ species: 'glowbun' }, { species: 'puddlepip' }], inventory: treats(5) });
    expect(tradeRows()).toBe(0);
  });

  it('when they walk out of reach', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    asker.room.send('walk.to', tileAway(6));
    expect(await ended(asker, answerer)).toEqual(['tooFar', 'tooFar']);
  });

  it('when a battle starts', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    expect(await roomOf(asker).startWildFight(answerer.id, { species: 'drizzlesnail', level: 3 })).not.toBeNull();
    expect(await ended(asker, answerer)).toEqual(['battle', 'battle']);
  });

  it('when nothing changes for 3 minutes', async () => {
    const [asker, answerer] = await pair();
    await open(asker, answerer);
    await offer(asker, gaveGlowbunAndTreats, asker, answerer);
    server.clock.offset = TRADE_IDLE_MS - 1_000;
    await sleep(200);
    expect(asker.box.has('trade.ended')).toBe(false);
    server.clock.offset = TRADE_IDLE_MS;
    expect(await ended(asker, answerer)).toEqual(['idle', 'idle']);
    expect(logged('trade ended').map((line) => line['reason'])).toEqual(['idle']);
  });
});

describe('phrases and emotes', () => {
  it('shows a bubble to everyone, drops one sent too soon, and takes it off after 3 s', async () => {
    const [asker, answerer] = await pair();
    await send(asker, 'say', { id: 'wave' });
    await until(() => shown(answerer, asker)?.bubble === 'wave', 'the other courier to see the wave');
    expect(shown(answerer, asker)?.bubbleCount).toBe(1);
    await send(asker, 'say', { id: 'hi' });
    await sleep(150);
    expect(shown(answerer, asker)).toMatchObject({ bubble: 'wave', bubbleCount: 1 });
    expect(asker.box.has('refused')).toBe(false);

    server.clock.offset = BUBBLE_GAP_MS;
    await send(asker, 'say', { id: 'wave' });
    await until(() => shown(answerer, asker)?.bubbleCount === 2, 'the same bubble to show again');
    server.clock.offset = BUBBLE_GAP_MS + BUBBLE_MS;
    await until(() => shown(answerer, asker)?.bubble === '', 'the bubble to go');

    server.clock.offset = 2 * BUBBLE_GAP_MS + BUBBLE_MS;
    await send(asker, 'say', { id: 'not-a-bubble' });
    expect(await refusal(asker, 'say')).toBe('invalid');
  });

  it('refuses a bubble in battle', async () => {
    const who = await trader('Test Fighter', spawn(), { team: [creature('glowbun', 6)] });
    expect(await roomOf(who).startWildFight(who.id, { species: 'drizzlesnail', level: 3 })).not.toBeNull();
    await send(who, 'say', { id: 'wave' });
    expect(await refusal(who, 'say')).toBe('inBattle');
  });
});
