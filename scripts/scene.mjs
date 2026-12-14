// npm run scene -- <scene file> [--url <base>]
// Plays a scene (scripts/scenes/README.md): several players at once, each in its own headless,
// muted browser page against a running game, doing what the scene's steps say the way a player
// would: taps, held keys, waits, reloads, a dropped connection, and meeting, fighting and running
// from a wild creature in the tall grass, and a tiny game at a spot or pot. After each step with a "shot"
// it saves every joined player's screenshot and test-hook state in .proof/scenes/<name>/. Fails on
// a console error, page error, failed or outside request, or a step that cannot be done. A new
// player walks up to the character who gives the starters, talks and takes the first; a wild battle met outside a "meet" step is run from and noted,
// so scenes that are not about battles are not stopped by the tall grass. Every test player is signed out at
// the end, pass or fail.
// Without --url it plays this worktree's `npm run dev`, found through .proof/dev.json.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadWorld } from '../apps/server/src/world.ts';
import { DUEL_GIVE_UP_MS, PROTOCOL_VERSION, emptyProgress, inBounds, isWalkable, maxHpOf, newCreature } from '../packages/core/src/index.ts';
import {
  BROWSERS,
  DEVICES,
  apiCall,
  battleIdle,
  enterWorld,
  inWorld,
  leaveBattle,
  makeThumb,
  meetWildCreature,
  nextFrames,
  openTalk,
  readState,
  reportCspViolations,
  screenshot,
  servedMap,
  settledOn,
  signOut,
  talkThrough,
  tappable,
  testBase,
  tilesToScreen,
  until,
  untilPastBattles,
  untilTappingThrough,
  walkByTaps,
  watch,
} from './lib/game-page.mjs';
import { inTurn, sleep } from './lib/in-turn.mjs';
import { prepareSave } from './lib/prepared-saves.mjs';
import { parseScene } from './lib/scene-file.mjs';
import { playGame } from './lib/skill-check.mjs';
import { ROOT } from './lib/server-process.mjs';
import { storySaveAt } from './lib/story-saves.mjs';

const KEYS = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
// The close code the Colyseus client answers by reconnecting (MAY_TRY_RECONNECT), as after a real
// network drop; the server's side sees "going away", which it holds the seat open for.
const PAGE_CLOSE = 4010;
const SERVER_CLOSE = 1001;
const DEV_FILE = join(ROOT, '.proof', 'dev.json');
const { startMap } = JSON.parse(readFileSync(join(ROOT, 'content/world.json'), 'utf8'));

const fail = (message) => {
  console.error(`scene: ${message}`);
  process.exit(2);
};

const { values, positionals } = parseArgs({ allowPositionals: true, options: { url: { type: 'string' } } });
if (positionals.length !== 1) fail('usage: npm run scene -- <scene file> [--url <base>]');
const sceneFile = resolve(positionals[0]);
if (!existsSync(sceneFile)) fail(`no scene file at ${sceneFile}`);
const read = parseScene(readFileSync(sceneFile, 'utf8'));
if (!read.ok) fail(`${relative(ROOT, sceneFile)} is not a scene:\n${read.problems}`);
const scene = read.scene;

if (!values.url && !existsSync(DEV_FILE)) fail('no `npm run dev` is running in this worktree (.proof/dev.json is missing). Start it, or pass --url.');
const dev = values.url ? null : JSON.parse(readFileSync(DEV_FILE, 'utf8'));
let base;
try {
  base = testBase(values.url ?? dev.game);
} catch (error) {
  fail(error.message);
}
// A prepared player's save is written into the server's database, which only this worktree's dev server shares.
if (scene.players.some((player) => player.prepared) && !dev?.dataDir) fail('a player with "prepared" needs this worktree\'s `npm run dev` (restart it if it is older than .proof/dev.json\'s dataDir), not --url');
const allowedHost = new URL(base).host;

const health = (url) =>
  fetch(`${url}/healthz`)
    .then((response) => response.json())
    .then((body) => (body?.ok === true ? body : null))
    .catch(() => null);

/** In dev the page reaches the server through Vite's /colyseus proxy; a built server answers itself. */
async function serverAt(origin) {
  const [proxied, direct] = await Promise.all([health(`${origin}/colyseus`), health(origin)]);
  if (proxied) return { serverBase: `${origin}/colyseus`, protocol: proxied.protocol };
  if (direct) return { serverBase: origin, protocol: direct.protocol };
  throw new Error(`nothing at ${origin} answers /healthz like the game${values.url ? '' : ' (is `npm run dev` still running?)'}`);
}

const out = join(ROOT, '.proof', 'scenes', scene.name);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Each player is its own device: the server believes X-Forwarded-For from loopback (the dev proxy
// and a local `npm start` both connect from there), so the per-address API limits stay apart.
const players = new Map(
  scene.players.map((player, index) => [player.id, { ...player, address: `10.78.0.${index + 1}`, page: null, context: null, world: null, token: null, sockets: [], offlineUntil: 0, battleId: null, problems: [] }]),
);
const nameOf = (id) => players.get(id).name;
const browsers = new Map();
const problems = [];
const captures = [];
const done = [];
const notes = [];
let serverBase = '';
/** Each island map the players stand on, as the server serves it, by map id. */
const worlds = new Map();

const api = (player, path, options = {}) => apiCall(serverBase, path, { ...options, headers: { 'x-forwarded-for': player.address, ...options.headers } });

/** Logs the player's invented profile in, making it first when there is none by that name. */
async function signIn(player) {
  const listed = await api(player, '/profiles');
  let profile = Array.isArray(listed.data) ? listed.data.find((entry) => entry.name === player.name) : undefined;
  if (!profile) {
    const made = await api(player, '/profiles', { body: { name: player.name, avatar: player.avatar, ...(player.pin ? { pin: player.pin } : {}) } });
    if (made.status !== 201) throw new Error(`making ${player.name} answered ${made.status} ${JSON.stringify(made.data)}`);
    profile = made.data;
  }
  const login = await api(player, '/sessions', { body: { profileId: profile.id, ...(player.pin ? { pin: player.pin } : {}) } });
  if (login.status !== 200) throw new Error(`signing ${player.name} in answered ${login.status} ${JSON.stringify(login.data)}`);
  return login.data;
}

/** The page's first load finds the language and session as if the player had just signed in. */
const seed = ([language, session]) => {
  try {
    if (sessionStorage.getItem('nebotok:scene-seeded')) return;
    sessionStorage.setItem('nebotok:scene-seeded', '1');
    localStorage.setItem('nebotok:language', JSON.stringify(language));
    localStorage.setItem('nebotok:session', JSON.stringify(session));
  } catch {
    // about:blank and other pages without storage.
  }
};

async function browserFor(name) {
  if (!browsers.has(name)) {
    const { type, options } = BROWSERS.find((browser) => browser.name === name);
    browsers.set(name, await type.launch(options));
  }
  return browsers.get(name);
}

/**
 * Every WebSocket passes through here, so `drop` can cut the game's own. Vite's reload socket in
 * dev (on "/") passes untouched. While the player is offline, each new attempt is closed at once.
 */
function routeSockets(player) {
  return player.context.routeWebSocket(
    () => true,
    (socket) => {
      const game = new URL(socket.url()).pathname !== '/';
      if (game && Date.now() < player.offlineUntil) {
        socket.close({ code: PAGE_CLOSE, reason: 'scene: still offline' }).catch(() => {});
        return;
      }
      const server = socket.connectToServer();
      if (game) player.sockets.push({ socket, server });
    },
  );
}

/** The served map `id` with the tiles reachable on it, read once. */
async function worldOf(id) {
  if (!worlds.has(id)) worlds.set(id, await servedMap(serverBase, id));
  return worlds.get(id);
}

/** A prepared player's save: at a quest's step or new, standing on its tile and map, with its own team when it names one. */
function preparedSave({ name, language, prepared: { quest, step, map, at, team } }) {
  const content = loadWorld();
  const story =
    quest && step
      ? storySaveAt({ name, language, quest, step, at, map, world: content })
      : { name, language, createdAt: new Date().toISOString(), position: { map: map ?? content.map.id, x: at.x, y: at.y, facing: 'down' }, ...emptyProgress() };
  const made = ({ species, level, healthPercent = 100 }) => {
    const creature = newCreature(species, level, content.battle);
    return { ...creature, hp: Math.round((maxHpOf(creature, content.battle) * healthPercent) / 100) };
  };
  // A save on an island that is not open yet would start back on the start map.
  const opens = content.islands.find((island) => island.map === map)?.unlockFlag ?? null;
  const flags = opens === null || story.story.flags.includes(opens) ? story.story.flags : [...story.story.flags, opens];
  return { ...story, story: { ...story.story, flags }, ...(team ? { team: team.map(made) } : {}) };
}

async function joinWorld(player) {
  const login = await signIn(player);
  player.token = login.token;
  if (player.prepared) prepareSave(dev.dataDir, login.profile.id, preparedSave(player));
  player.world = await worldOf(player.prepared?.map ?? startMap);
  const { descriptor } = DEVICES.find((device) => device.name === player.device);
  const motion = player.reducedMotion ? { reducedMotion: 'reduce' } : {};
  player.context = await (await browserFor(player.browser)).newContext({ ...descriptor, ...motion, extraHTTPHeaders: { 'x-forwarded-for': player.address } });
  await player.context.addInitScript(seed, [player.language, { token: login.token, profile: { id: login.profile.id, name: login.profile.name, avatar: login.profile.avatar } }]);
  await player.context.addInitScript(reportCspViolations);
  await routeSockets(player);
  player.page = await player.context.newPage();
  watch(player.context, player.page, player.problems, { allowedHost });
  await player.page.goto(`${base}/?test=1`);
  const state = await enterWorld(player.page, player.world, (s) => inWorld(s) && settledOn(s) && s.map === player.world.map.id, `${player.id} to stand in the world on ${player.world.map.id}`, { notes });
  if (state.profile?.name !== player.name) throw new Error(`${player.id} is signed in as ${state.profile?.name}, not ${player.name}`);
}

const checkTile = ({ map, reach }, tile) => {
  if (!isWalkable(map, tile) || !reach[tile.y * map.width + tile.x]) throw new Error(`no courier can stand on tile ${tile.x},${tile.y} of ${map.id}`);
};

const checkOnMap = ({ map }, tile) => {
  if (!inBounds(map, tile)) throw new Error(`tile ${tile.x},${tile.y} is off ${map.id}`);
};
const worldOfPlayer = (id) => players.get(id).world;

/** Another player drawn standing still on `tile`, where the server has them too. */
const standing = (player, tile) => player && !player.moving && player.x === tile.x && player.y === tile.y && player.drawn.x === tile.x && player.drawn.y === tile.y;
const quietly = (closing) => closing.catch(() => {});

const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
/** No name tag on the page covers another. */
const tagsApart = (state) => state.tags.every((tag, index) => state.tags.every((other, at) => at === index || apart(tag, other)));

const BATTLE_SHOWN = { menu: battleIdle, none: (state) => state.screen !== 'battle' && state.battle === null };

/** Whether the page shows everything a `waitFor` step asks for, `self` being the player whose page it is. */
function shows(state, wanted, self) {
  const other = (id) => state.players.find((player) => !player.self && player.name === nameOf(id));
  return (
    (!wanted.battle || BATTLE_SHOWN[wanted.battle](state)) &&
    (!wanted.sameBattle || (state.battle !== null && state.battle.id === self.battleId)) &&
    (wanted.battling ?? []).every((id) => other(id)?.inBattle === true) &&
    (wanted.calm ?? []).every((id) => other(id) !== undefined && !other(id).inBattle) &&
    (wanted.talking ?? []).every((id) => other(id)?.talking === true) &&
    (wanted.quiet ?? []).every((id) => other(id) !== undefined && !other(id).talking) &&
    (wanted.skilling ?? []).every((id) => (other(id)?.skill ?? '') !== '') &&
    (wanted.idle ?? []).every((id) => other(id) !== undefined && other(id).skill === '') &&
    (!wanted.talk || (wanted.talk === 'open') === (state.talk !== null)) &&
    shownOfDuels(state, wanted, other) &&
    shownOfSkills(state, wanted) &&
    shownOfStory(state.storm, wanted) &&
    shownInWorld(state, wanted, other)
  );
}

const ARENA_SHOWN = { rounds: (arena) => arena?.mode === 'rounds' && !arena.watching, watching: (arena) => arena?.watching === true, none: (arena) => arena === null };

/** Duel and watch marks on others, the arena fight this player is in or watches, and its phase. */
function shownOfDuels(state, wanted, other) {
  return (
    (wanted.duelling ?? []).every((id) => other(id)?.duelling === true) &&
    (wanted.watching ?? []).every((id) => other(id)?.watching === true) &&
    (wanted.trophy ?? []).every((id) => other(id)?.trophy === true) &&
    (!wanted.arena || ARENA_SHOWN[wanted.arena](state.arena)) &&
    (!wanted.arenaPhase || state.arena?.phase === wanted.arenaPhase) &&
    (wanted.paused === undefined || state.arena?.waiting === wanted.paused)
  );
}

/** The tiny game's card, and whether each spot named is drawn ready or resting for this player. */
function shownOfSkills(state, wanted) {
  return (
    (!wanted.game || (wanted.game === 'open') === (state.attempt !== null)) &&
    Object.entries(wanted.spots ?? {}).every(([id, look]) => state.spots.some((spot) => spot.id === id && spot.resting === (look === 'resting')))
  );
}

/** The story cue, the storm band and the story's flags. A cue that is over has given the camera back too. */
function shownOfStory(storm, wanted) {
  return (
    (!wanted.cue || (wanted.cue === 'playing' ? storm.cue !== null : storm.cue === null && !storm.cameraHeld)) &&
    (wanted.cues === undefined || storm.played === wanted.cues) &&
    (!wanted.band || (wanted.band === 'shown') === storm.band) &&
    (wanted.flags ?? []).every((flag) => storm.flags.includes(flag)) &&
    (wanted.lacksFlags ?? []).every((flag) => !storm.flags.includes(flag))
  );
}

function shownInWorld(state, wanted, other) {
  return (
    (!wanted.connection || state.connection === wanted.connection) &&
    (!wanted.settled || Boolean(settledOn(state))) &&
    (!wanted.at || Boolean(settledOn(state, wanted.at))) &&
    (wanted.sees ?? []).every((id) => other(id)?.connected === true) &&
    (wanted.away ?? []).every((id) => other(id)?.connected === false) &&
    Object.entries(wanted.seesAt ?? {}).every(([id, tile]) => other(id)?.connected === true && standing(other(id), tile)) &&
    (!wanted.tagsApart || tagsApart(state)) &&
    (!wanted.unmarked || state.marker === null) &&
    (!wanted.welcome || wanted.welcome.includes(state.welcome === null ? 'hidden' : state.welcome.replace('welcome.', ''))) &&
    (!wanted.refused || state.refusedMarker !== null) &&
    (!wanted.toast || state.toast === (wanted.toast === 'hidden' ? null : wanted.toast)) &&
    (!wanted.duel || (state.duel?.kind ?? 'none') === wanted.duel) &&
    (!wanted.hint || wanted.hint === (state.hint ?? 'hidden'))
  );
}

const pageOf = (id) => players.get(id).page;
const aboutBattles = (wanted) => Boolean(wanted.battle || wanted.sameBattle);

/** Waits for a `waitFor` step; one about battles must not run from the battle it waits on. */
async function waitFor(entry) {
  const player = players.get(entry.player);
  const check = (state) => shows(state, entry.until, player);
  const what = `${entry.player} to show ${JSON.stringify(entry.until)}`;
  if (aboutBattles(entry.until)) await until(player.page, check, what, entry.ms, { ready: false });
  else await untilPastBattles(player.page, check, what, notes, entry.ms, { ready: false });
  // The marks are drawn on the name tags in HTML, so check the page itself too.
  const marked = (mark, named) => (id) =>
    player.page
      .locator(`.name-tag.${mark}`, { hasText: nameOf(id) })
      .first()
      .waitFor({ state: 'visible', timeout: entry.ms })
      .catch(() => {
        throw new Error(`${entry.player}'s page shows no ${named} on ${id}'s name tag`);
      });
  await Promise.all([
    ...(entry.until.battling ?? []).map(marked('battling', 'battle mark')),
    ...(entry.until.talking ?? []).map(marked('talking', 'speech mark')),
    ...(entry.until.skilling ?? []).map(marked('skilling', 'skill mark')),
    ...(entry.until.duelling ?? []).map(marked('duelling', 'duel mark')),
    ...(entry.until.watching ?? []).map(marked('watching', 'watching mark')),
    ...(entry.until.trophy ?? []).map(marked('trophy', 'trophy')),
  ]);
}

const STEPS = {
  join: (entry) => joinWorld(players.get(entry.player)),
  walk: (entry) => {
    checkTile(worldOfPlayer(entry.player), entry.to);
    return walkByTaps(pageOf(entry.player), worldOfPlayer(entry.player), entry.to, { notes });
  },
  tap: async (entry) => {
    checkOnMap(worldOfPlayer(entry.player), entry.tile);
    const page = pageOf(entry.player);
    const [spot] = await tilesToScreen(page, [entry.tile]);
    if (!tappable(page, spot)) throw new Error(`tile ${entry.tile.x},${entry.tile.y} is not on ${entry.player}'s screen; "walk" there instead`);
    await page.touchscreen.tap(spot.x, spot.y);
  },
  hold: async (entry) => {
    const page = pageOf(entry.player);
    await page.keyboard.down(KEYS[entry.direction]);
    await page.waitForTimeout(entry.ms);
    await page.keyboard.up(KEYS[entry.direction]);
  },
  wait: (entry) => sleep(entry.ms),
  waitFor,
  reload: async (entry) => {
    await pageOf(entry.player).reload();
    await enterWorld(pageOf(entry.player), worldOfPlayer(entry.player), inWorld, `${entry.player} back in the world after a reload`, { notes });
  },
  drop: async (entry) => {
    const player = players.get(entry.player);
    player.offlineUntil = Date.now() + entry.ms;
    const open = player.sockets.splice(0);
    await Promise.all(open.flatMap(({ socket, server }) => [quietly(server.close({ code: SERVER_CLOSE })), quietly(socket.close({ code: PAGE_CLOSE, reason: 'scene: connection dropped' }))]));
  },
  meet: async (entry) => {
    const player = players.get(entry.player);
    await meetWildCreature(player.page, player.world, { notes });
    const state = await untilTappingThrough(player.page, battleIdle, `${entry.player}'s battle to offer a choice`, 15_000);
    player.battleId = state.battle.id;
  },
  fight: async (entry) => {
    const { page } = players.get(entry.player);
    const before = await untilTappingThrough(page, battleIdle, `${entry.player}'s battle to offer a choice`, 15_000);
    if (before.battle.panel !== 'menu') throw new Error(`${entry.player}'s battle shows the ${before.battle.panel} panel, not the moves`);
    const move = page.locator('#battle .move').nth(entry.slot);
    if ((await move.count()) === 0) throw new Error(`${entry.player}'s creature has no move in slot ${entry.slot}`);
    await move.tap();
    await untilTappingThrough(page, (s) => battleIdle(s) && (s.battle.turn > before.battle.turn || s.battle.panel === 'result'), `${entry.player}'s turn to play`, 15_000);
    await nextFrames(page);
  },
  talk: async (entry) => {
    const { page } = players.get(entry.player);
    const state = await readState(page);
    if (state.talk?.npc !== entry.npc) await openTalk(page, worldOfPlayer(entry.player), entry.npc, { notes });
    if (entry.open) {
      await until(page, (s) => s.talk?.npc === entry.npc && s.talk.typed, `${entry.player}'s first line from ${entry.npc} to be typed out`);
      return;
    }
    await talkThrough(page);
    await nextFrames(page);
  },
  run: async (entry) => {
    const player = players.get(entry.player);
    await leaveBattle(player.page);
    player.battleId = null;
  },
  ask: async (entry) => {
    const { page } = players.get(entry.player);
    const shown = await readState(page);
    const other = shown.players.find((each) => !each.self && each.name === nameOf(entry.to));
    if (!other) throw new Error(`${entry.player}'s page does not show ${entry.to}`);
    const [spot] = await tilesToScreen(page, [{ x: Math.round(other.drawn.x), y: Math.round(other.drawn.y) }]);
    if (!tappable(page, spot)) throw new Error(`${entry.to} is not on ${entry.player}'s screen`);
    await page.touchscreen.tap(spot.x, spot.y);
    await until(page, (s) => s.duel?.kind === 'menu', `${entry.player}'s duel menu to open over ${entry.to}`, 5_000, { ready: false });
    await page.locator(entry.even ? '#duel .duel-even-match' : '#duel .duel-real-levels').tap();
    await nextFrames(page);
  },
  answer: async (entry) => {
    const { page } = players.get(entry.player);
    await until(page, (s) => s.duel?.kind === 'asked', `${entry.player}'s duel card to ask them`, 15_000, { ready: false });
    await page.locator(entry.yes ? '#duel .duel-accept' : '#duel .duel-decline').tap();
    await nextFrames(page);
  },
  watch: async (entry) => {
    const { page } = players.get(entry.player);
    const shown = await readState(page);
    const other = shown.players.find((each) => !each.self && each.name === nameOf(entry.who));
    if (!other?.duelling) throw new Error(`${entry.player}'s page does not show ${entry.who} in a duel`);
    const [spot] = await tilesToScreen(page, [{ x: Math.round(other.drawn.x), y: Math.round(other.drawn.y) }]);
    if (!tappable(page, spot)) throw new Error(`${entry.who} is not on ${entry.player}'s screen`);
    await page.touchscreen.tap(spot.x, spot.y);
    await until(page, (s) => s.duel?.kind === 'watch', `${entry.player}'s watch card to open over ${entry.who}`, 5_000, { ready: false });
    await page.locator('#duel .duel-watch').tap();
    await until(page, (s) => s.arena?.watching === true && s.arena.joined, `${entry.player} to watch ${entry.who}'s duel`, 15_000, { ready: false });
  },
  pick: async (entry) => {
    const { page } = players.get(entry.player);
    await until(page, (s) => s.arena?.phase === 'picking' && !s.arena.watching, `${entry.player}'s pick screen`, 15_000, { ready: false });
    await page.locator('#arena .arena-go').tap();
    await nextFrames(page);
  },
  giveUp: async (entry) => {
    const player = players.get(entry.player);
    await until(player.page, (s) => s.arena?.quit === 'giveUp', `${entry.player}'s give-up button`, 15_000, { ready: false });
    const box = await player.page.locator('#arena .arena-leave').boundingBox();
    if (!box) throw new Error(`${entry.player}'s give-up button is not on the screen`);
    const thumb = await makeThumb(player.page, player.browser);
    await thumb.down({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await sleep(DUEL_GIVE_UP_MS + 400);
    await thumb.up();
  },
  continue: async (entry) => {
    const { page } = players.get(entry.player);
    await page.locator('#arena .arena-continue').waitFor({ state: 'visible', timeout: 15_000 });
    await page.locator('#arena .arena-continue').tap();
    await until(page, (s) => s.arena === null, `${entry.player} back in the world`, 5_000, { ready: false });
  },
  play: async (entry) => {
    const page = pageOf(entry.player);
    const state = await playGame(page, { win: !entry.miss });
    await nextFrames(page);
    const won = state.attempt.outcome === 'perfect' || state.attempt.outcome === 'success';
    if (won === Boolean(entry.miss)) throw new Error(`${entry.player}'s ${state.attempt.game} game was ${state.attempt.outcome}`);
  },
};

/** Every joined player's screenshot and state, named by step number, shot label and player. */
async function capture(number, label) {
  await inTurn([...players.values()].filter((player) => player.page), async (player) => {
    const stem = join(out, `${String(number).padStart(2, '0')}-${label}-${player.id}`);
    await screenshot(player.page, `${stem}.png`);
    const state = await readState(player.page).catch((error) => ({ unreadable: error.message.split('\n')[0] }));
    writeFileSync(`${stem}.json`, `${JSON.stringify(state, null, 2)}\n`);
    captures.push(relative(ROOT, `${stem}.png`));
  });
}

/** Signs each player out on their page, or ends the session on the server when the page cannot. */
async function signOutAll() {
  await inTurn([...players.values()].filter((player) => player.page), async (player) => {
    try {
      await signOut(player.page);
    } catch {
      const ended = await api(player, '/sessions/current', { method: 'DELETE', headers: { authorization: `Bearer ${player.token}` } });
      if (ended.status >= 400) problems.push(`${player.id} could not be signed out (${ended.status})`);
    }
  });
}

const started = Date.now();
try {
  const found = await serverAt(base);
  serverBase = found.serverBase;
  if (found.protocol !== PROTOCOL_VERSION) throw new Error(`the game at ${base} speaks protocol ${found.protocol}, this checkout ${PROTOCOL_VERSION}`);
  console.log(`scene: ${scene.name} at ${base}`);
  await inTurn(scene.steps, async (entry, index) => {
    const at = Date.now();
    const label = `${index + 1} ${entry.do}${entry.player ? ` ${entry.player}` : ''}`;
    try {
      await STEPS[entry.do](entry);
      if (entry.shot) await capture(index + 1, entry.shot);
    } catch (error) {
      throw new Error(`step ${label}: ${error.message.split('\n')[0]}`, { cause: error });
    }
    done.push({ step: index + 1, do: entry.do, player: entry.player ?? null, shot: entry.shot ?? null, ms: Date.now() - at });
    console.log(`  ok   ${label}${entry.shot ? `, shot "${entry.shot}"` : ''} (${((Date.now() - at) / 1000).toFixed(1)}s)`);
  });
} catch (error) {
  problems.push(error.message);
} finally {
  await signOutAll().catch((error) => problems.push(`signing out: ${error.message}`));
  for (const player of players.values()) problems.push(...player.problems.map((problem) => `${player.id}: ${problem}`));
  await Promise.all([...players.values()].map((player) => player.context?.close()));
  await Promise.all([...browsers.values()].map((browser) => browser.close()));
}

const ok = problems.length === 0;
writeFileSync(join(out, 'scene.json'), `${JSON.stringify({ ok, scene: scene.name, file: relative(ROOT, sceneFile), url: base, durationMs: Date.now() - started, steps: done, notes, problems, captures }, null, 2)}\n`);
for (const note of notes) console.log(`  note ${note}`);
for (const problem of problems) console.log(`  FAIL ${problem}`);
console.log(`\nscene ${scene.name}: ${ok ? 'PASSED' : 'FAILED'} in ${((Date.now() - started) / 1000).toFixed(1)}s, ${captures.length} screenshot(s) with their state beside them:`);
for (const path of captures) console.log(`  ${path}`);
process.exit(ok ? 0 : 1);
