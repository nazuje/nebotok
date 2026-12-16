// The storm bot of the bot run (scripts/bot-run.mjs). On an in-process server, a courier who heard
// Bavko's storm hint stands alone on the last island of world.json, asks for a storm there as
// `scripts/admin.sh storm` does, and walks onto the nearest plain wisp again and again until the
// clouds break. Gusts need two couriers, so it leaves them; one turns plain once it is alone again.
// It checks the rainbow, `storm.ended`, `storm.reward` and that its save holds the reward.
import { Client } from '@colyseus/sdk';
import { PROTOCOL_VERSION, createSave, defaultSettings, emptyProgress, newCreature } from '../../packages/core/src/index.ts';
import { poll } from './in-turn.mjs';

export const STORM_BOT = { name: 'Bot Nevihta', avatar: 'blue' };
/** The island the storm bot stands on: the last of world.json, which startSideServer clears of tall grass. */
export const STORM_ISLAND = (world) => world.islands.at(-1);
/** A storm lasts 3 minutes; the bot should be well inside it. */
const STORM_DEADLINE_MS = 150_000;
const WISP_MS = 5_000;

const steps = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** Walks onto the nearest plain wisp, one after another, until the storm is over or the deadline passes; resolves with how many popped. */
async function popUntilOver(bot, pops = 0) {
  const { room, me, storm, deadline } = bot;
  if (storm().phase !== 'active' || Date.now() > deadline) return pops;
  const here = me();
  // The server sends the wisps only to couriers on the storm's island, so the map may be missing.
  const wisps = () => [...(storm().wisps?.values() ?? [])];
  const wisp = wisps().filter((each) => !each.gust).toSorted((a, b) => steps(here, a) - steps(here, b) || a.id - b.id)[0];
  if (!wisp) {
    await poll(() => storm().phase !== 'active' || wisps().some((each) => !each.gust), { deadline: Date.now() + WISP_MS });
    return popUntilOver(bot, pops);
  }
  const key = String(wisp.id);
  room.send('walk.to', { x: wisp.x, y: wisp.y });
  const popped = await poll(() => storm().wisps?.has(key) === false || storm().phase !== 'active', { deadline: Date.now() + WISP_MS });
  return popUntilOver(bot, popped ? pops + 1 : pops);
}

/** Asks for a storm on the bot's island and pops plain wisps until it is calmed; returns what happened. */
export async function stormRun(server, { starter, expect }) {
  const { services } = server;
  const world = services.world;
  const island = STORM_ISLAND(world);
  const map = world.maps.get(island.map);
  const made = await services.profiles.create(STORM_BOT);
  if (!made.ok) throw new Error(made.error);
  const playerId = made.value.id;
  const flags = [world.storms.unlockFlag, ...(island.unlockFlag === null ? [] : [island.unlockFlag])];
  const progress = { ...emptyProgress(), team: [newCreature(starter, 5, world.battle)], story: { ...emptyProgress().story, flags } };
  const spawn = map.spawns.player;
  services.progress.save(playerId, createSave({ settings: defaultSettings(), name: STORM_BOT.name, language: 'en', createdAt: new Date().toISOString(), position: { map: map.id, ...spawn, facing: 'down' }, ...progress }));
  const session = await services.profiles.login({ profileId: playerId });
  if (!session.ok) throw new Error(session.error);
  const client = new Client(server.base);
  client.auth.token = session.value.token;
  const room = await client.joinOrCreate('world', { protocol: PROTOCOL_VERSION });
  const heard = [];
  room.onMessage('*', (type, message) => heard.push({ type, message }));
  const me = () => room.state.players?.get(room.sessionId);
  const storm = () => room.state.storm;
  if (!(await poll(() => me()?.map === map.id, { deadline: Date.now() + 5_000 }))) throw new Error(`${STORM_BOT.name} did not join on ${map.id}`);

  services.stormRequests.request(island.id, Date.now());
  if (!(await poll(() => storm()?.phase === 'active' && storm().island === island.id, { deadline: Date.now() + 10_000 }))) throw new Error(`no storm came to ${island.id}`);
  const started = Date.now();
  const pops = await popUntilOver({ room, me, storm, deadline: started + STORM_DEADLINE_MS });
  const seconds = Math.round((Date.now() - started) / 1_000);
  if (storm().phase !== 'calmed') throw new Error(`${STORM_BOT.name}'s storm on ${island.id} ended ${storm().phase || 'nowhere'} after ${seconds} s`);
  const target = storm().target;
  const ended = await poll(() => heard.find((entry) => entry.type === 'storm.ended'), { deadline: Date.now() + 2_000 });
  expect(ended?.message.end === 'calmed' && ended.message.helped === true, `${STORM_BOT.name} heard storm.ended ${JSON.stringify(ended?.message)}`);
  const reward = await poll(() => heard.find((entry) => entry.type === 'storm.reward'), { deadline: Date.now() + 2_000 });
  expect(reward !== undefined, `${STORM_BOT.name} got no storm.reward`);
  const items = reward?.message.items ?? [];
  const saved = await poll(() => items.every(({ item, count }) => (services.progress.load(playerId)?.data.inventory.find((entry) => entry.item === item)?.count ?? 0) >= count), { deadline: Date.now() + 2_000 });
  expect(saved && items.length > 0, `${STORM_BOT.name}'s storm reward is not in its save`);
  expect(!heard.some((entry) => entry.type === 'refused'), `${STORM_BOT.name} was refused: ${JSON.stringify(heard.filter((entry) => entry.type === 'refused'))}`);
  await room.leave();
  return { bot: STORM_BOT.name, island: island.id, pops, target, seconds, reward: items.map(({ item, count }) => `${count} ${item}`).join(', ') };
}
