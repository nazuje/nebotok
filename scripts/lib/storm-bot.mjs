// The storm bots of the bot run (scripts/bot-run.mjs). On an in-process server, a courier who heard
// Bavko's storm hint stands alone on Ivje, asks for a storm there as `scripts/admin.sh storm` does,
// and walks onto the nearest plain wisp again and again until the clouds break. Gusts need two
// couriers, so it leaves them; one turns plain once it is alone again. It checks the rainbow,
// `storm.ended`, `storm.reward` and that its save holds the reward. Then a second courier rings a
// storm bell for the great storm and calms both its stages alone (`greatStormRun`).
import { Client } from '@colyseus/sdk';
import { DIRECTIONS, PROTOCOL_VERSION, createSave, defaultSettings, emptyProgress, encounterZoneAt, findPath, isWalkable, newCreature, stepFrom } from '../../packages/core/src/index.ts';
import { poll, sleep } from './in-turn.mjs';

export const STORM_BOT = { name: 'Bot Nevihta', avatar: 'blue' };
export const GREAT_BOT = { name: 'Bot Oblakec', avatar: 'purple' };
/** The island the storm bot stands on, which startSideServer clears of tall grass: Ivje, an island no great storm comes to. */
export const STORM_ISLAND = (world) => {
  const island = world.islands.find((each) => each.id === 'ivje');
  if (!island) throw new Error('world.json has no island ivje for the storm bot');
  return island;
};
/** Requests are limited to 5 a second (REQUESTS_PER_SECOND), so the great storm bot paces its own. */
const PACE_MS = 220;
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

/**
 * The great storm of the bot run, with small numbers so one courier calms it alone in seconds: four
 * wisps with no gust, the eye at 3 calm, and one lit spot that gives 1 calm every half second until 4
 * more. The same for any number of couriers, so a bot that happens to be on the island changes nothing.
 */
export const botGreatStorm = (great) => ({
  ...great,
  wisps: { count: 4, gustEvery: 0, driftMs: 2_500, reach: 7 },
  eye: { spots: 1, lookMs: 6_000, everyMs: 500 },
  calm: { ...great.calm, wispTargets: [3], eyeTargets: [4] },
});

/** The quest whose last step the great storm bot is at, and that step, as `bellStoryFiles` makes it. */
const BELL_QUEST = 'treats-from-scratch';
const BELL_STEP = 'one-job';
const BELL_CALLER = 'vetrinka';
const line = (en, sl) => ({ say: { en, sl }, mood: 'calm' });

/**
 * The story files with a storm bell, until content has one: the last step of BELL_QUEST becomes a
 * `helpStorm` step whose caller is Vetrinka, and her dialogue opens at a bell for a courier at it.
 * The step keeps the last one's place and id, so the load repair keeps a save at it and the
 * dialogue that names it still finds it.
 */
export function bellStoryFiles(files) {
  const quests = structuredClone(files.quests);
  const quest = quests.quests.find((each) => each.id === BELL_QUEST);
  if (!quest) throw new Error(`no quest ${BELL_QUEST} for the storm bell`);
  if (quest.steps.at(-1).id !== BELL_STEP) throw new Error(`${BELL_QUEST} no longer ends with ${BELL_STEP}`);
  quest.steps[quest.steps.length - 1] = { id: BELL_STEP, kind: 'helpStorm', storm: 'great', caller: BELL_CALLER, count: 1, hint: { en: 'Ring the bell and calm the great storm.', sl: 'Pozvoni in pomiri veliko nevihto.' } };
  const caller = structuredClone(files.dialogue[BELL_CALLER]);
  const atBell = { quest: BELL_QUEST, at: BELL_STEP };
  caller.entries.unshift({ if: [atBell], node: 'bot-bell-ask', reminder: true });
  caller.nodes['bot-bell-ask'] = { ...line('Shall we call it?', 'Jo pokličeva?'), choices: [{ say: { en: 'Ring the bell!', sl: 'Pozvoni!' }, if: [atBell], picture: 'storm-cloud', next: 'bot-bell' }] };
  caller.nodes['bot-bell'] = { ...line('Ding!', 'Cing!'), callStorm: { started: 'bot-bell-started', busy: 'bot-bell-busy', resting: 'bot-bell-resting' } };
  caller.nodes['bot-bell-started'] = line('Here it comes.', 'Že prihaja.');
  caller.nodes['bot-bell-busy'] = line('The sky is busy.', 'Nebo je zasedeno.');
  caller.nodes['bot-bell-resting'] = line('It is resting.', 'Počiva.');
  return { ...files, quests, dialogue: { ...files.dialogue, [BELL_CALLER]: caller } };
}

/** The tiles of a walk from `from` to `to` that step into tall grass, where a wild creature could stop the bot. */
const grassOnWay = (map, from, to) => (findPath(map, from, to) ?? [to]).filter((tile) => encounterZoneAt(map, tile) !== null).length;

/** The talk node `type` message heard since `from`. */
const nodeAfter = (heard, from) => poll(() => heard.slice(from).find((entry) => entry.type === 'talk.node')?.message, { deadline: Date.now() + 5_000 });

/** Opens a talk with the bell's caller and rings it; resolves with the node the bell answered. */
async function ringBell(room, heard) {
  let from = heard.length;
  room.send('talk.start', { npc: BELL_CALLER });
  const ask = await nodeAfter(heard, from);
  if (ask?.node !== 'bot-bell-ask') throw new Error(`${GREAT_BOT.name} found no bell, but ${ask?.node}`);
  from = heard.length;
  await sleep(PACE_MS);
  room.send('talk.next', { conversation: ask.conversation, choice: ask.choices[0] });
  const bell = await nodeAfter(heard, from);
  from = heard.length;
  await sleep(PACE_MS);
  room.send('talk.next', { conversation: bell.conversation, choice: null });
  const answer = await nodeAfter(heard, from);
  await sleep(PACE_MS);
  room.send('talk.end', { conversation: answer.conversation });
  return answer?.node;
}

/** Walks onto the wisps (stage 1), then the lit spot (the eye), whichever has a way there out of the grass, until the storm is over or the deadline passes. */
async function calmGreat(bot, moves = 0) {
  const { room, me, storm, map, deadline } = bot;
  if (storm().phase !== 'active' || Date.now() > deadline) return moves;
  const here = me();
  const targets = storm().stage === 'eye' ? [...(storm().spots?.values() ?? [])].filter((spot) => !spot.held) : [...(storm().wisps?.values() ?? [])];
  const target = targets.filter((each) => grassOnWay(map, here, each) === 0).toSorted((a, b) => steps(here, a) - steps(here, b) || a.id - b.id)[0];
  if (!target) {
    await sleep(PACE_MS);
    return calmGreat(bot, moves);
  }
  room.send('walk.to', { x: target.x, y: target.y });
  await poll(() => {
    const now = me();
    return storm().phase !== 'active' || (now.x === target.x && now.y === target.y && !now.moving) || (storm().stage === 'wisps' && storm().wisps?.has(String(target.id)) === false);
  }, { deadline: Date.now() + WISP_MS });
  if (storm().stage === 'eye') await poll(() => storm().phase !== 'active' || ![...(storm().spots?.values() ?? [])].some((spot) => spot.x === me().x && spot.y === me().y), { deadline: Date.now() + WISP_MS });
  await sleep(PACE_MS);
  return calmGreat(bot, moves + 1);
}

/**
 * On the same server after the other side bots have left, a courier at the bell step stands beside
 * Vetrinka on the great storm's island, rings her bell in a talk and calms the great storm alone:
 * wisps, then the lit spot. It checks the rainbow, `storm.ended`, `storm.reward`, its save and that
 * the step was done.
 */
export async function greatStormRun(server, { starter, expect }) {
  const { services } = server;
  const world = server.world;
  const island = world.islands.find((each) => each.id === world.greatStorm.island);
  const map = world.maps.get(island.map);
  const quest = world.story.quests.get(BELL_QUEST);
  const step = quest.steps.findIndex((each) => each.id === BELL_STEP);
  const made = await services.profiles.create(GREAT_BOT);
  if (!made.ok) throw new Error(made.error);
  const playerId = made.value.id;
  const progress = { ...emptyProgress(), team: [newCreature(starter, 5, world.battle)], story: { ...emptyProgress().story, active: [{ quest: BELL_QUEST, step, count: 0 }] } };
  const caller = map.npcs[BELL_CALLER];
  const stand = DIRECTIONS.map((direction) => stepFrom(caller, direction)).find((tile) => isWalkable(map, tile) && encounterZoneAt(map, tile) === null);
  services.progress.save(playerId, createSave({ settings: defaultSettings(), name: GREAT_BOT.name, language: 'sl', createdAt: new Date().toISOString(), position: { map: map.id, ...stand, facing: 'down' }, ...progress }));
  const session = await services.profiles.login({ profileId: playerId });
  if (!session.ok) throw new Error(session.error);
  const client = new Client(server.base);
  client.auth.token = session.value.token;
  const room = await client.joinOrCreate('world', { protocol: PROTOCOL_VERSION });
  const heard = [];
  room.onMessage('*', (type, message) => heard.push({ type, message }));
  const me = () => room.state.players?.get(room.sessionId);
  const storm = () => room.state.storm;
  if (!(await poll(() => me()?.map === map.id && storm() !== undefined, { deadline: Date.now() + 5_000 }))) throw new Error(`${GREAT_BOT.name} did not join on ${map.id}`);

  // The storm bot's storm may still show its rainbow, and the bell answers busy until the sky clears.
  if (!(await poll(() => storm().phase === '', { deadline: Date.now() + 20_000 }))) throw new Error(`the sky over ${storm().island} never cleared for ${GREAT_BOT.name}`);
  const answer = await ringBell(room, heard);
  expect(answer === 'bot-bell-started', `${GREAT_BOT.name}'s bell answered ${answer}`);
  if (!(await poll(() => storm().phase === 'active' && storm().kind === 'great', { deadline: Date.now() + 5_000 }))) throw new Error(`no great storm came to ${island.id}`);
  const started = Date.now();
  const mark = storm().mark;
  const moves = await calmGreat({ room, me, storm, map, deadline: started + STORM_DEADLINE_MS });
  const seconds = Math.round((Date.now() - started) / 1_000);
  if (storm().phase !== 'calmed') throw new Error(`${GREAT_BOT.name}'s great storm ended ${storm().phase || 'nowhere'} at stage ${storm().stage} after ${seconds} s`);
  const target = storm().target;
  const ended = await poll(() => heard.find((entry) => entry.type === 'storm.ended'), { deadline: Date.now() + 2_000 });
  expect(ended?.message.kind === 'great' && ended.message.end === 'calmed' && ended.message.helped === true, `${GREAT_BOT.name} heard storm.ended ${JSON.stringify(ended?.message)}`);
  const reward = await poll(() => heard.find((entry) => entry.type === 'storm.reward'), { deadline: Date.now() + 2_000 });
  expect(reward?.message.kind === 'great', `${GREAT_BOT.name} got no great storm.reward: ${JSON.stringify(reward?.message)}`);
  const items = reward?.message.items ?? [];
  const saved = await poll(() => {
    const data = services.progress.load(playerId)?.data;
    return data && data.story.done.includes(BELL_QUEST) && items.every(({ item, count }) => (data.inventory.find((entry) => entry.item === item)?.count ?? 0) >= count);
  }, { deadline: Date.now() + 2_000 });
  expect(saved && items.length > 0, `${GREAT_BOT.name}'s save holds no great storm reward or no finished ${BELL_QUEST}`);
  expect(heard.some((entry) => entry.type === 'quest.changed' && entry.message.quest === BELL_QUEST), `${GREAT_BOT.name} heard no quest.changed for ${BELL_QUEST}`);
  expect(!heard.some((entry) => entry.type === 'refused'), `${GREAT_BOT.name} was refused: ${JSON.stringify(heard.filter((entry) => entry.type === 'refused'))}`);
  await room.leave();
  return { bot: GREAT_BOT.name, island: island.id, moves, mark, target, seconds, reward: items.map(({ item, count }) => `${count} ${item}`).join(', '), step: `${BELL_QUEST}/${BELL_STEP}` };
}
