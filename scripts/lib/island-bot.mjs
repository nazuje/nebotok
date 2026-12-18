// The islander of the bot run (scripts/bot-run.mjs). On an in-process server, a courier whose save
// has the story flag of every island starts beside a glide spot of the start map and glides to
// every other island in turn, as world.json lists them, then home. Each glide leaves from a glide
// spot of the island it stands on that reaches the next one, walking beside it first; where none
// does, it glides home first. After each
// landing it checks that the room state puts it on that island, at the landing of the glide spot
// it left from, and that its save says the same.
import { Client } from '@colyseus/sdk';
import { DIRECTIONS, GLIDE_MS, PROTOCOL_VERSION, createSave, defaultSettings, emptyProgress, encounterZoneAt, glidesTo, isWalkable, landingPoint, newCreature, stepFrom } from '../../packages/core/src/index.ts';
import { inTurn, poll } from './in-turn.mjs';

export const ISLAND_BOT = { name: 'Bot Otočanka', avatar: 'purple' };
const WALK_MS = 15_000;
/** The landing comes GLIDE_MS after take-off; this is how much later it may be seen. */
const LANDING_SLACK_MS = 5_000;

/** A walkable tile beside `point` on `map`, out of the tall grass. */
function besideOutOfGrass(map, point) {
  const tile = DIRECTIONS.map((direction) => stepFrom(point, direction)).find((each) => isWalkable(map, each) && encounterZoneAt(map, each) === null);
  if (!tile) throw new Error(`${ISLAND_BOT.name}: nowhere to stand beside ${point.x},${point.y} on ${map.id}`);
  return tile;
}

/**
 * The world's islands from the start map's round every other one and home again, each with the glide
 * spot that flies there from the one before, stopping at home between two islands no glide joins.
 */
function route(world) {
  const home = world.islands.find((island) => island.map === world.map.id);
  const joined = (from, to) => glidesTo(world.maps.get(from.map), to.id).length > 0;
  const stops = [];
  for (const island of [...world.islands.filter((each) => each !== home), home]) {
    const last = stops.at(-1) ?? home;
    if (last !== home && island !== home && !joined(last, island)) stops.push(home);
    stops.push(island);
  }
  return stops.map((island, index) => {
    const from = world.maps.get((stops[index - 1] ?? home).map);
    const [glide] = glidesTo(from, island.id);
    if (!glide) throw new Error(`${ISLAND_BOT.name}: no glide spot on ${from.id} reaches ${island.id}`);
    return { island, from, glide };
  });
}

/** Walks beside the leg's glide spot, glides and checks the landing; resolves with the island landed on. */
async function glideLeg({ room, me, world, services, playerId, refused, expect }, { island, from, glide }) {
  const beside = besideOutOfGrass(from, from.glides[glide]);
  room.send('walk.to', beside);
  const there = await poll(() => me()?.x === beside.x && me()?.y === beside.y && me()?.moving === false, { deadline: Date.now() + WALK_MS });
  if (!there) throw new Error(`${ISLAND_BOT.name} could not walk beside ${glide} on ${from.id}`);
  room.send('glide.start', { to: island.id });
  if (!(await poll(() => me()?.gliding === true, { deadline: Date.now() + 2_000 }))) throw new Error(`${ISLAND_BOT.name}'s glide to ${island.id} did not start: ${JSON.stringify(refused)}`);
  if (!(await poll(() => me()?.gliding === false && me()?.map === island.map, { deadline: Date.now() + GLIDE_MS + LANDING_SLACK_MS }))) throw new Error(`${ISLAND_BOT.name} did not land on ${island.id}`);
  const landing = landingPoint(world.maps.get(island.map), glide);
  expect(me()?.x === landing.x && me()?.y === landing.y, `${ISLAND_BOT.name} landed on ${island.id} at ${me()?.x},${me()?.y}, not ${landing.x},${landing.y}`);
  const saved = await poll(() => services.progress.load(playerId)?.data.position?.map === island.map, { deadline: Date.now() + 2_000 });
  expect(saved, `${ISLAND_BOT.name}'s landing on ${island.id} was not saved`);
  return island.id;
}

/**
 * Glides round every island on `server` (startSideServer's) and checks each landing with `expect`.
 * Returns the islands landed on in turn.
 */
export async function islandRun(server, { starter, expect }) {
  const { services } = server;
  const world = services.world;
  const legs = route(world);
  const made = await services.profiles.create(ISLAND_BOT);
  if (!made.ok) throw new Error(made.error);
  const playerId = made.value.id;
  const flags = world.islands.flatMap((island) => (island.unlockFlag === null ? [] : [island.unlockFlag]));
  const start = besideOutOfGrass(world.map, world.map.glides[legs[0].glide]);
  const progress = { ...emptyProgress(), team: [newCreature(starter, 5, world.battle)], story: { ...emptyProgress().story, flags } };
  services.progress.save(playerId, createSave({ settings: defaultSettings(), name: ISLAND_BOT.name, language: 'sl', createdAt: new Date().toISOString(), position: { map: world.map.id, ...start, facing: 'down' }, ...progress }));
  const session = await services.profiles.login({ profileId: playerId });
  if (!session.ok) throw new Error(session.error);
  const client = new Client(server.base);
  client.auth.token = session.value.token;
  const room = await client.joinOrCreate('world', { protocol: PROTOCOL_VERSION });
  const refused = [];
  room.onMessage('*', (type, message) => {
    if (type === 'refused') refused.push(message);
  });
  const me = () => room.state.players?.get(room.sessionId);
  if (!(await poll(() => me()?.map === world.map.id, { deadline: Date.now() + 5_000 }))) throw new Error(`${ISLAND_BOT.name} did not join on ${world.map.id}`);

  const landed = await inTurn(legs, (leg) => glideLeg({ room, me, world, services, playerId, refused, expect }, leg));
  expect(refused.length === 0, `${ISLAND_BOT.name} was refused: ${JSON.stringify(refused)}`);
  await room.leave();
  return { bot: ISLAND_BOT.name, landed };
}
