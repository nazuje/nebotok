import { GLIDE_MS, PROTOCOL_VERSION, emptyProgress, newCreature, type CreatureInstance, type Point, type Progress, type Refused, type WorldMap } from '@nebotok/core';
import type { Room } from '@colyseus/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WorldState } from '../src/world-state.ts';
import { until } from './helpers.ts';
import { beside, send, sleep, storyServer, type Player } from './story-server.ts';

const POST = 'post-island';
const VETRNICA = 'vetrnica';
const OPENED = 'vetrnica-open';
const HINT = 'storm-hint-heard';

let server: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  server = await storyServer({
    change: (world) => {
      // No tall grass, so no walk meets a wild creature, and no storm comes unless a test asks for one.
      const maps = new Map([...world.maps].map(([id, map]) => [id, { ...map, encounterAreas: [] }]));
      const post = maps.get(world.map.id);
      if (!post) throw new Error('no start map');
      return { ...world, maps, map: post, storms: { ...world.storms, everyMinutes: { min: 240, max: 240 }, wisps: { count: 4, gustEvery: 3, driftMs: 600_000, reach: 6 } } };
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

function mapOf(id: string): WorldMap {
  const found = server.world.maps.get(id);
  if (!found) throw new Error(`no map ${id}`);
  return found;
}
const post = () => server.world.map;
const vetrnica = () => mapOf(VETRNICA);
const spawnOf = (map: WorldMap): Point => map.spawns['player'] ?? { x: 1, y: 1 };
const glideOn = (map: WorldMap, id: string): Point => {
  const glide = map.glides[id];
  if (!glide) throw new Error(`no glide spot ${id} on ${map.id}`);
  return glide;
};
const landingOn = (map: WorldMap, id: string): Point => {
  const landing = map.landings[id];
  if (!landing) throw new Error(`no landing ${id} on ${map.id}`);
  return landing;
};
const team = (): CreatureInstance[] => [newCreature('glowbun', 6, server.world.battle)];
const flagged = (...flags: string[]): Partial<Progress> => ({ team: team(), story: { ...emptyProgress().story, flags } });

type Seat = { readonly room: Room<unknown, WorldState> };
const keyOf = (who: Seat) => who.room.sessionId;
const shown = (who: Seat, of: Seat = who) => who.room.state.players?.get(keyOf(of));
/** Every courier `who`'s room state holds, by name, with the island and tile it says. */
const readable = (who: Seat) => [...(who.room.state.players?.values() ?? [])].map(({ name, map, x, y }) => ({ name, map, x, y })).toSorted((a, b) => a.name.localeCompare(b.name));
const names = (who: Seat) => readable(who).map(({ name }) => name);
const wispCount = (who: Seat) => who.room.state.storm?.wisps?.size ?? 0;

/** Glides `who` to `to` and waits for the landing, moving the room's clock on past GLIDE_MS. */
async function glideAndLand(who: Player, to: string, map: string) {
  await send(who, 'glide.start', { to });
  await until(() => shown(who)?.gliding === true, 'the glide to start');
  server.clock.offset += GLIDE_MS;
  await until(() => shown(who)?.gliding === false && shown(who)?.map === map, `the landing on ${map}`);
}

describe('each courier reads only the couriers on its own island', () => {
  it('keeps a post island courier out of the room state of a courier on Vetrnica, and the other way round', async () => {
    const here = await server.player('Test Here', spawnOf(post()), flagged());
    const near = await server.player('Test Near', beside(post(), spawnOf(post())), flagged());
    const there = await server.player('Test There', { map: VETRNICA, ...spawnOf(vetrnica()) }, flagged(OPENED));
    await until(() => names(here).length === 2 && names(near).length === 2 && names(there).length === 1, 'every view to settle');
    await sleep(300);

    // Nothing of the post island's couriers reaches Vetrnica: not their names, not their tiles.
    expect(readable(there)).toEqual([{ name: 'Test There', map: VETRNICA, ...spawnOf(vetrnica()) }]);
    expect(shown(there, here)).toBeUndefined();
    expect(JSON.stringify(there.room.state.toJSON())).not.toContain('Test Here');
    expect(names(here)).toEqual(['Test Here', 'Test Near']);
    expect(shown(here, there)).toBeUndefined();
    // Couriers on the same island see each other's name and tile; everyone still sees how many play.
    expect(shown(near, here)).toMatchObject({ name: 'Test Here', map: POST, ...spawnOf(post()) });
    expect([here, near, there].map((who) => who.room.state.playerCount)).toEqual([3, 3, 3]);
  });

  it('answers an ask or watch across islands with tooFar, whatever the courier there is doing', async () => {
    const here = await server.player('Test Here', spawnOf(post()), flagged());
    const there = await server.player('Test There', { map: VETRNICA, ...spawnOf(vetrnica()) }, flagged(OPENED));
    const friend = await server.player('Test Friend', { map: VETRNICA, ...beside(vetrnica(), spawnOf(vetrnica())) }, flagged(OPENED));
    await until(() => names(there).length === 2 && names(here).length === 1, 'every view to settle');
    // Busy with an ask of its own, which a courier on the same island would hear as notNow.
    await send(there, 'trade.ask', { to: keyOf(friend) });
    await friend.box.take('trade.asked');

    const refusal = async (type: string, body: object) => {
      await send(here, type, body);
      return (await here.box.take<Refused>('refused')).reason;
    };
    expect(await refusal('trade.ask', { to: keyOf(there) })).toBe('tooFar');
    expect(await refusal('duel.ask', { to: keyOf(there), even: false })).toBe('tooFar');
    expect(await refusal('duel.watch', { who: keyOf(there) })).toBe('tooFar');
  });

  it('moves a gliding courier out of the view of the island it left and into the one it lands on', async () => {
    const flyer = await server.player('Test Flyer', beside(post(), glideOn(post(), 'post-glide')), flagged(OPENED));
    const stayer = await server.player('Test Stayer', spawnOf(post()), flagged());
    const islander = await server.player('Test Islander', { map: VETRNICA, ...beside(vetrnica(), landingOn(vetrnica(), 'post-glide')) }, flagged(OPENED));
    await until(() => names(stayer).length === 2 && names(islander).length === 1, 'every view to settle');

    await send(flyer, 'glide.start', { to: VETRNICA });
    // In the air it stays where it took off, shown gliding there, which hides it; Vetrnica knows nothing yet.
    await until(() => shown(stayer, flyer)?.gliding === true, 'the post island to see the glide');
    expect(shown(islander, flyer)).toBeUndefined();
    expect(names(flyer)).toEqual(['Test Flyer', 'Test Stayer']);

    server.clock.offset += GLIDE_MS;
    await until(() => shown(flyer)?.map === VETRNICA && shown(islander, flyer) !== undefined && shown(stayer, flyer) === undefined, 'the views to follow the landing');
    expect(shown(islander, flyer)).toMatchObject({ name: 'Test Flyer', map: VETRNICA, gliding: false, ...landingOn(vetrnica(), 'post-glide') });
    expect(names(flyer)).toEqual(['Test Flyer', 'Test Islander']);
    expect(names(stayer)).toEqual(['Test Stayer']);

    // A trade across the new island works: the asker is in the asked courier's state.
    await send(flyer, 'trade.ask', { to: keyOf(islander) });
    const asked = await islander.box.take<{ from: string }>('trade.asked');
    expect(islander.room.state.players.get(asked.from)?.name).toBe('Test Flyer');

    await send(flyer, 'trade.cancel', {});
    await glideAndLand(flyer, POST, POST);
    await until(() => shown(stayer, flyer) !== undefined && shown(islander, flyer) === undefined, 'the views to follow the glide back');
    expect(names(flyer)).toEqual(['Test Flyer', 'Test Stayer']);
  });

  it('sends the wisps only to the storm island, and the storm banner to every island', async () => {
    const here = await server.player('Test Here', spawnOf(post()), flagged(HINT));
    const there = await server.player('Test There', { map: VETRNICA, ...beside(vetrnica(), glideOn(vetrnica(), 'vetrnica-glide')) }, flagged(HINT, OPENED));
    server.temp.services.stormRequests.request(POST, Date.now() + server.clock.offset);
    await until(() => here.room.state.storm.phase === 'active' && wispCount(here) === 4, 'the storm over the post island', Date.now() + 5_000);
    await until(() => there.room.state.storm.phase === 'active', 'Vetrnica to hear of the storm');
    await sleep(300);
    expect({ island: there.room.state.storm.island, map: there.room.state.storm.map, wisps: wispCount(there) }).toEqual({ island: POST, map: POST, wisps: 0 });

    await glideAndLand(there, POST, POST);
    await until(() => wispCount(there) === wispCount(here) && wispCount(there) > 0, 'the wisps after landing under the storm');
  });

  it('gives a courier coming back after a drop the couriers on its island as they are now', async () => {
    const dropper = await server.player('Test Dropper', spawnOf(post()), flagged());
    const leaver = await server.player('Test Leaver', beside(post(), glideOn(post(), 'post-glide')), flagged(OPENED));
    await until(() => names(dropper).length === 2, 'the dropper to see the leaver');

    const { reconnectionToken } = dropper.room;
    await dropper.room.leave(false);
    await glideAndLand(leaver, VETRNICA, VETRNICA);
    const arriver = await server.player('Test Arriver', beside(post(), spawnOf(post())), flagged());
    const back: Seat = { room: await server.colyseus.sdk.reconnect<WorldState>(reconnectionToken) };
    back.room.reconnection.enabled = false;
    await until(() => names(back).includes('Test Arriver'), 'the courier who came meanwhile');
    await sleep(300);
    expect(names(back)).toEqual(['Test Arriver', 'Test Dropper']);
    expect(names(arriver)).toEqual(['Test Arriver', 'Test Dropper']);
    expect(names(leaver)).toEqual(['Test Leaver']);
  });

  it('gives a second device taking over the couriers on its island, and shows the others only the new seat', async () => {
    const first = await server.player('Test Mover', { map: VETRNICA, ...spawnOf(vetrnica()) }, flagged(OPENED));
    const islander = await server.player('Test Islander', { map: VETRNICA, ...beside(vetrnica(), spawnOf(vetrnica())) }, flagged(OPENED));
    const poster = await server.player('Test Poster', spawnOf(post()), flagged());
    await until(() => names(islander).length === 2, 'the islander to see the mover');

    const login = await server.temp.services.profiles.login({ profileId: first.id });
    if (!login.ok) throw new Error(login.error);
    server.colyseus.sdk.auth.token = login.value.token;
    const second: Seat = { room: await server.colyseus.sdk.joinOrCreate<WorldState>('world', { protocol: PROTOCOL_VERSION }) };
    second.room.reconnection.enabled = false;
    await until(() => shown(second) !== undefined && names(second).length === 2, 'the new device to see its island');
    await until(() => shown(islander, first) === undefined && shown(islander, second) !== undefined, 'the islander to see only the new seat');
    await sleep(300);
    expect(names(second)).toEqual(['Test Islander', 'Test Mover']);
    expect(names(islander)).toEqual(['Test Islander', 'Test Mover']);
    expect(names(poster)).toEqual(['Test Poster']);
    await second.room.leave(true);
  });
});
