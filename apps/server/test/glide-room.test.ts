import { GLIDE_MS, emptyProgress, encounterZoneAt, isWalkable, newCreature, shrineAt, type CreatureInstance, type Point, type Progress, type Refused, type WorldMap } from '@nebotok/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WorldState } from '../src/world-state.ts';
import { until } from './helpers.ts';
import { beside, send, sleep, storyServer, type Player } from './story-server.ts';

/** The island these tests glide to, and the story flag that opens it. */
const VETRNICA = 'vetrnica';
const OPENED = 'vetrnica-open';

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

function mapOf(id: string): WorldMap {
  const found = server.world.maps.get(id);
  if (!found) throw new Error(`no map ${id}`);
  return found;
}
const post = () => server.world.map;
const vetrnica = () => mapOf(VETRNICA);
function glideOn(map: WorldMap, id: string): Point {
  const glide = map.glides[id];
  if (!glide) throw new Error(`no glide spot ${id} on ${map.id}`);
  return glide;
}
function landingOn(map: WorldMap, id: string): Point {
  const landing = map.landings[id];
  if (!landing) throw new Error(`no landing ${id} on ${map.id}`);
  return landing;
}
/** The tile beside the post island's glide spot. */
const byPostGlide = () => beside(post(), glideOn(post(), 'post-glide'));
const team = (): CreatureInstance[] => [newCreature('glowbun', 6, server.world.battle), newCreature('puddlepip', 6, server.world.battle), newCreature('pinwhirl', 6, server.world.battle)];
const opened = (): Partial<Progress> => ({ team: team(), story: { ...emptyProgress().story, flags: [OPENED] } });

const keyOf = (who: Player) => who.room.sessionId;
const shown = (who: Player, of: Player = who) => who.room.state.players.get(keyOf(of));
const refusal = async (who: Player, request: string) => {
  const refused = await who.box.take<Refused>('refused');
  expect(refused.request).toBe(request);
  return refused.reason;
};
const storedAt = (who: Player) => server.temp.services.progress.load(who.id)?.data.position;

/** A tile walkable on both the post island (out of the grass and off shrines) and Vetrnica. */
function onBoth(): Point {
  for (let y = 0; y < vetrnica().height; y += 1) {
    for (let x = 0; x < vetrnica().width; x += 1) {
      const tile = { x, y };
      if (isWalkable(vetrnica(), tile) && isWalkable(post(), tile) && encounterZoneAt(post(), tile) === null && shrineAt(post(), tile) === null) return tile;
    }
  }
  throw new Error('no tile walkable on both islands');
}

/** Glides `who` to `to` and waits for the landing, moving the room's clock on past GLIDE_MS. */
async function glideAndLand(who: Player, to: string, map: string) {
  await send(who, 'glide.start', { to });
  await until(() => shown(who)?.gliding === true, 'the glide to start');
  server.clock.offset += GLIDE_MS;
  await until(() => shown(who)?.gliding === false && shown(who)?.map === map, `the landing on ${map}`);
}

describe('gliding', () => {
  it('glides to the island a glide spot reaches, hidden and busy meanwhile, lands on its landing saved there, and glides back', async () => {
    const flyer = await server.player('Test Flyer', byPostGlide(), opened());
    const other = await server.player('Test Stayer', post().spawns['player'] ?? byPostGlide(), opened());
    expect([shown(flyer)?.map, shown(other, flyer)?.map]).toEqual([post().id, post().id]);

    await send(flyer, 'glide.start', { to: VETRNICA });
    await until(() => shown(flyer)?.gliding === true && shown(other, flyer)?.gliding === true, 'both to see the glide');
    // Busy until it lands: no second glide, and walking does nothing.
    await send(flyer, 'glide.start', { to: VETRNICA });
    expect(await refusal(flyer, 'glide.start')).toBe('notNow');
    const before = { x: shown(flyer)?.x, y: shown(flyer)?.y };
    await send(flyer, 'walk.to', { x: before.x === undefined ? 0 : before.x + 1, y: before.y });
    await sleep(300);
    expect({ x: shown(flyer)?.x, y: shown(flyer)?.y, map: shown(flyer)?.map }).toEqual({ ...before, map: post().id });

    server.clock.offset = GLIDE_MS;
    const landing = landingOn(vetrnica(), 'post-glide');
    // Landed on another island, the flyer is no longer sent to the courier left behind.
    await until(() => shown(flyer)?.map === VETRNICA && shown(flyer)?.gliding === false && shown(other, flyer) === undefined, 'the landing, out of the stayer\'s view');
    expect({ x: shown(flyer)?.x, y: shown(flyer)?.y }).toEqual(landing);
    await until(() => storedAt(flyer)?.map === VETRNICA, 'the landing to be saved');
    expect(storedAt(flyer)).toMatchObject({ map: VETRNICA, ...landing });
    const logged = server.logged.lines.filter((line) => line['msg'] === 'glide started' || line['msg'] === 'glide landed');
    expect(logged.map((line) => line['msg'])).toEqual(['glide started', 'glide landed']);
    expect(JSON.stringify(logged)).not.toContain('Test Flyer');

    await glideAndLand(flyer, post().id, post().id);
    expect({ x: shown(flyer)?.x, y: shown(flyer)?.y }).toEqual(landingOn(post(), 'vetrnica-glide'));
  });

  it('refuses a glide out of reach, to a locked island, to nowhere or its own island, and while busy in a trade', async () => {
    const far = await server.player('Test Far', post().spawns['player'] ?? onBoth(), opened());
    await send(far, 'glide.start', { to: VETRNICA });
    expect(await refusal(far, 'glide.start')).toBe('tooFar');

    const locked = await server.player('Test Locked', byPostGlide(), { team: team() });
    await send(locked, 'glide.start', { to: VETRNICA });
    expect(await refusal(locked, 'glide.start')).toBe('locked');
    await send(locked, 'glide.start', { to: post().id });
    expect(await refusal(locked, 'glide.start')).toBe('invalid');
    await send(locked, 'glide.start', { to: 'nowhere' });
    expect(await refusal(locked, 'glide.start')).toBe('invalid');

    const trader = await server.player('Test Trader', byPostGlide(), opened());
    await send(trader, 'trade.ask', { to: keyOf(locked) });
    await locked.box.take('trade.asked');
    await send(locked, 'trade.answer', { yes: true });
    await trader.box.take('trade.answered');
    await until(() => shown(trader)?.trading === true, 'the trade to open');
    await send(trader, 'glide.start', { to: VETRNICA });
    expect(await refusal(trader, 'glide.start')).toBe('notNow');
    expect([shown(far)?.gliding, shown(locked)?.gliding, shown(trader)?.gliding]).toEqual([false, false, false]);
  });

  it('lands a player who drops mid-glide, who comes back on the other island', async () => {
    const flyer = await server.player('Test Dropper', byPostGlide(), opened());
    await send(flyer, 'glide.start', { to: VETRNICA });
    await until(() => shown(flyer)?.gliding === true, 'the glide to start');
    const { reconnectionToken } = flyer.room;
    await flyer.room.leave(false);
    server.clock.offset = GLIDE_MS;
    await until(() => storedAt(flyer)?.map === VETRNICA, 'the landing to be saved while away');
    const back = await server.colyseus.sdk.reconnect<WorldState>(reconnectionToken);
    back.reconnection.enabled = false;
    await until(() => back.state.players?.get(back.sessionId)?.map === VETRNICA, 'the courier back on Vetrnica');
    expect(back.state.players.get(back.sessionId)).toMatchObject({ gliding: false, ...landingOn(vetrnica(), 'post-glide') });
  });

  it('lands a player who leaves mid-glide, saved on the other island', async () => {
    const flyer = await server.player('Test Leaver', byPostGlide(), opened());
    await send(flyer, 'glide.start', { to: VETRNICA });
    await until(() => shown(flyer)?.gliding === true, 'the glide to start');
    await flyer.room.leave(true);
    await until(() => storedAt(flyer)?.map === VETRNICA, 'the landing to be saved on leaving');
    expect(storedAt(flyer)).toMatchObject(landingOn(vetrnica(), 'post-glide'));
  });
});

describe('saves on an island', () => {
  it('loads a player saved on Vetrnica there, and one whose Vetrnica is locked or whose island is gone at the start map', async () => {
    const at = onBoth();
    const there = await server.player('Test Islander', { map: VETRNICA, ...at }, opened());
    expect(shown(there)).toMatchObject({ map: VETRNICA, ...at });
    const locked = await server.player('Test Shut Out', { map: VETRNICA, ...at }, { team: team() });
    expect(shown(locked)?.map).toBe(post().id);
    const gone = await server.player('Test Lost', { map: 'gone-island', ...at }, opened());
    expect(shown(gone)?.map).toBe(post().id);
    const spawn = post().spawns['player'];
    for (const who of [locked, gone]) expect(Math.abs((shown(who)?.x ?? 0) - (spawn?.x ?? 0)) + Math.abs((shown(who)?.y ?? 0) - (spawn?.y ?? 0))).toBeLessThanOrEqual(4);
  });
});

describe('across islands', () => {
  it('refuses trades, duels and watching a duel between couriers on different islands, however close their tiles', async () => {
    const at = onBoth();
    const here = await server.player('Test Here', at, opened());
    const there = await server.player('Test There', { map: VETRNICA, ...at }, opened());
    expect([shown(here)?.map, shown(there)?.map]).toEqual([post().id, VETRNICA]);
    await send(here, 'trade.ask', { to: keyOf(there) });
    expect(await refusal(here, 'trade.ask')).toBe('tooFar');
    await send(there, 'duel.ask', { to: keyOf(here), even: true });
    expect(await refusal(there, 'duel.ask')).toBe('tooFar');
    expect(here.box.has('trade.asked') || here.box.has('duel.asked') || there.box.has('trade.asked')).toBe(false);

    // A duel on the post island, which the courier on Vetrnica cannot watch.
    const partner = await server.player('Test Partner', beside(post(), at), opened());
    await send(here, 'duel.ask', { to: keyOf(partner), even: true });
    await partner.box.take('duel.asked');
    await send(partner, 'duel.answer', { yes: true });
    await here.box.take('duel.answered');
    await until(() => shown(here)?.duelling === true, 'the duel to start');
    await send(there, 'duel.watch', { who: keyOf(here) });
    expect(await refusal(there, 'duel.watch')).toBe('tooFar');
  });
});
