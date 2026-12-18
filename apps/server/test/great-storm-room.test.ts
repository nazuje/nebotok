import {
  DIRECTIONS,
  GREAT_AFTER_MS,
  emptyProgress,
  isWalkable,
  newCreature,
  shrineAt,
  stepFrom,
  type CreatureInstance,
  type GreatStormEvent,
  type GreatStormFile,
  type Point,
  type Progress,
  type QuestChanged,
  type StormEndedMessage,
  type StormRewardMessage,
  type TalkNode,
} from '@nebotok/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mayRingBell, type GreatStormDesk } from '../src/great-storms.ts';
import { MAX_OWED_REWARDS, createOwedRewards, type OwedRewards } from '../src/storm-rewards.ts';
import { STORM_AFTER_MS, type StormSeat } from '../src/storms.ts';
import type { WorldRoom } from '../src/world-room.ts';
import { until } from './helpers.ts';
import { AT_BELL, send, sleep, storyServer, testStory, type Player } from './story-server.ts';

const POST = 'post-island';
/** For tests that walk a courier through both stages, which take longer than most room tests. */
const LONG_MS = 40_000;
const VETRNICA = 'vetrnica';
const HINT = 'storm-hint-heard';
const FRIEND = 'cloud-friends-done';

/**
 * The great storm with small numbers: one courier opens the eye at 2 calm and calms it 3 later; two
 * open it at 3 (three plain wisps, or the gust and a plain one) and calm it 8 later. Wisps never
 * drift or come back, and lit spots move only every 30 s, so a test walks onto them in time.
 */
const great = (real: GreatStormFile, change: Partial<GreatStormFile> = {}): GreatStormFile => ({
  ...real,
  lastsSeconds: 600,
  emptySeconds: 90,
  restMinutes: { calmed: 10, drifted: 2 },
  everyNthStorm: 5,
  wisps: { count: 4, gustEvery: 3, driftMs: 600_000, reach: 6 },
  eye: { spots: 2, lookMs: 30_000, everyMs: 250 },
  calm: { wisp: 1, gust: 2, spot: 1, together: 3, beacon: 1, wispTargets: [2, 3, 3], eyeTargets: [3, 8, 8] },
  ...change,
});

let server: Awaited<ReturnType<typeof storyServer>>;
let real: GreatStormFile;
beforeAll(async () => {
  server = await storyServer({
    change: (world) => {
      // No tall grass, so walking to a wisp or a lit spot never meets a wild creature on the way.
      const maps = new Map([...world.maps].map(([id, map]) => [id, { ...map, encounterAreas: [] }]));
      const post = maps.get(world.map.id);
      if (!post) throw new Error('no start map');
      real = world.greatStorm;
      return { ...world, maps, map: post, storms: { ...world.storms, everyMinutes: { min: 1, max: 1 } }, greatStorm: great(world.greatStorm) };
    },
  });
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  server.clock.offset = 0;
  tune();
  await server.reset();
});

/** Sets the great storm's numbers for the rooms made after it; each test's room is made by its first player. */
function tune(change: Partial<GreatStormFile> = {}) {
  (server.world as { greatStorm: GreatStormFile }).greatStorm = great(real, change);
}

const now = () => Date.now() + server.clock.offset;
const post = () => server.world.map;
const mapOf = (id: string) => {
  const map = server.world.maps.get(id);
  if (!map) throw new Error(`no map ${id}`);
  return map;
};
const spawn = (): Point => post().spawns['player'] ?? { x: 1, y: 1 };
const team = (): CreatureInstance[] => [newCreature('glowbun', 4, server.world.battle)];
// Without the storm hint, so no ordinary storm is scheduled while a test moves the clock on.
const flagged = (...flags: string[]): Partial<Progress> => ({ team: team(), story: { ...emptyProgress().story, flags } });

const storm = (who: Player) => who.room.state.storm;
const wisps = (who: Player) => [...(storm(who).wisps?.values() ?? [])].map(({ id, x, y, gust }) => ({ id, x, y, gust }));
const spots = (who: Player) => [...(storm(who).spots?.values() ?? [])].map(({ id, x, y, held }) => ({ id, x, y, held }));
const beacons = (who: Player) => [...(storm(who).beacons?.values() ?? [])].map(({ island, lit }) => ({ island, lit }));
const at = (who: Player): Point => {
  const shown = who.room.state.players.get(who.room.sessionId);
  return { x: shown?.x ?? 0, y: shown?.y ?? 0 };
};
const itemsOf = (who: Player, item: string) => server.temp.services.progress.load(who.id)?.data.inventory.find((entry) => entry.item === item)?.count ?? 0;
const logged = (message: string) => server.logged.lines.filter((line) => (line as { msg?: string }).msg === message) as Record<string, unknown>[];

const roomOf = (who: Player) => server.colyseus.getRoomById<WorldRoom>(who.room.roomId);
const seatOf = (who: Player) => (roomOf(who) as unknown as { seats: Map<string, { progress: Progress }> }).seats.get(who.room.sessionId)!;
const owedRewards = (who: Player) => (roomOf(who) as unknown as { stormRewardsOwed: OwedRewards }).stormRewardsOwed;
const liveGreat = (who: Player) => (roomOf(who) as unknown as { greatDesk: { live(): GreatStormEvent | null } }).greatDesk.live();

/** Puts `who` at the test storm quest's `helpStorm` step, in memory: the load repair drops the test story's quest ids from saves. */
function atBellStep(who: Player) {
  const seat = seatOf(who);
  seat.progress = { ...seat.progress, story: { ...seat.progress.story, active: [{ quest: AT_BELL.quest, step: 0, count: 0 }] } };
}

/** The walkable tiles next to `point`, away from shrines. */
function sides(point: Point): Point[] {
  return DIRECTIONS.map((direction) => stepFrom(point, direction)).filter((tile) => isWalkable(post(), tile) && shrineAt(post(), tile) === null);
}
const besideVetrinka = (nth = 0): Point => {
  const tile = sides(post().npcs['vetrinka']!)[nth];
  if (!tile) throw new Error('no tile beside Vetrinka');
  return tile;
};

/** A tile on Vetrnica's shrine or next to it, where a courier lights its beacon. */
function onVetrnicaShrine(): Point & { readonly map: string } {
  const map = mapOf(VETRNICA);
  const shrine = Object.values(map.shrines)[0];
  if (!shrine) throw new Error('Vetrnica has no shrine');
  const tile = [shrine, ...DIRECTIONS.map((direction) => stepFrom(shrine, direction))].find((each) => isWalkable(map, each));
  if (!tile) throw new Error('nothing walkable at Vetrnica\'s shrine');
  return { map: VETRNICA, ...tile };
}

/** A walkable tile on Vetrnica a few steps from its shrine and out of its reach, nearest first. */
function nearVetrnicaShrine(): Point & { readonly map: string } {
  const map = mapOf(VETRNICA);
  const shrine = Object.values(map.shrines)[0];
  if (!shrine) throw new Error('Vetrnica has no shrine');
  const offsets = [-3, -2, -1, 0, 1, 2, 3];
  const around = offsets.flatMap((dy) => offsets.map((dx) => ({ x: shrine.x + dx, y: shrine.y + dy })));
  const tile = around
    .filter((each) => isWalkable(map, each) && shrineAt(map, each) === null)
    .toSorted((a, b) => Math.abs(a.x - shrine.x) + Math.abs(a.y - shrine.y) - (Math.abs(b.x - shrine.x) + Math.abs(b.y - shrine.y)))[0];
  if (!tile) throw new Error('nowhere to wait near Vetrnica\'s shrine');
  return { map: VETRNICA, ...tile };
}

async function walkTo(who: Player, tile: Point) {
  await send(who, 'walk.to', { x: tile.x, y: tile.y });
  await until(() => at(who).x === tile.x && at(who).y === tile.y && who.room.state.players.get(who.room.sessionId)?.moving === false, `the walk to ${tile.x},${tile.y}`, Date.now() + 6_000);
}

/** Asks for the great storm as admin.ts does, and waits for it. */
async function askGreat(who: Player) {
  server.temp.services.stormRequests.request(server.world.greatStorm.island, now(), 'great');
  await until(() => storm(who).phase === 'active' && storm(who).kind === 'great', 'the great storm to start', Date.now() + 5_000);
}

/** Walks `who` onto plain wisps one at a time until the eye opens. */
async function popToEye(who: Player): Promise<void> {
  if (storm(who).stage !== 'wisps') return;
  const next = wisps(who).find((wisp) => !wisp.gust);
  if (!next) throw new Error('no plain wisp left before the eye');
  await send(who, 'walk.to', { x: next.x, y: next.y });
  await until(() => storm(who).wisps?.has(String(next.id)) === false || storm(who).stage === 'eye', `wisp ${next.id} to pop`, Date.now() + 6_000);
  return popToEye(who);
}

/** Walks `who` onto the lit spot `id` and waits until it shows held. */
async function holdSpot(who: Player, id: number) {
  const spot = spots(who).find((each) => each.id === id);
  if (!spot) throw new Error(`no lit spot ${id}`);
  await walkTo(who, spot);
  await until(() => storm(who).spots?.get(String(id))?.held === true, `spot ${id} to be held`, Date.now() + 3_000);
}

/** The kinds of the next `count` storm rewards `who` is given, in order. */
async function rewardKinds(who: Player, count: number): Promise<string[]> {
  if (count === 0) return [];
  const { kind } = await who.box.take<StormRewardMessage>('storm.reward');
  return [kind, ...(await rewardKinds(who, count - 1))];
}

async function talkTo(who: Player, npc: string): Promise<TalkNode> {
  await send(who, 'talk.start', { npc });
  return who.box.take<TalkNode>('talk.node');
}

/** Rings Vetrinka's bell with the first bell choice shown, and returns the node the talk went on at; the talk is ended after. */
async function ring(who: Player): Promise<string> {
  const ask = await talkTo(who, 'vetrinka');
  expect(ask.node).toBe('bell-ask');
  await send(who, 'talk.next', { conversation: ask.conversation, choice: ask.choices[0] });
  // The bell's own line shows first, as a fight's does; going on from it rings.
  const bell = await who.box.take<TalkNode>('talk.node');
  expect(bell.node).toBe('bell');
  await send(who, 'talk.next', { conversation: bell.conversation, choice: null });
  const answer = await who.box.take<TalkNode>('talk.node');
  await send(who, 'talk.end', { conversation: answer.conversation });
  await who.box.take('talk.ended');
  return answer.node;
}

describe('the great storm', () => {
  it('starts at the bell of a courier at the step, lets a friend join it, and rests after it drifts', async () => {
    const caller = await server.player('Test Caller', besideVetrinka(0), flagged());
    const friend = await server.player('Test Friend', besideVetrinka(1), flagged(FRIEND));
    atBellStep(caller);

    expect(await ring(caller)).toBe('bell-started');
    await until(() => storm(caller).kind === 'great' && storm(caller).phase === 'active', 'the great storm');
    expect(storm(caller)).toMatchObject({ island: POST, stage: 'wisps', mark: 3 });
    expect(logged('great storm started')).toEqual([expect.objectContaining({ how: 'called', couriers: 2 })]);
    // The friend's bell shows their own choice, and joins the storm under way.
    expect(await ring(friend)).toBe('bell-started');
    expect(logged('great storm started')).toHaveLength(1);
    expect(logged('great storm called').map((line) => line['answer'])).toEqual(['started', 'started']);

    server.clock.offset += server.world.greatStorm.lastsSeconds * 1_000;
    await until(() => storm(caller).phase === 'drifted', 'the great storm to drift away');
    expect(await ring(caller)).toBe('bell-resting');
    server.clock.offset += GREAT_AFTER_MS;
    await until(() => storm(caller).phase === '' && storm(caller).kind === '', 'a clear sky');
    expect(await ring(friend)).toBe('bell-resting');
    server.clock.offset += 2 * 60_000;
    expect(await ring(caller)).toBe('bell-started');
    await until(() => storm(caller).phase === 'active', 'the great storm again');
  });

  it('answers busy while an ordinary storm is out, and starts none', async () => {
    const caller = await server.player('Test Caller', besideVetrinka(), flagged());
    atBellStep(caller);
    server.temp.services.stormRequests.request(POST, now());
    await until(() => storm(caller).phase === 'active' && storm(caller).kind === 'storm', 'an ordinary storm');
    expect(await ring(caller)).toBe('bell-busy');
    expect(storm(caller).kind).toBe('storm');
    expect(logged('great storm started')).toEqual([]);
  });

  it('answers started during an ordinary storm\'s ending, and starts the great storm once the ending is over', async () => {
    const caller = await server.player('Test Caller', besideVetrinka(), flagged());
    atBellStep(caller);
    server.temp.services.stormRequests.request(POST, now());
    await until(() => storm(caller).phase === 'active' && storm(caller).kind === 'storm', 'an ordinary storm');
    server.clock.offset += server.world.storms.lastsSeconds * 1_000;
    await until(() => storm(caller).phase === 'drifted', 'the ordinary storm to drift away');
    expect(await ring(caller)).toBe('bell-started');
    // The ordinary storm's ending still shows, so the great storm waits for it instead of cutting it short.
    expect(storm(caller)).toMatchObject({ kind: 'storm', phase: 'drifted' });
    expect(logged('great storm started')).toEqual([]);
    server.clock.offset += STORM_AFTER_MS;
    await until(() => storm(caller).kind === 'great' && storm(caller).phase === 'active', 'the great storm after the ending');
    expect(logged('great storm started')).toEqual([expect.objectContaining({ how: 'called' })]);
  });

  it('starts for admin.ts whatever the rest time, and answers a second request busy', async () => {
    const watcher = await server.player('Test Watcher', spawn(), flagged());
    await askGreat(watcher);
    expect(logged('great storm started')).toEqual([expect.objectContaining({ how: 'asked', island: POST, couriers: 1 })]);
    server.temp.services.stormRequests.request(POST, now());
    await until(() => logged('storm requested').length === 2, 'the ordinary request');
    expect(logged('storm requested').map((line) => [line['kind'], line['answer']])).toEqual([
      ['great', 'started'],
      ['storm', 'busy'],
    ]);
    expect(storm(watcher).kind).toBe('great');

    server.clock.offset += server.world.greatStorm.lastsSeconds * 1_000;
    await until(() => storm(watcher).phase === 'drifted', 'the drift');
    server.clock.offset += GREAT_AFTER_MS;
    await until(() => storm(watcher).phase === '', 'a clear sky');
    await askGreat(watcher);
  });

  it('lets one courier calm both stages, with Vetrnica\'s shrine lit once a stage by stepping onto it, and rewards both with the step', async () => {
    const solo = await server.player('Test Solo', spawn(), flagged());
    const lighter = await server.player('Test Lighter', nearVetrnicaShrine(), flagged('vetrnica-open'));
    const frost = await server.player('Test Frost', { map: 'ivje', ...(mapOf('ivje').spawns['player'] ?? { x: 0, y: 0 }) }, flagged('ivje-open'));
    atBellStep(solo);
    await askGreat(solo);
    // Walking onto the shrine lights it: its beam brings 1 calm of the 2 the eye needs.
    await walkTo(lighter, onVetrnicaShrine());
    await until(() => storm(solo).beams === 1, 'the first beam');
    expect(storm(solo).calm).toBe(1);
    expect(beacons(lighter)).toEqual([{ island: VETRNICA, lit: true }]);
    expect(beacons(frost)).toEqual([{ island: 'ivje', lit: false }]);
    expect(beacons(solo)).toEqual([]);
    expect(wisps(lighter)).toEqual([]);

    await popToEye(solo);
    await until(() => storm(solo).stage === 'eye', 'the eye');
    await walkTo(lighter, nearVetrnicaShrine());
    await walkTo(lighter, onVetrnicaShrine());
    await until(() => storm(solo).beams === 2, 'the shrine lit again in the eye');
    expect(logged('great storm stage')).toEqual([expect.objectContaining({ stage: 'eye', couriers: 1 })]);
    expect(spots(solo)).toHaveLength(1);
    expect(spots(lighter)).toEqual([]);
    expect(spots(frost)).toEqual([]);
    expect(beacons(frost)).toEqual([{ island: 'ivje', lit: false }]);
    await holdSpot(solo, spots(solo)[0]!.id);
    await until(() => storm(solo).phase === 'calmed', 'the rainbow');
    expect(logged('beacon lit').map((line) => [line['island'], line['playerId']])).toEqual([
      [VETRNICA, lighter.id],
      [VETRNICA, lighter.id],
    ]);
    expect(logged('great storm ended')).toEqual([expect.objectContaining({ end: 'calmed', helpers: 2, beams: 2 })]);

    expect(await solo.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'great', island: POST, end: 'calmed', helped: true });
    expect(await lighter.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'great', island: POST, end: 'calmed', helped: true });
    expect(await frost.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'great', island: POST, end: 'calmed', helped: false });
    const rewards = await Promise.all([solo, lighter].map((helper) => helper.box.take<StormRewardMessage>('storm.reward')));
    for (const reward of rewards) expect(reward).toMatchObject({ kind: 'great', island: POST, items: [{ item: 'storm-treat', count: 3 }], xp: server.world.greatStorm.rewards.xp });
    await until(() => itemsOf(solo, 'storm-treat') === 3 && itemsOf(lighter, 'storm-treat') === 3, 'the rewards to be saved');
    expect(seatOf(solo).progress.story.done).toContain(AT_BELL.quest);
    expect((await solo.box.take<QuestChanged>('quest.changed')).quest).toBe(AT_BELL.quest);
    await sleep(300);
    expect(frost.box.has('storm.reward')).toBe(false);
    server.clock.offset += GREAT_AFTER_MS;
    await until(() => storm(solo).phase === '' && storm(lighter).beacons?.size === 0, 'a clear sky');
  });

  it('lights no shrine for a courier already by it as the storm starts or the eye opens, until they step away and back', async () => {
    const solo = await server.player('Test Solo', spawn(), flagged());
    const parked = await server.player('Test Parked', onVetrnicaShrine(), flagged('vetrnica-open'));
    await askGreat(solo);
    await sleep(500);
    expect({ beams: storm(solo).beams, calm: storm(solo).calm }).toEqual({ beams: 0, calm: 0 });
    expect(beacons(parked)).toEqual([{ island: VETRNICA, lit: false }]);
    await walkTo(parked, nearVetrnicaShrine());
    await sleep(300);
    expect(storm(solo).beams).toBe(0);
    await walkTo(parked, onVetrnicaShrine());
    await until(() => storm(solo).beams === 1 && beacons(parked)[0]?.lit === true, 'the beam after stepping back');

    // Still by the shrine as the eye opens: no beam until another step away and back.
    await popToEye(solo);
    await until(() => storm(solo).stage === 'eye' && beacons(parked)[0]?.lit === false, 'the eye, with the shrine dark again');
    await sleep(500);
    expect(storm(solo).beams).toBe(1);
    await walkTo(parked, nearVetrnicaShrine());
    await walkTo(parked, onVetrnicaShrine());
    await until(() => storm(solo).beams === 2, 'the beam in the eye after stepping back');
    expect(logged('beacon lit').map((line) => [line['stage'], line['playerId']])).toEqual([
      ['wisps', parked.id],
      ['eye', parked.id],
    ]);
  }, LONG_MS);

  it('gives a courier on another island the beacon of a great storm that starts as the last one clears', async () => {
    tune({ restMinutes: { calmed: 0, drifted: 0 } });
    const there = await server.player('Test There', nearVetrnicaShrine(), flagged('vetrnica-open'));
    await askGreat(there);
    await until(() => beacons(there).length === 1, 'the first storm\'s beacon');
    server.clock.offset += server.world.greatStorm.lastsSeconds * 1_000;
    await until(() => storm(there).phase === 'drifted', 'the drift');

    // Cleared and started again between two of the room's ticks: the same island, and as many beacons.
    const room = roomOf(there) as unknown as { greatDesk: GreatStormDesk; stormSeats(): StormSeat[] };
    server.clock.offset += GREAT_AFTER_MS;
    expect(room.greatDesk.tick(now(), room.stormSeats())).toBeNull();
    expect(room.greatDesk.request(POST, now(), room.stormSeats())).toBe('started');
    await until(() => storm(there).phase === 'active' && storm(there).beams === 0, 'the second storm');
    // The page reads the second storm's own beacon, so it sees the shrine light.
    await walkTo(there, onVetrnicaShrine());
    await until(() => storm(there).beams === 1, 'the beam');
    await until(() => beacons(there)[0]?.lit === true, 'the second storm\'s beacon lit', Date.now() + 3_000);
    expect(beacons(there)).toEqual([{ island: VETRNICA, lit: true }]);
  });

  it('needs two couriers beside a gust, and gives the burst when every lit spot is held as they move', async () => {
    tune({ eye: { spots: 2, lookMs: 30_000, everyMs: 5_000 }, calm: { ...great(real).calm, eyeTargets: [3, 30, 30] } });
    const first = await server.player('Test First', spawn(), flagged());
    const second = await server.player('Test Second', spawn(), flagged());
    await askGreat(first);
    const gust = wisps(first).find((wisp) => wisp.gust);
    if (!gust) throw new Error('no gust with two couriers');
    const near = DIRECTIONS.map((direction) => stepFrom(gust, direction)).filter((tile) => isWalkable(post(), tile) && !wisps(first).some((wisp) => wisp.x === tile.x && wisp.y === tile.y));
    await walkTo(first, near[0]!);
    await send(first, 'storm.pop', { wisp: gust.id });
    expect((await first.box.take<{ reason: string }>('refused')).reason).toBe('notNow');
    await walkTo(second, near[1] ?? near[0]!);
    await until(() => storm(first).wisps?.has(String(gust.id)) === false, 'the gust to pop for both');
    await popToEye(first);
    await until(() => spots(first).length === 2, 'two lit spots');
    const [one, two] = spots(first);
    await holdSpot(first, one!.id);
    await holdSpot(second, two!.id);
    const before = storm(first).calm;
    server.clock.offset += 30_000;
    await until(() => liveGreat(first)?.together === 1, 'the burst');
    // Both spots gave their calm, and the burst its own on top.
    await until(() => storm(first).calm >= before + 2 + 3, 'the calm of both spots and the burst');
    expect(storm(first).helpers).toBe(2);
  }, LONG_MS);

  it('holds no lit spot for a dropped courier', async () => {
    const stayer = await server.player('Test Stayer', spawn(), flagged());
    const dropper = await server.player('Test Dropper', spawn(), flagged());
    await askGreat(stayer);
    await popToEye(stayer);
    await until(() => spots(stayer).length === 2, 'two lit spots');
    const spot = spots(stayer)[0]!;
    await holdSpot(dropper, spot.id);
    await dropper.room.leave(false);
    await until(() => storm(stayer).spots?.get(String(spot.id))?.held === false, 'the spot to go dark under the dropped courier');
    const calm = storm(stayer).calm;
    await sleep(800);
    expect(storm(stayer).calm).toBe(calm);
    expect(storm(stayer).target).toBe(storm(stayer).mark + 3);
  }, LONG_MS);

  it('drifts away when time runs out, with no reward', async () => {
    const watcher = await server.player('Test Watcher', spawn(), flagged());
    await askGreat(watcher);
    await walkTo(watcher, wisps(watcher).find((wisp) => !wisp.gust)!);
    server.clock.offset += server.world.greatStorm.lastsSeconds * 1_000;
    await until(() => storm(watcher).phase === 'drifted', 'the drift');
    expect(await watcher.box.take<StormEndedMessage>('storm.ended')).toEqual({ kind: 'great', island: POST, end: 'drifted', helped: true });
    await sleep(300);
    expect(watcher.box.has('storm.reward')).toBe(false);
  });

  it('drifts away once Post Island has stood empty for emptySeconds', async () => {
    const away = await server.player('Test Away', { map: VETRNICA, ...(mapOf(VETRNICA).spawns['player'] ?? { x: 0, y: 0 }) }, flagged('vetrnica-open'));
    await askGreat(away);
    server.clock.offset += (server.world.greatStorm.emptySeconds - 1) * 1_000;
    await sleep(300);
    expect(storm(away).phase).toBe('active');
    server.clock.offset += 2_000;
    await until(() => storm(away).phase === 'drifted', 'the drift');
    expect(logged('great storm ended')).toEqual([expect.objectContaining({ end: 'drifted', helpers: 0 })]);
    expect(await away.box.take<StormEndedMessage>('storm.ended')).toMatchObject({ kind: 'great', end: 'drifted', helped: false });
  });

  it('gives a courier in a talk their owed rewards, great first, and the step, once the talk ends', async () => {
    const talker = await server.player('Test Talker', besideVetrinka(), flagged());
    atBellStep(talker);
    const { conversation } = await talkTo(talker, 'vetrinka');
    owedRewards(talker).owe(talker.id, { kind: 'great', island: POST, at: now() });
    for (let storms = 0; storms < MAX_OWED_REWARDS; storms += 1) owedRewards(talker).owe(talker.id, { kind: 'storm', island: POST, at: now() });
    await sleep(300);
    expect(talker.box.has('storm.reward')).toBe(false);

    await send(talker, 'talk.end', { conversation });
    expect(await rewardKinds(talker, MAX_OWED_REWARDS)).toEqual(['great', 'storm', 'storm', 'storm']);
    expect(seatOf(talker).progress.story.done).toContain(AT_BELL.quest);
  });

  it('makes every fifth scheduled storm a great one, only with a friend on Post Island', async () => {
    const plain = await server.player('Test Plain', spawn(), flagged(HINT));
    // The schedule starts counting play at the room's first tick with a courier.
    await sleep(200);
    /** Brings each storm of `kinds` in turn by the schedule, and lets it drift away. */
    const scheduled = async ([kind, ...rest]: readonly string[]): Promise<void> => {
      if (kind === undefined) return;
      server.clock.offset += 61_000;
      await until(() => storm(plain).phase === 'active', 'the scheduled storm');
      expect(storm(plain).kind).toBe(kind);
      server.clock.offset += Math.max(server.world.storms.lastsSeconds, server.world.greatStorm.lastsSeconds) * 1_000;
      await until(() => storm(plain).phase === 'drifted', 'the drift');
      server.clock.offset += Math.max(STORM_AFTER_MS, GREAT_AFTER_MS);
      await until(() => storm(plain).phase === '', 'a clear sky');
      return scheduled(rest);
    };
    // The fifth storm, with no friend on Post Island, stays ordinary.
    await scheduled(['storm', 'storm', 'storm', 'storm', 'storm']);

    const friend = await server.player('Test Friend', spawn(), flagged(HINT, FRIEND));
    await scheduled(['storm', 'storm', 'storm', 'storm', 'great']);
    expect(logged('great storm started')).toEqual([expect.objectContaining({ how: 'scheduled' })]);
    await friend.room.leave();
  });
});

const progress = (story: Partial<Progress['story']>): Progress => ({ ...emptyProgress(), story: { ...emptyProgress().story, ...story } });

describe('who may ring a bell', () => {
  it('lets only a courier at a helpStorm step of that character, or past the chapter, ring it', () => {
    const content = testStory(server.world.battle);
    const greatStorm = server.world.greatStorm;
    expect(mayRingBell(progress({ active: [{ quest: AT_BELL.quest, step: 0, count: 0 }] }), 'vetrinka', greatStorm, content)).toBe(true);
    expect(mayRingBell(progress({ active: [{ quest: AT_BELL.quest, step: 0, count: 0 }] }), 'bavko', greatStorm, content)).toBe(false);
    expect(mayRingBell(progress({ flags: [FRIEND] }), 'vetrinka', greatStorm, content)).toBe(true);
    expect(mayRingBell(progress({}), 'vetrinka', greatStorm, content)).toBe(false);
  });
});

describe('owed storm rewards', () => {
  it('keeps at most four, dropping the oldest ordinary one first, so a great one is never lost', () => {
    const owed = createOwedRewards();
    owed.owe(1, { kind: 'great', island: POST, at: 1 });
    for (let ended = 2; ended <= 6; ended += 1) owed.owe(1, { kind: 'storm', island: POST, at: ended });
    expect(owed.all(1).map((reward) => [reward.kind, reward.at])).toEqual([
      ['great', 1],
      ['storm', 4],
      ['storm', 5],
      ['storm', 6],
    ]);
    expect(owed.all(1)).toHaveLength(MAX_OWED_REWARDS);
    expect(owed.shift(1)?.kind).toBe('great');
    expect(owed.peek(1)?.at).toBe(4);
    for (let left = 1; left < MAX_OWED_REWARDS; left += 1) owed.shift(1);
    expect(owed.size).toBe(0);
  });
});

