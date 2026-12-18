import { PROTOCOL_VERSION, createRng, emptyProgress, findPath, isWalkable, newCreature, shrineAt, xpToNextLevel, type CreatureInstance, type MoveOffer, type Point, type Progress, type Refused, type Rng, type StormEndedMessage, type StormRewardMessage, type TalkNode } from '@nebotok/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OwedRewards } from '../src/storm-rewards.ts';
import { STORM_AFTER_MS } from '../src/storms.ts';
import type { WorldState } from '../src/world-state.ts';
import type { WorldRoom } from '../src/world-room.ts';
import { until } from './helpers.ts';
import { beside, inbox, send, sleep, storyServer, type Player } from './story-server.ts';

const POST = 'post-island';
const HINT = 'storm-hint-heard';
/** One courier needs 2 calm, two need 5: three plain wisps and the gust, everything a storm has. */
const TARGETS = [2, 5, 6];

let server: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  server = await storyServer({
    change: (world) => {
      // No tall grass, so walking to a wisp never meets a wild creature on the way.
      const maps = new Map([...world.maps].map(([id, map]) => [id, { ...map, encounterAreas: [] }]));
      const post = maps.get(world.map.id);
      if (!post) throw new Error('no start map');
      return {
        ...world,
        maps,
        map: post,
        // Wisps never drift or come back during a test: each storm has exactly four, the third a gust when two couriers are there.
        storms: { ...world.storms, everyMinutes: { min: 1, max: 1 }, wisps: { count: 4, gustEvery: 3, driftMs: 600_000, reach: 6 }, calm: { wisp: 1, gust: 2, targets: TARGETS } },
      };
    },
  });
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  server.clock.offset = 0;
  await server.reset();
});

const post = () => server.world.map;
const spawn = (): Point => post().spawns['player'] ?? { x: 1, y: 1 };
const team = (): CreatureInstance[] => [newCreature('glowbun', 4, server.world.battle)];
const flagged = (...flags: string[]): Partial<Progress> => ({ team: team(), story: { ...emptyProgress().story, flags } });

const storm = (who: Player) => who.room.state.storm;
// A courier off the storm's island is sent no wisps at all.
const wisps = (who: Player) => [...(storm(who).wisps?.values() ?? [])].map(({ id, x, y, gust }) => ({ id, x, y, gust }));
const at = (who: Player): Point => {
  const shown = who.room.state.players.get(who.room.sessionId);
  return { x: shown?.x ?? 0, y: shown?.y ?? 0 };
};
const itemsOf = (who: Player, item: string) => server.temp.services.progress.load(who.id)?.data.inventory.find((entry) => entry.item === item)?.count ?? 0;

/** Asks for a storm over the post island as admin.ts does, and waits for it. */
async function askStorm(who: Player) {
  server.temp.services.stormRequests.request(POST, Date.now() + server.clock.offset);
  await until(() => storm(who).phase === 'active', 'the storm to start', Date.now() + 5_000);
}

/** Walks `who` onto the plain wisp `id` and waits for it to pop. */
async function walkOnto(who: Player, id: number) {
  const wisp = wisps(who).find((each) => each.id === id);
  if (!wisp) return;
  await send(who, 'walk.to', { x: wisp.x, y: wisp.y });
  await until(() => storm(who).wisps?.has(String(id)) === false, `wisp ${id} to pop`, Date.now() + 6_000);
}

/** A plain wisp `who` can walk onto without passing over another, so walking there pops exactly one. */
function clearPlain(who: Player): number {
  const all = wisps(who);
  const clear = all.find((wisp) => !wisp.gust && (findPath(post(), at(who), wisp) ?? []).every((tile) => !all.some((other) => other.id !== wisp.id && other.x === tile.x && other.y === tile.y)));
  if (!clear) throw new Error('no plain wisp to walk onto without passing over another');
  return clear.id;
}

/** A tile beside `point` that `who` can walk to without stepping on any wisp. */
function clearBeside(who: Player, point: Point): Point {
  const all = wisps(who);
  const onWisp = (tile: Point) => all.some((wisp) => wisp.x === tile.x && wisp.y === tile.y);
  const clear = around(point).find((tile) => !onWisp(tile) && (findPath(post(), at(who), tile) ?? []).every((step) => !onWisp(step)));
  if (!clear) throw new Error(`no tile beside ${point.x},${point.y} to walk to without passing over a wisp`);
  return clear;
}

/** Two walkable tiles around `point`, diagonals too, off shrines. */
function around(point: Point): Point[] {
  const tiles: Point[] = [];
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
    const tile = { x: point.x + dx, y: point.y + dy };
    if (isWalkable(post(), tile) && shrineAt(post(), tile) === null && !Object.values(post().npcs).some((npc) => npc.x === tile.x && npc.y === tile.y)) tiles.push(tile);
  }
  if (tiles.length < 2) throw new Error(`fewer than two tiles around ${point.x},${point.y}`);
  return tiles;
}

/** Walks `who` onto each plain wisp in turn, one at a time, while the storm lasts. */
async function popPlain(who: Player): Promise<void> {
  const next = wisps(who).find((wisp) => !wisp.gust);
  if (storm(who).phase !== 'active' || !next) return;
  await walkOnto(who, next.id);
  return popPlain(who);
}

async function walkTo(who: Player, tile: Point) {
  await send(who, 'walk.to', tile);
  await until(() => at(who).x === tile.x && at(who).y === tile.y && who.room.state.players.get(who.room.sessionId)?.moving === false, `the walk to ${tile.x},${tile.y}`, Date.now() + 6_000);
}

const roomOf = (who: Player) => server.colyseus.getRoomById<WorldRoom>(who.room.roomId);
const seatOf = (who: Player) => (roomOf(who) as unknown as { seats: Map<string, { progress: Progress }> }).seats.get(who.room.sessionId)!;
const owedRewards = (who: Player) => (roomOf(who) as unknown as { stormRewardsOwed: OwedRewards }).stormRewardsOwed;
/** Gives the room of `who` a storm RNG from `seed`, so its next storm lays out its wisps the same way every run. */
const seedStorms = (who: Player, seed: string) => {
  (roomOf(who) as unknown as { stormRng: Rng | null }).stormRng = createRng(seed);
};

/** The first walkable tile off shrines `distance` steps from `from` (in a square ring), or a failed test. */
function ringTile(from: Point, distance: number): Point {
  for (let dx = -distance; dx <= distance; dx += 1) {
    for (let dy = -distance; dy <= distance; dy += 1) {
      const tile = { x: from.x + dx, y: from.y + dy };
      if (Math.max(Math.abs(dx), Math.abs(dy)) === distance && isWalkable(post(), tile) && shrineAt(post(), tile) === null) return tile;
    }
  }
  throw new Error(`nothing free ${distance} tiles from ${from.x},${from.y}`);
}

describe('storm events', () => {
  it('comes after the drawn minutes of play only to an island where someone heard the hint', async () => {
    const unhinted = await server.player('Test Unhinted', spawn(), flagged());
    await sleep(200);
    server.clock.offset += 5 * 60_000;
    await sleep(300);
    expect(storm(unhinted).phase).toBe('');
    const hinted = await server.player('Test Hinted', spawn(), flagged(HINT));
    await sleep(200);
    server.clock.offset += 61_000;
    await until(() => storm(hinted).phase === 'active', 'the scheduled storm');
    expect(storm(hinted).island).toBe(POST);
    expect(storm(unhinted).island).toBe(POST);
    expect(server.logged.lines.some((line) => JSON.stringify(line).includes('"storm started"') && JSON.stringify(line).includes('"asked":false'))).toBe(true);
  });

  it('lets one courier push a storm back alone, and gives them the reward', async () => {
    const solo = await server.player('Test Solo', spawn(), flagged());
    await askStorm(solo);
    expect(storm(solo)).toMatchObject({ island: POST, map: POST, calm: 0, target: TARGETS[0] });
    expect(wisps(solo)).toHaveLength(4);
    expect(wisps(solo).some((wisp) => wisp.gust)).toBe(false);
    await popPlain(solo);
    await until(() => storm(solo).phase === 'calmed', 'the rainbow');
    expect(await solo.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'storm', island: POST, end: 'calmed', helped: true });
    const reward = await solo.box.take<StormRewardMessage>('storm.reward');
    // The test story's bag knows only treats, so the ingredient of the reward is left out.
    expect(reward).toMatchObject({ island: POST, items: [{ item: 'storm-treat', count: 2 }], xp: server.world.storms.rewards.xp });
    expect(reward.creatures).toHaveLength(1);
    expect(itemsOf(solo, 'storm-treat')).toBe(2);
    server.clock.offset += STORM_AFTER_MS;
    await until(() => storm(solo).phase === '' && storm(solo).island === '', 'a clear sky');
  });

  it('needs two couriers beside a gust, raises the target for a late arrival, and rewards only those who popped', async () => {
    const first = await server.player('Test First', spawn(), flagged());
    const elsewhere = await server.player('Test Elsewhere', { map: 'vetrnica', ...(server.world.maps.get('vetrnica')?.spawns['player'] ?? { x: 0, y: 0 }) }, flagged('vetrnica-open'));
    await askStorm(first);
    expect(storm(first).target).toBe(TARGETS[0]);
    const second = await server.player('Test Second', spawn(), flagged());
    await until(() => storm(first).target === TARGETS[1], 'the target to grow for two');
    // Someone on another island sees the storm too, for the banner, and cannot pop its wisps.
    expect(storm(elsewhere)).toMatchObject({ island: POST, phase: 'active' });
    const any = wisps(elsewhere)[0];
    await send(elsewhere, 'storm.pop', { wisp: any?.id ?? 1 });
    expect((await elsewhere.box.take<Refused>('refused')).reason).toBe('tooFar');

    // The storm began with one courier, so it has no gust; a new one comes only with a drift. It
    // drifts away, and the next starts with both couriers there.
    server.clock.offset += server.world.storms.lastsSeconds * 1_000;
    await until(() => storm(first).phase === 'drifted', 'the first storm to drift away');
    server.clock.offset += STORM_AFTER_MS;
    await until(() => storm(first).phase === '', 'a clear sky');
    for (const who of [first, second, elsewhere]) who.box.heard.length = 0;

    await askStorm(first);
    expect(storm(first).target).toBe(TARGETS[1]);
    const gust = wisps(first).find((wisp) => wisp.gust);
    if (!gust) throw new Error('no gust with two couriers');
    const [one, two] = around(gust);
    await walkTo(first, one!);
    await send(first, 'storm.pop', { wisp: gust.id });
    expect((await first.box.take<Refused>('refused')).reason).toBe('notNow');
    expect(storm(first).wisps?.has(String(gust.id))).toBe(true);
    await walkTo(second, two!);
    await until(() => storm(first).wisps?.has(String(gust.id)) === false, 'the gust to pop for both');
    expect(storm(first).helpers).toBe(2);
    await popPlain(first);
    await until(() => storm(first).phase === 'calmed', 'the rainbow');

    expect(await first.box.take<StormEndedMessage>('storm.ended')).toMatchObject({ helped: true });
    expect(await second.box.take<StormEndedMessage>('storm.ended')).toMatchObject({ helped: true });
    expect(await elsewhere.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'storm', island: POST, end: 'calmed', helped: false });
    await first.box.take('storm.reward');
    await second.box.take('storm.reward');
    await sleep(300);
    expect(elsewhere.box.has('storm.reward')).toBe(false);
    expect(itemsOf(elsewhere, 'storm-treat')).toBe(0);
  });

  it('counts a dropped courier for neither the target nor a gust', async () => {
    const first = await server.player('Test First', spawn(), flagged());
    const dropper = await server.player('Test Dropper', spawn(), flagged());
    // A freshly seeded storm sometimes leaves no way to the gust that misses every wisp; this seed leaves one.
    seedStorms(first, 'dropped courier');
    await askStorm(first);
    expect(storm(first).target).toBe(TARGETS[1]);
    const gust = wisps(first).find((wisp) => wisp.gust);
    if (!gust) throw new Error('no gust with two couriers');
    // Walking onto a plain wisp pops it, so the dropper goes beside the gust without touching one.
    await walkTo(dropper, clearBeside(dropper, gust));
    expect({ helpers: storm(first).helpers, calm: storm(first).calm }).toEqual({ helpers: 0, calm: 0 });
    await dropper.room.leave(false);
    await until(() => first.room.state.players.get(dropper.room.sessionId)?.connected === false, 'the drop to show');
    // Left alone, the courier who stayed gets one courier's target, and the gust calms into a plain wisp they can pop.
    await until(() => storm(first).target === TARGETS[0], 'the target to fall back for one');
    expect(storm(first).wisps?.get(String(gust.id))?.gust).toBe(false);
    expect({ helpers: storm(first).helpers, calm: storm(first).calm }).toEqual({ helpers: 0, calm: 0 });
  });

  it('drifts away when time runs out, with no reward and no penalty', async () => {
    const watcher = await server.player('Test Watcher', spawn(), flagged());
    await askStorm(watcher);
    const before = server.temp.services.progress.load(watcher.id)?.data;
    server.clock.offset += server.world.storms.lastsSeconds * 1_000;
    await until(() => storm(watcher).phase === 'drifted', 'the storm to drift away');
    expect(await watcher.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'storm', island: POST, end: 'drifted', helped: false });
    expect(wisps(watcher)).toEqual([]);
    await sleep(300);
    expect(watcher.box.has('storm.reward')).toBe(false);
    expect(server.temp.services.progress.load(watcher.id)?.data.inventory).toEqual(before?.inventory);
  });

  it('keeps the reward of a helper who left mid-storm until they come back', async () => {
    const leaver = await server.player('Test Leaver', spawn(), flagged());
    const stayer = await server.player('Test Stayer', spawn(), flagged());
    await askStorm(leaver);
    // One wisp each, so the storm is pushed back only once both have helped.
    await walkOnto(leaver, clearPlain(leaver));
    await leaver.room.leave();
    await until(() => storm(stayer).target === TARGETS[0], 'the target to fall back for one');
    await walkOnto(stayer, clearPlain(stayer));
    await until(() => storm(stayer).phase === 'calmed', 'the rainbow');
    await stayer.box.take('storm.reward');
    expect(itemsOf(leaver, 'storm-treat')).toBe(0);

    server.colyseus.sdk.auth.token = leaver.token;
    const room = await server.colyseus.sdk.joinOrCreate<WorldState>('world', { protocol: PROTOCOL_VERSION });
    room.reconnection.enabled = false;
    const box = inbox(room);
    expect(await box.take<StormRewardMessage>('storm.reward')).toMatchObject({ island: POST });
    await until(() => itemsOf(leaver, 'storm-treat') === 2, 'the reward to be saved');
  });

  it('gives a deleted helper\'s reward to nobody, even a new profile that gets the same id', async () => {
    const stayer = await server.player('Test Stayer', spawn(), flagged());
    const leaver = await server.player('Test Leaver', spawn(), flagged());
    await askStorm(leaver);
    // One wisp each, so the storm is pushed back only once both have helped.
    await walkOnto(leaver, clearPlain(leaver));
    await leaver.room.leave();
    await until(() => storm(stayer).target === TARGETS[0], 'the target to fall back for one');
    await walkOnto(stayer, clearPlain(stayer));
    await until(() => storm(stayer).phase === 'calmed', 'the rainbow');
    await stayer.box.take('storm.reward');

    server.temp.services.profiles.remove(leaver.id);
    server.clock.offset += 1_000;
    const newcomer = await server.player('Test Newcomer', spawn(), flagged());
    expect(newcomer.id).toBe(leaver.id);
    await sleep(500);
    expect(newcomer.box.has('storm.reward')).toBe(false);
    expect(itemsOf(newcomer, 'storm-treat')).toBe(0);
  });

  it('holds a helper\'s reward until their move offer is answered, so its level up never lands on another offer', async () => {
    const lookout = post().marks['lookout']!;
    const level = 14;
    const learner = { ...newCreature('glowbun', level, server.world.battle), xp: xpToNextLevel(level) - 1, moves: ['sun-ray', 'storm-tap', 'sun-call', 'heat-shimmer'] };
    const learning = await server.player('Test Learner', ringTile(lookout, 3), { ...flagged(), team: [learner] });
    // The load repair drops the test story's quest ids from the save, so the quest is made active in memory, as Mehurka's talk would.
    const seat = seatOf(learning);
    seat.progress = { ...seat.progress, story: { ...seat.progress.story, active: [{ quest: 'test-walk', step: 0, count: 0 }] } };
    await walkTo(learning, beside(post(), lookout));
    const offer = await learning.box.take<MoveOffer>('move.offer');

    await askStorm(learning);
    await popPlain(learning);
    await until(() => storm(learning).phase === 'calmed', 'the rainbow');
    expect(await learning.box.take<StormEndedMessage>('storm.ended')).toMatchObject({ helped: true });
    await sleep(300);
    expect(learning.box.has('storm.reward')).toBe(false);
    expect(itemsOf(learning, 'storm-treat')).toBe(0);

    await send(learning, 'move.choose', { offer: offer.offer, forget: null });
    expect(await learning.box.take<StormRewardMessage>('storm.reward')).toMatchObject({ island: POST });
    await until(() => itemsOf(learning, 'storm-treat') === 2, 'the reward to be saved');
  });

  it('holds a helper\'s reward while they talk, and gives it once the talk ends', async () => {
    const talker = await server.player('Test Talker', beside(post(), post().npcs['bavko']!), flagged());
    await send(talker, 'talk.start', { npc: 'bavko' });
    const { conversation } = await talker.box.take<TalkNode>('talk.node');
    // Owed as a calmed storm owes it: a talk stops walking, so a talker cannot pop the last wisp themselves.
    owedRewards(talker).owe(talker.id, { kind: 'storm', island: POST, at: Date.now() + server.clock.offset });
    await sleep(300);
    expect(talker.box.has('storm.reward')).toBe(false);
    expect(itemsOf(talker, 'storm-treat')).toBe(0);

    await send(talker, 'talk.end', { conversation });
    await talker.box.take('talk.ended');
    expect(await talker.box.take<StormRewardMessage>('storm.reward')).toMatchObject({ island: POST });
    await until(() => itemsOf(talker, 'storm-treat') === 2, 'the reward to be saved');
  });
});
