import { DIRECTIONS, TRADE_PAUSE_MS, encounterZoneAt, isWalkable, newCreature, shrineAt, stepFrom, xpToNextLevel, type CreatureInstance, type MoveOffer, type Point, type Progress, type ProgressMessage, type Refused, type StorageMessage, type TradeAnsweredMessage, type TradeDoneMessage, type TradeSlot, type TradeStateMessage } from '@nebotok/core';
import type { Room } from '@colyseus/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WorldRoom } from '../src/world-room.ts';
import type { WorldState } from '../src/world-state.ts';
import { beside, inbox, send, sleep, storyServer, type Player } from './story-server.ts';

// Trades that must leave no creature, list, offer or pause in the wrong state: a move offered
// mid-trade, storage after a swap at a shrine, the pause after an ask the asker ended, and both
// seats taking a swap's progress before anything else runs.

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
const threeStanding = () => [creature('glowbun', 6), creature('puddlepip', 6), creature('pinwhirl', 6)];
const keyOf = (who: Player) => who.room.sessionId;
const free = (tile: Point) => isWalkable(map(), tile) && encounterZoneAt(map(), tile) === null && shrineAt(map(), tile) === null;
const states = (...who: Player[]) => Promise.all(who.map((each) => each.box.take<TradeStateMessage>('trade.state')));
const answered = (...who: Player[]) => Promise.all(who.map(async (each) => (await each.box.take<TradeAnsweredMessage>('trade.answered')).yes));
const refusal = async (who: Player, request: string) => {
  const refused = await who.box.take<Refused>('refused');
  expect(refused.request).toBe(request);
  return refused.reason;
};
const logged = (msg: string) => server.logged.lines.filter((line) => line['msg'] === msg);
const roomOf = (who: Player) => server.colyseus.getRoomById<WorldRoom>(who.room.roomId);
type PendingOffer = { index: number; move: string; species: string };
type TestSeat = { progress: Progress; offer: (PendingOffer & { id: number; sentAt: number }) | null; offers: PendingOffer[]; trade: unknown; dirty: boolean };
const seatOf = (who: Player) => (roomOf(who) as unknown as { seats: Map<string, TestSeat> }).seats.get(keyOf(who))!;

/** The first free tile `distance` steps from `from` (in a square ring), or a failed test. */
function ringTile(from: Point, distance: number, also: (tile: Point) => boolean = () => true): Point {
  for (let dx = -distance; dx <= distance; dx += 1) {
    for (let dy = -distance; dy <= distance; dy += 1) {
      const tile = { x: from.x + dx, y: from.y + dy };
      if (Math.max(Math.abs(dx), Math.abs(dy)) === distance && free(tile) && also(tile)) return tile;
    }
  }
  throw new Error(`nothing free ${distance} tiles from ${from.x},${from.y}`);
}

async function open(asker: Player, answerer: Player) {
  await send(asker, 'trade.ask', { to: keyOf(answerer) });
  await answerer.box.take('trade.asked');
  await send(answerer, 'trade.answer', { yes: true });
  expect(await answered(asker, answerer)).toEqual([true, true]);
  await states(asker, answerer);
}
async function offer(who: Player, slots: TradeSlot[], ...both: Player[]) {
  await send(who, 'trade.offer', { slots });
  return states(...both);
}
async function bothReady(asker: Player, answerer: Player) {
  await send(asker, 'trade.ready', { ready: true });
  await states(asker, answerer);
  await send(answerer, 'trade.ready', { ready: true });
  const [after] = await states(asker, answerer);
  expect(after!.step).toBe('confirm');
}
async function swap(asker: Player, answerer: Player) {
  await bothReady(asker, answerer);
  await send(asker, 'trade.confirm', {});
  await states(asker, answerer);
  await send(answerer, 'trade.confirm', {});
  return Promise.all([asker.box.take<TradeDoneMessage>('trade.done'), answerer.box.take<TradeDoneMessage>('trade.done')]);
}

/** A tile beside a shrine to rest at, and a tile next to it off the shrine to start from. */
function shrineTiles(): readonly [Point, Point] {
  const shrine = map().shrines['post-shrine']!;
  const walkable = (tile: Point) => isWalkable(map(), tile) && encounterZoneAt(map(), tile) === null;
  const found = DIRECTIONS.map((way) => stepFrom(shrine, way))
    .filter(walkable)
    .flatMap((tile) => DIRECTIONS.map((way) => [tile, stepFrom(tile, way)] as const))
    .find(([, from]) => walkable(from) && shrineAt(map(), from) === null);
  if (!found) throw new Error('nowhere to rest by the shrine');
  return found;
}

/** The asker three tiles from the lookout with a glowbun one XP short of a level that offers sun-wallop, on the test walk; the answerer beside them. */
async function nearTheLookout() {
  const lookout = map().marks['lookout']!;
  const start = ringTile(lookout, 3);
  const level = 14;
  const learner = { ...creature('glowbun', level), xp: xpToNextLevel(level) - 1, moves: ['sun-ray', 'storm-tap', 'sun-call', 'heat-shimmer'] };
  const asker = await server.player('Test Asker', start, { team: [learner, creature('puddlepip', 7)] });
  const answerer = await server.player('Test Answerer', start, { team: [creature('pinwhirl', 8)] });
  // The load repair drops the test story's quest ids from the save, so the quest is made active in memory, as Mehurka's talk would.
  const seat = seatOf(asker);
  seat.progress = { ...seat.progress, story: { active: [{ quest: 'test-walk', step: 0, count: 0 }], done: [], flags: [] } };
  return { asker, answerer, goal: beside(map(), lookout) };
}

describe('a move offered mid-trade', () => {
  it('keeps both trays from ready until it is answered over the trade, which goes back to picking, and never teaches another species', async () => {
    const { asker, answerer, goal } = await nearTheLookout();
    await open(asker, answerer);
    asker.room.send('walk.to', goal);
    const moveOffer = await asker.box.take<MoveOffer>('move.offer');
    expect(moveOffer).toMatchObject({ index: 0, species: 'glowbun', move: 'sun-wallop' });
    await states(asker, answerer);
    await offer(asker, [{ creature: { from: 'team', index: 0 } }], asker, answerer);

    // Neither side can get on to the swap while the offer waits.
    await send(asker, 'trade.ready', { ready: true });
    expect(await refusal(asker, 'trade.ready')).toBe('notNow');
    await send(answerer, 'trade.ready', { ready: true });
    expect(await refusal(answerer, 'trade.ready')).toBe('notNow');

    // Answered mid-trade: the glowbun learns it, and both see the trays afresh, at picking.
    await send(asker, 'move.choose', { offer: moveOffer.offer, forget: 0 });
    const [mine, theirs] = await states(asker, answerer);
    expect([mine!.step, theirs!.step]).toEqual(['pick', 'pick']);
    expect(seatOf(asker).offer).toBeNull();
    expect(seatOf(asker).progress.team[0]!.moves[0]).toBe('sun-wallop');

    await swap(asker, answerer);
    expect(seatOf(asker).progress.team.map((each) => each.species)).toEqual(['puddlepip']);
    expect(seatOf(asker).progress.team[0]!.moves).not.toContain('sun-wallop');
    expect(seatOf(answerer).progress.team[1]).toMatchObject({ species: 'glowbun', moves: expect.arrayContaining(['sun-wallop']) });
    expect(asker.box.heard.filter((entry) => entry.type === 'refused')).toEqual([]);
  });

  it('goes back to picking instead of swapping while an offer waits', async () => {
    const asker = await server.player('Test Asker', spawn(), { team: [creature('glowbun', 6), creature('puddlepip', 7)] });
    const answerer = await server.player('Test Answerer', ringTile(spawn(), 1), { team: [creature('pinwhirl', 8)] });
    await open(asker, answerer);
    await offer(asker, [{ creature: { from: 'team', index: 0 } }], asker, answerer);
    await bothReady(asker, answerer);
    await send(asker, 'trade.confirm', {});
    await states(asker, answerer);
    seatOf(asker).offer = { id: 9999, index: 0, species: 'glowbun', move: 'sun-wallop', sentAt: Date.now() };
    await send(answerer, 'trade.confirm', {});
    const [after] = await states(asker, answerer);
    expect(after!.step).toBe('pick');
    expect(asker.box.has('trade.done')).toBe(false);
    expect(seatOf(asker).progress.team.map((each) => each.species)).toEqual(['glowbun', 'puddlepip']);
  });

  it('drops an offer whose team place holds another species, and any queued one like it, without teaching it', async () => {
    const asker = await server.player('Test Asker', spawn(), { team: [creature('glowbun', 6), creature('puddlepip', 7)] });
    const answerer = await server.player('Test Answerer', ringTile(spawn(), 1), { team: [creature('pinwhirl', 8)] });
    await open(asker, answerer);
    await offer(asker, [{ creature: { from: 'team', index: 0 } }], asker, answerer);
    await swap(asker, answerer);
    await asker.box.take<ProgressMessage>('progress');
    const seat = seatOf(asker);
    expect(seat.progress.team.map((each) => each.species)).toEqual(['puddlepip']);
    const before = seat.progress.team[0]!.moves;
    // As if an offer made to the glowbun at place 0 had outlived the swap, with another queued behind it.
    seat.offer = { id: 9999, index: 0, species: 'glowbun', move: 'sun-wallop', sentAt: Date.now() };
    seat.offers = [{ index: 0, move: 'noon-blaze', species: 'glowbun' }];
    await send(asker, 'move.choose', { offer: 9999, forget: 0 });
    expect(await refusal(asker, 'move.choose')).toBe('invalid');
    await asker.box.take<ProgressMessage>('progress');
    expect(seat.offer).toBeNull();
    expect(seat.offers).toEqual([]);
    expect(asker.box.has('move.offer')).toBe(false);
    expect(seat.progress.team[0]!.moves).toEqual(before);
    expect(logged('move offer settled').map((line) => line['how'])).toEqual(['stale']);
  });
});

describe('after a swap', () => {
  it('sends storage again to a trader at a shrine, so its places are right for the next pick', async () => {
    const [resting, start] = shrineTiles();
    const stored = [creature('glowbun', 2), creature('puddlepip', 3), creature('drizzlesnail', 4)];
    const asker = await server.player('Test Asker', start, { team: [creature('glowbun', 6)], storage: stored });
    const answerer = await server.player('Test Answerer', start, { team: [creature('pinwhirl', 8)] });
    asker.room.send('walk.to', resting);
    expect((await asker.box.take<StorageMessage>('storage')).storage.map((each) => each.species)).toEqual(['glowbun', 'puddlepip', 'drizzlesnail']);
    await open(asker, answerer);
    await offer(asker, [{ creature: { from: 'storage', index: 0 } }], asker, answerer);
    await swap(asker, answerer);
    await asker.box.take<ProgressMessage>('progress');
    const after = await asker.box.take<StorageMessage>('storage');
    expect(after.storage.map((each) => each.species)).toEqual(['puddlepip', 'drizzlesnail']);
    // The answerer stands off the shrine and gets none.
    await sleep(200);
    expect(answerer.box.has('storage')).toBe(false);
    expect(asker.box.types().indexOf('storage')).toBe(-1);
  });

  it('gives both seats their saved progress before sending anything or running the story for either', async () => {
    const asker = await server.player('Test Asker', spawn(), { team: [creature('glowbun', 6), creature('puddlepip', 7)] });
    const answerer = await server.player('Test Answerer', ringTile(spawn(), 1), { team: [creature('pinwhirl', 8)] });
    await open(asker, answerer);
    await offer(asker, [{ creature: { from: 'team', index: 0 } }], asker, answerer);
    const room = roomOf(asker) as unknown as { applyStory: (...args: unknown[]) => boolean };
    const seen: { species: string[]; dirty: boolean }[] = [];
    const applyStory = room.applyStory;
    room.applyStory = function watched(this: unknown, ...args: unknown[]) {
      // At the first story run, for the asker, the answerer's seat must already hold the swap.
      if (seen.length === 0) seen.push({ species: seatOf(answerer).progress.team.map((each) => each.species), dirty: seatOf(answerer).dirty });
      return applyStory.apply(this, args);
    };
    try {
      await swap(asker, answerer);
    } finally {
      room.applyStory = applyStory;
    }
    expect(seen).toEqual([{ species: ['pinwhirl', 'glowbun'], dirty: false }]);
  });
});

/** The asker beside Vetrinka, and the answerer two tiles off; or the other way round with `answererTalks`. */
async function byVetrinka(team: () => CreatureInstance[], answererTalks = false) {
  const npc = map().npcs['vetrinka']!;
  const talkFrom = beside(map(), npc);
  const near = ringTile(talkFrom, 2, (tile) => tile.x !== npc.x || tile.y !== npc.y);
  const asker = await server.player('Test Asker', answererTalks ? near : talkFrom, { team: team() });
  const answerer = await server.player('Test Answerer', answererTalks ? talkFrom : near, { team: team() });
  return { asker, answerer };
}
async function startTalk(who: Player) {
  await send(who, 'talk.start', { npc: 'vetrinka' });
  return who.box.take<{ conversation: number }>('talk.node');
}

describe('the pause after an ask', () => {
  it('starts when a trade ask ends because the asker started a talk, so the card cannot pop up again at once', async () => {
    const { asker, answerer } = await byVetrinka(() => [creature('glowbun', 6)]);
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    await answerer.box.take('trade.asked');
    const node = await startTalk(asker);
    expect(await answered(asker, answerer)).toEqual([false, false]);
    await send(asker, 'talk.end', { conversation: node.conversation });
    await asker.box.take('talk.ended');
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    expect(await refusal(asker, 'trade.ask')).toBe('notNow');
    server.clock.offset = TRADE_PAUSE_MS;
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    await answerer.box.take('trade.asked');
    expect(logged('trade answered').map((line) => line['end'])).toEqual(['cancelled']);
  });

  it('does not start when the one asked is the one who got busy', async () => {
    const { asker, answerer } = await byVetrinka(() => [creature('glowbun', 6)], true);
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    await answerer.box.take('trade.asked');
    const node = await startTalk(answerer);
    expect(await answered(asker, answerer)).toEqual([false, false]);
    await send(answerer, 'talk.end', { conversation: node.conversation });
    await answerer.box.take('talk.ended');
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    await answerer.box.take('trade.asked');
    expect(logged('trade answered').map((line) => line['end'])).toEqual(['gone']);
  });

  it('starts for a duel ask the asker ended by starting a talk too', async () => {
    const { asker, answerer } = await byVetrinka(threeStanding);
    await send(asker, 'duel.ask', { to: keyOf(answerer), even: true });
    await answerer.box.take('duel.asked');
    const node = await startTalk(asker);
    await Promise.all([asker.box.take('duel.answered'), answerer.box.take('duel.answered')]);
    await send(asker, 'talk.end', { conversation: node.conversation });
    await asker.box.take('talk.ended');
    await send(asker, 'duel.ask', { to: keyOf(answerer), even: true });
    expect(await refusal(asker, 'duel.ask')).toBe('notNow');
    expect(logged('duel answered').map((line) => line['end'])).toEqual(['cancelled']);
  });

  it('ends an ask at once when the asker drops, and pauses the pair', async () => {
    const asker = await server.player('Test Asker', spawn(), { team: [creature('glowbun', 6)] });
    const answerer = await server.player('Test Answerer', ringTile(spawn(), 1), { team: [creature('pinwhirl', 8)] });
    await send(asker, 'trade.ask', { to: keyOf(answerer) });
    await answerer.box.take('trade.asked');
    const { reconnectionToken } = asker.room;
    await asker.room.leave(false);
    expect((await answerer.box.take<TradeAnsweredMessage>('trade.answered')).yes).toBe(false);
    const back: Room<unknown, WorldState> = await server.colyseus.sdk.reconnect<WorldState>(reconnectionToken);
    back.reconnection.enabled = false;
    const again: Player = { ...asker, room: back, box: inbox(back) };
    await again.box.take<ProgressMessage>('progress');
    await send(again, 'trade.ask', { to: keyOf(answerer) });
    expect(await refusal(again, 'trade.ask')).toBe('notNow');
    expect(logged('trade answered').map((line) => line['end'])).toEqual(['cancelled']);
  });
});
