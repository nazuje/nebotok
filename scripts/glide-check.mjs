// Level 4 glide check: the sky chart, the glide and the landing in the real client
// (apps/game/src/glides.ts, sky-chart.ts, glide-flight.ts) against the real server, in headless,
// muted Chromium or WebKit. The server runs in this process, from the built game. Two players, a
// phone and a tablet in the two languages (crossed between the browsers), stand on the post island
// from prepared saves, both with the story flag that opens the first island its glide spot reaches:
// the phone beside the glide spot, the tablet a few tiles off. The phone taps the glide spot and
// sees the sky chart: every island with its picture and name, its own marked "you are here", that
// one island open and the others locked. A locked island tapped refuses, with its picture, a lock
// and the hint of where it opens, and the check stays off. The phone picks the open island and
// glides: the flight shows the island ahead and where to, then lands on its landing, where the
// island's picture and name show over the world, the map drawn is that island and the tablet's
// courier is gone. The tablet sees the phone's courier vanish as it takes off and stay gone. There,
// the compass points to the glide spot home with the post island's picture. The phone glides back
// with reduced motion, a still flight, and lands beside the glide spot it left, where the tablet sees
// it again. Last the tablet walks up to the glide spot by tapping it and glides away too. Then a phone
// and a tablet each stand a few tiles below the mark a quest's reach step names nearest its map's top
// edge (Vetrnica's peak), at that step, and tap the mark itself: the whole tile shows clear of the top
// bar, the tap reaches the world, and walking there does the step. Each step checks the test hook and
// the server's saves. Fails on any console error, failed or outside
// request, small touch target or sideways scrolling.
//   node scripts/glide-check.mjs --browser chromium|webkit [--out <dir>]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createGameServer } from '../apps/server/src/app.ts';
import { readConfig } from '../apps/server/src/config.ts';
import { createLog } from '../apps/server/src/log.ts';
import { createServices } from '../apps/server/src/services.ts';
import { DIRECTIONS, PLAYER_SPAWN, createSave, defaultSettings, emptyProgress, encounterZoneAt, glidesTo, islandOpen, isWalkable, newCreature, shrineAt, stepFrom } from '../packages/core/src/index.ts';
import { BROWSERS, DEVICES, nextFrames, presetLanguage, readState, reportCspViolations, screenshot, settledOn, tappable, tilesToScreen, until, watch } from './lib/game-page.mjs';
import { inTurn, sleep } from './lib/in-turn.mjs';
import { ROOT, freePort } from './lib/server-process.mjs';
import { storySaveAt } from './lib/story-saves.mjs';
import { glideName, runTag, summitName } from './lib/test-players.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, browser: { type: 'string' } } });
const chosen = BROWSERS.find((browser) => browser.name === values.browser);
if (!chosen) {
  console.error(`glide-check: --browser must be one of ${BROWSERS.map((browser) => browser.name).join(', ')}, got "${values.browser}"`);
  process.exit(2);
}
if (!existsSync(join(ROOT, 'apps/game/dist/index.html'))) {
  console.error('glide-check: apps/game/dist is missing. Run: npm run build');
  process.exit(1);
}
const out = values.out ?? join(ROOT, '.proof', 'glide-check');
const shots = join(out, 'screenshots');
mkdirSync(shots, { recursive: true });
mkdirSync(join(out, 'logs'), { recursive: true });

const STRINGS = JSON.parse(readFileSync(join(ROOT, 'content/strings.json'), 'utf8'));
const MIN_TARGET_PX = 48;
const TAG = runTag();

/** The phone glides; the tablet stays and watches. Languages cross between the browsers. */
const PLAYERS = {
  chromium: [
    { role: 'flyer', where: 'iphone-portrait', language: 'en' },
    { role: 'stayer', where: 'ipad-landscape', language: 'sl' },
  ],
  webkit: [
    { role: 'flyer', where: 'iphone-portrait', language: 'sl' },
    { role: 'stayer', where: 'ipad-landscape', language: 'en' },
  ],
}[chosen.name];
/** Who taps the summit: a phone and a tablet, each in the language its device has above. */
const CLIMBERS = PLAYERS.map((spec) => ({ ...spec, role: 'climber' }));

const lines = [];
const dataDir = mkdtempSync(join(tmpdir(), 'nebotok-glide-check-'));
const config = readConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, LOG_LEVEL: 'info' });
const log = createLog('info', (line) => lines.push(JSON.parse(line)));
const services = createServices(config, Date.now, log);
const gameServer = createGameServer(config, log, services);
const port = await freePort();
await gameServer.listen(port, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const allowedHost = new URL(base).host;
const world = services.world;
const results = [];

/** The first other island a glide spot of the start map reaches, both maps, and the glide spots between them. */
const home = world.map;
const away = world.islands.find((island) => island.map !== home.id && glidesTo(home, island.id).length > 0);
if (!away) throw new Error('glide-check: no glide spot on the start map reaches another island');
const awayMap = world.maps.get(away.map);
const homeIsland = world.islands.find((island) => island.map === home.id);
const [outward] = glidesTo(home, away.id);
const [homeward] = glidesTo(awayMap, homeIsland.id);
if (!homeward) throw new Error(`glide-check: no glide spot on ${away.map} reaches ${homeIsland.id}`);
const free = (map, tile) => isWalkable(map, tile) && encounterZoneAt(map, tile) === null && shrineAt(map, tile) === null;
/** Both players have the story flag that opens the island they glide to, and no other. */
const flags = away.unlockFlag === null ? [] : [away.unlockFlag];
/** How the sky chart opened by `glide` on `map` shows each island, as apps/game/src/sky-chart.ts works it out. */
const chartFrom = (map, glide) =>
  world.islands.map((island) => ({
    id: island.id,
    state: island.map === map.id ? 'here' : !islandOpen(island, flags) ? 'locked' : map.glides[glide].reaches.includes(island.id) ? 'open' : 'far',
  }));
/** A locked island the glide spot reaches, which refuses when tapped. */
const locked = world.islands.find((island) => home.glides[outward].reaches.includes(island.id) && !islandOpen(island, flags));
if (!locked) throw new Error(`glide-check: the glide spot ${outward} reaches no island locked without ${away.unlockFlag}`);
const besideGlide = DIRECTIONS.map((direction) => stepFrom(home.glides[outward], direction)).find((tile) => free(home, tile));
const spawn = home.spawns[PLAYER_SPAWN];
/** The tablet stands two or three tiles from the flyer, so both couriers are on its screen. */
const stayerTile = [
  [3, 0],
  [2, 0],
  [0, -2],
  [0, 2],
  [2, 1],
]
  .map(([dx, dy]) => ({ x: besideGlide.x + dx, y: besideGlide.y + dy }))
  .find((tile) => free(home, tile));
if (!besideGlide || !stayerTile) throw new Error('glide-check: nowhere to stand by the glide spot');

/**
 * The quest step whose mark lies nearest its map's top edge, where a phone's top bar covers the
 * world unless the camera keeps it clear, and a free tile two or three rows below it to tap it from.
 */
const summit = (() => {
  const maps = [...world.maps.values()];
  const placed = [...world.story.quests.values()].flatMap((quest) =>
    quest.steps.filter((step) => step.kind === 'reach').flatMap((step) => maps.filter((map) => step.mark in map.marks).map((map) => ({ quest: quest.id, step: step.id, mark: step.mark, map, at: map.marks[step.mark] }))),
  );
  const top = placed.toSorted((a, b) => a.at.y - b.at.y)[0];
  if (!top) throw new Error('glide-check: no quest step asks to reach a mark on a map');
  const npcs = Object.values(top.map.npcs);
  const from = [
    [-2, 2],
    [2, 2],
    [-1, 2],
    [1, 2],
    [-2, 3],
    [2, 3],
  ]
    .map(([dx, dy]) => ({ x: top.at.x + dx, y: top.at.y + dy }))
    .find((tile) => free(top.map, tile) && !npcs.some((npc) => npc.x === tile.x && npc.y === tile.y));
  if (!from) throw new Error(`glide-check: nowhere to stand below the mark ${top.mark}`);
  return { ...top, from };
})();

/** A player of `spec` standing on its tile with a creature, saved in this server's database. */
async function preparePlayer(spec) {
  const name = (spec.role === 'climber' ? summitName : glideName)(chosen.name, spec.where, spec.language, TAG);
  const made = await services.profiles.create({ name, avatar: spec.role === 'flyer' ? 'green' : 'purple' });
  if (!made.ok) throw new Error(`glide-check: making ${name}: ${made.error}`);
  if (spec.role === 'climber') {
    const save = storySaveAt({ name, language: spec.language, quest: summit.quest, step: summit.step, at: summit.from, map: summit.map.id, world });
    services.progress.save(made.value.id, createSave({ settings: defaultSettings(), ...save }));
    return { id: made.value.id, name, tile: summit.from, map: summit.map };
  }
  const at = spec.role === 'flyer' ? besideGlide : stayerTile;
  const position = { map: home.id, x: at.x, y: at.y, facing: 'down' };
  const progress = { ...emptyProgress(), team: [newCreature('glowbun', 5, world.battle)], story: { ...emptyProgress().story, flags } };
  services.progress.save(made.value.id, createSave({ settings: defaultSettings(), name, language: spec.language, createdAt: new Date().toISOString(), position, ...progress }));
  return { id: made.value.id, name, tile: at, map: home };
}

const smallTargets = (page) =>
  page.locator('button:visible').evaluateAll(
    (items, least) =>
      items
        .map((item) => ({ item, box: item.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < least || box.height < least))
        .map(({ item, box }) => `${item.className} ${Math.round(box.width)}x${Math.round(box.height)}`),
    MIN_TARGET_PX,
  );
const sideways = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);

/** One player's page on its device and language, with what it found wrong and its screenshots. */
async function openPlayer(browser, spec, problems, screenshots) {
  const player = await preparePlayer(spec);
  const device = DEVICES.find((each) => each.name === spec.where);
  const context = await browser.newContext({ ...device.descriptor });
  await context.addInitScript(presetLanguage, spec.language);
  await context.addInitScript(reportCspViolations);
  const page = await context.newPage();
  const label = `${chosen.name}-${spec.where}-${spec.language}`;
  watch(context, page, problems, { allowedHost });
  const shot = async (step) => {
    await nextFrames(page);
    const path = join(shots, `${label}-${step}.png`);
    await screenshot(page, path);
    screenshots.push(path);
  };
  const fits = async (where) => {
    for (const target of await smallTargets(page)) problems.push(`${label} ${where}: touch target under ${MIN_TARGET_PX}px: ${target}`);
    const over = await sideways(page);
    if (over > 0) problems.push(`${label} ${where} scrolls sideways by ${over}px`);
  };
  const signIn = async () => {
    await page.goto(`${base}/?test=1`);
    await until(page, (s) => s.screen === 'profiles', `${label}: the profile list`);
    await page.locator(`.profile-card[data-profile-id="${player.id}"]`).tap();
    await until(page, (s) => s.screen === 'world' && s.connection === 'connected' && s.map === player.map.id && s.progress !== null, `${label}: the world`);
  };
  const tap = (selector) => page.locator(selector).first().tap({ timeout: 5_000 });
  return { ...player, spec, label, page, shot, fits, signIn, tap, close: () => context.close() };
}

const say = (id, language) => STRINGS[id][language];

/** Taps the glide spot `glide` on the map `player` stands on, walking up to it when it is not beside it: the sky chart opens, every island on it as it should show. */
async function openChart(player, map, glide, expect) {
  const [spot] = await tilesToScreen(player.page, [map.glides[glide]]);
  if (!tappable(player.page, spot)) throw new Error(`${player.label}: the glide spot ${glide} at ${JSON.stringify(spot)} is under the interface, not tappable`);
  await player.page.touchscreen.tap(spot.x, spot.y);
  const state = await until(player.page, (s) => s.glide?.kind === 'chart' && s.screen === 'glide', `${player.label}: the sky chart of ${glide}`, 10_000);
  await player.page.locator('#glide .chart-island').first().waitFor({ timeout: 5_000 });
  expect(state.glide.from === glide, `${player.label}: the sky chart is for ${state.glide.from}, not ${glide}`);
  expect(JSON.stringify(state.glide.islands) === JSON.stringify(chartFrom(map, glide)), `${player.label}: the sky chart shows ${JSON.stringify(state.glide.islands)}`);
  const shown = await player.page.locator('#glide .chart-island').evaluateAll((buttons) =>
    Object.fromEntries(buttons.map((button) => [button.dataset.island, { pictures: [...button.querySelectorAll('[data-picture]')].map((each) => each.dataset.picture), words: button.textContent }])),
  );
  for (const island of world.islands) {
    expect(shown[island.id]?.pictures.includes(`pictures/${island.picture}`), `${player.label}: the chart shows no picture ${island.picture} for ${island.id}`);
    expect(shown[island.id]?.words.includes(island.name[player.spec.language]), `${player.label}: the chart does not name ${island.id}`);
  }
  const here = world.islands.find((island) => island.map === map.id);
  expect((await player.page.locator(`#glide .chart-island[data-island="${here.id}"] .chart-here`).count()) === 1, `${player.label}: the chart marks no "you are here" on ${here.id}`);
  expect(await player.page.locator('#glide .chart-go').isDisabled(), `${player.label}: the chart's check is on before an island is picked`);
  return state;
}

/** `player` taps the locked island on the open chart: it refuses with its picture, a lock and the hint of where it opens, and the check stays off. */
async function refuseLocked(player, expect) {
  await player.tap(`#glide .chart-island[data-island="${locked.id}"]`);
  await until(player.page, (s) => s.glide?.kind === 'chart' && s.glide.refused === locked.id, `${player.label}: ${locked.id} refusing`, 5_000);
  const note = player.page.locator('#glide .chart-note');
  await note.locator(`[data-picture="pictures/${locked.picture}"]`).waitFor({ timeout: 5_000 });
  expect((await player.page.locator(`#glide .chart-island[data-island="${locked.id}"] [data-picture="pictures/lock"]`).count()) === 1, `${player.label}: ${locked.id} on the chart shows no lock`);
  expect((await note.locator('[data-picture="pictures/lock"]').count()) === 1, `${player.label}: the note on ${locked.id} shows no lock`);
  const hint = locked.hint?.[player.spec.language] ?? say('glide.locked', player.spec.language);
  expect((await note.locator('.chart-note-words').textContent()) === hint, `${player.label}: the note on ${locked.id} does not say its hint "${hint}"`);
  expect((await note.locator('.chart-speaker').count()) === 1, `${player.label}: the hint of ${locked.id} has no speaker button to read it aloud`);
  expect(await player.page.locator('#glide .chart-go').isDisabled(), `${player.label}: the check is on for the locked ${locked.id}`);
}

/** `player` picks the island `island` on the open chart and taps the check: the flight shows it ahead. Returns the flight as the test hook saw it mid-glide. */
async function takeOff(player, island, expect, { shoot = '', watcher = null } = {}) {
  await player.tap(`#glide .chart-island[data-island="${island.id}"]`);
  await until(player.page, (s) => s.glide?.kind === 'chart' && s.glide.selected === island.id, `${player.label}: ${island.id} picked`, 5_000);
  const go = player.page.locator('#glide .chart-go');
  await go.and(player.page.locator(':enabled')).waitFor({ timeout: 5_000 });
  expect((await player.page.locator('#glide .chart-note-words').textContent()) === island.name[player.spec.language], `${player.label}: the note does not name ${island.id}`);
  expect((await go.locator('[data-picture="pictures/check"]').count()) === 1, `${player.label}: the check shows no tick`);
  await go.tap();
  // Mid-glide the courier is on no map, so the test hook is not `ready`.
  const flying = await until(player.page, (s) => s.glide?.kind === 'flight' && s.glide.to === island.id && s.players.length === 0, `${player.label}: the flight to ${island.id}`, 5_000, { ready: false });
  expect((await player.page.locator('#glide .flight-line').textContent())?.includes(island.name[player.spec.language]), `${player.label}: the flight does not say where to`);
  expect((await player.page.locator(`#glide .flight-goal [data-picture="pictures/${island.picture}"]`).count()) === 1, `${player.label}: the flight shows no ${island.picture} ahead`);
  expect((await player.page.locator('#glide .flight-courier').count()) === 1, `${player.label}: the flight shows no courier under the glider`);
  if (watcher) await until(watcher.page, (s) => !s.players.some((each) => each.name === player.name), `${watcher.label}: ${player.name} gone while gliding`, 2_000);
  if (shoot) {
    // The flight fades in over a quarter of a second, and the server says it is under way sooner.
    await player.page.waitForFunction(() => getComputedStyle(document.querySelector('#glide')).opacity === '1', null, { timeout: 5_000 });
    await player.fits('the flight');
    await player.shot(shoot);
  }
  return flying;
}

/** `player`, gliding to `island`, lands on its map by `landing`: the island's picture and name show over the world for a moment. */
async function land(player, island, landing, expect, shoot = '') {
  const map = world.maps.get(island.map);
  const landed = await until(player.page, (s) => s.glide?.kind === 'landing' && s.glide.island === island.id && s.screen === 'world' && s.map === map.id && s.players.some((each) => each.self), `${player.label}: the landing on ${map.id}`, 15_000);
  const card = player.page.locator('#glide-landing');
  expect((await card.locator(`[data-picture="pictures/${island.picture}"]`).count()) === 1, `${player.label}: the landing shows no ${island.picture}`);
  expect((await card.locator('.landing-name').textContent()) === island.name[player.spec.language], `${player.label}: the landing does not name ${island.id}`);
  if (shoot) {
    // The flight fades away a moment after landing, and the island's card stays a while longer.
    await player.page.locator('#glide').waitFor({ state: 'hidden', timeout: 5_000 });
    expect(await player.page.locator('#glide-landing').isVisible(), `${player.label}: the landing card on ${island.id} went before the flight faded`);
    // Between popping in and fading out the card stands still, so the screenshot shows it whole.
    await player.page.waitForFunction(() => document.querySelector('#glide-landing').getAnimations().length === 0, null, { timeout: 5_000 });
    await player.shot(shoot);
  }
  const me = landed.players.find((each) => each.self);
  expect(Math.abs(me.x - landing.x) + Math.abs(me.y - landing.y) <= 2, `${player.label}: landed at ${me.x},${me.y}, not by the landing ${landing.x},${landing.y}`);
  await until(player.page, (s) => s.glide === null, `${player.label}: the landing card gone`, 5_000);
  return landed;
}

async function checkGlide(browser) {
  const problems = [];
  const notes = [];
  const screenshots = [];
  const expect = (ok, message) => {
    if (!ok) problems.push(message);
  };
  const [flyer, stayer] = await inTurn(PLAYERS, (spec) => openPlayer(browser, spec, problems, screenshots));
  const sees = (state) => state.players.some((each) => !each.self && each.name === flyer.name);
  try {
    await flyer.signIn();
    await stayer.signIn();
    await until(stayer.page, (s) => sees(s) && s.tags.some((tag) => tag.name === flyer.name), `${stayer.label}: ${flyer.name} on the post island`);
    await stayer.shot('0-both-on-home');

    // The sky chart: every island with its picture and name, a locked one refusing with its hint, and a close button.
    await openChart(flyer, home, outward, expect);
    expect((await flyer.page.locator('#glide .chart-title').textContent()) === say('glide.title', flyer.spec.language), `${flyer.label}: the sky chart is not titled glide.title`);
    expect((await flyer.page.locator('#glide .chart-close [data-picture="pictures/cross"]').count()) === 1, `${flyer.label}: the sky chart has no close button with its cross`);
    await flyer.fits('the sky chart');
    await flyer.shot('1-sky-chart');
    await refuseLocked(flyer, expect);
    await flyer.shot(`1-locked-${locked.id}`);
    notes.push(`the sky chart showed every island, and ${locked.id} refused with its picture, a lock and its hint`);
    // Close, then open again: closing sends nothing.
    await flyer.tap('#glide .chart-close');
    await until(flyer.page, (s) => s.glide === null && s.screen === 'world', `${flyer.label}: the sky chart closed`, 5_000);
    await flyer.page.locator('#glide').waitFor({ state: 'hidden', timeout: 5_000 });
    await openChart(flyer, home, outward, expect);

    // Off to the other island: the tablet sees the courier vanish, and it stays gone.
    const flight = await takeOff(flyer, away, expect, { shoot: `2-gliding-to-${away.id}`, watcher: stayer });
    expect(!flight.glide.reducedMotion, `${flyer.label}: the flight is the reduced-motion still without asking for it`);
    await stayer.shot('2-other-gliding');
    const there = await land(flyer, away, awayMap.landings[outward] ?? awayMap.spawns[PLAYER_SPAWN], expect, `3-landing-on-${away.id}`);
    expect(!sees(await readState(stayer.page)), `${stayer.label}: still sees ${flyer.name} after it landed on ${away.id}`);
    expect(there.players.length === 1, `${flyer.label}: sees ${there.players.length - 1} other couriers on ${away.id}`);
    await stayer.shot('3-other-gone');
    await flyer.fits(`the world on ${away.id}`);
    await flyer.shot(`4-on-${away.id}`);
    const saved = services.progress.load(flyer.id)?.data.position;
    expect(saved?.map === away.map, `${flyer.label}: saved on ${saved?.map}, not ${away.map}`);
    notes.push(`glided to ${away.id}, saw its name and picture on landing and was saved there; the other courier vanished from the tablet`);

    // The compass on another island than the goal's points to a glide spot there, with the goal island's picture.
    const pointing = await until(flyer.page, (s) => s.compassIsland !== null, `${flyer.label}: the compass pointing off ${away.id}`, 5_000);
    const goalIsland = world.islands.find((island) => island.id === pointing.compassIsland);
    expect(glidesTo(awayMap, goalIsland.id).some((glide) => awayMap.glides[glide].x === pointing.compass.x && awayMap.glides[glide].y === pointing.compass.y), `${flyer.label}: the compass shows ${JSON.stringify(pointing.compass)}, not a glide spot to ${goalIsland.id}`);
    expect((await flyer.page.locator(`.compass-button .compass-island [data-picture="pictures/${goalIsland.picture}"]`).count()) === 1, `${flyer.label}: the compass shows no picture of ${goalIsland.id}`);
    notes.push(`on ${away.id} the compass pointed to a glide spot to ${goalIsland.id}, with its picture`);

    // And back, with reduced motion: the flight is a still, and the tablet sees the courier again beside the glide spot it left.
    await openChart(flyer, awayMap, homeward, expect);
    await flyer.shot(`5-sky-chart-on-${away.id}`);
    await flyer.page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await takeOff(flyer, homeIsland, expect, { shoot: '6-still-gliding-home' });
    expect(still.glide.reducedMotion, `${flyer.label}: the flight with reduced motion is not the still`);
    await land(flyer, homeIsland, home.landings[homeward] ?? spawn, expect);
    // Drawn with its name tag, not only in the test hook: a slow headless WebKit draws a frame later.
    await until(stayer.page, (s) => sees(s) && s.tags.some((tag) => tag.name === flyer.name), `${stayer.label}: ${flyer.name} back on the post island`, 10_000);
    // Headless WebKit can paint the courier a moment after its page has it.
    await sleep(800);
    await stayer.shot('7-other-back');
    await flyer.shot('7-back-home');
    notes.push('glided back home as a still with reduced motion, where the tablet saw the courier again');

    // The tablet walks up to the glide spot by tapping it from a few tiles off, and glides away too.
    await openChart(stayer, home, outward, expect);
    await stayer.fits('the sky chart');
    await stayer.shot('8-sky-chart');
    await takeOff(stayer, away, expect, { shoot: `9-gliding-to-${away.id}` });
    await land(stayer, away, awayMap.landings[outward] ?? awayMap.spawns[PLAYER_SPAWN], expect, `10-landing-on-${away.id}`);
    notes.push(`the tablet walked up to the glide spot, opened the sky chart and glided to ${away.id}`);
  } catch (error) {
    problems.push(error.message.split('\n')[0]);
  } finally {
    await flyer.close();
    await stayer.close();
  }
  results.push({ label: `${chosen.name} ${PLAYERS.map((spec) => `${spec.where}-${spec.language}`).join(' with ')}`, ok: problems.length === 0, problems, notes, screenshots });
}

/** `spec`'s courier, below the summit at its quest step, taps the summit's mark itself and walks up to it, doing the step. */
async function climbToSummit(browser, spec) {
  const problems = [];
  const notes = [];
  const screenshots = [];
  const expect = (ok, message) => {
    if (!ok) problems.push(message);
  };
  const started = performance.now();
  const climber = await openPlayer(browser, spec, problems, screenshots);
  const steps = world.story.quests.get(summit.quest).steps;
  const atStep = (state) => (state.story?.active ?? []).some((entry) => entry.quest === summit.quest && steps[entry.step]?.id === summit.step);
  const { at, mark } = summit;
  try {
    await climber.signIn();
    // The quest banner lets taps through to the world, except on its speaker, so the tap waits until it has gone.
    await until(climber.page, (s) => s.questToast === null && settledOn(s, climber.tile) && atStep(s), `${climber.label}: standing below ${mark} at its step`, 15_000);
    await nextFrames(climber.page);
    const [spot, below] = await tilesToScreen(climber.page, [at, { x: at.x, y: at.y + 1 }]);
    const barBottom = await climber.page.locator('.hud').evaluate((bar) => bar.getBoundingClientRect().bottom);
    const hit = await climber.page.evaluate(({ x, y }) => {
      const found = document.elementFromPoint(x, y);
      return found?.matches('#world canvas') ? 'the world' : `${found?.tagName.toLowerCase()}.${found?.className}`;
    }, spot);
    await climber.shot('11-below-the-summit');
    const where = `${mark} at ${at.x},${at.y} is drawn at ${Math.round(spot.x)},${Math.round(spot.y)}`;
    expect(spot.y - (below.y - spot.y) / 2 >= barBottom, `${climber.label}: ${where}, its top under the top bar, which reaches ${Math.round(barBottom)}`);
    // A tap that misses the world would open a screen instead, so the check stops before it.
    if (hit !== 'the world') throw new Error(`${climber.label}: ${where}, where a tap hits ${hit}, not the world`);
    await climber.page.touchscreen.tap(spot.x, spot.y);
    await until(climber.page, (s) => settledOn(s, at) && !atStep(s), `${climber.label}: on ${mark}, with ${summit.quest} past its step ${summit.step}`, 15_000);
    await climber.fits(`on ${mark}`);
    await climber.shot('12-on-the-summit');
    notes.push(`${where}, clear of the top bar ending at ${Math.round(barBottom)}; one tap there walked up and did ${summit.quest} step ${summit.step}`);
  } catch (error) {
    problems.push(error.message.split('\n')[0]);
  } finally {
    await climber.close();
  }
  results.push({ label: `${chosen.name} ${spec.where}-${spec.language} taps ${mark}`, ok: problems.length === 0, problems, notes, screenshots, durationMs: Math.round(performance.now() - started) });
}

try {
  const browser = await chosen.type.launch(chosen.options);
  try {
    const started = performance.now();
    await checkGlide(browser);
    results.at(-1).durationMs = Math.round(performance.now() - started);
    await inTurn(CLIMBERS, (spec) => climbToSummit(browser, spec));
  } finally {
    await browser.close();
  }
} finally {
  await gameServer.gracefullyShutdown(false);
  services.close();
  const serverProblems = lines.filter((line) => line.level === 'error').map((line) => `server error log: ${line.msg}`);
  if (lines.filter((line) => line.msg === 'glide landed').length < 3) serverProblems.push('the server landed fewer than three glides');
  results.push({ label: 'server', ok: serverProblems.length === 0, problems: serverProblems, screenshots: [] });
  writeFileSync(join(out, 'logs', `glide-check-${chosen.name}-server.log`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  rmSync(dataDir, { recursive: true, force: true });
}

writeFileSync(join(out, 'logs', `glide-check-${chosen.name}.json`), `${JSON.stringify(results, null, 2)}\n`);
for (const result of results) {
  const took = result.durationMs === undefined ? '' : ` ${(result.durationMs / 1000).toFixed(1)}s`;
  console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.label}${took}`);
  for (const problem of result.problems) console.log(`       - ${problem}`);
  for (const note of result.notes ?? []) console.log(`       note: ${note}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(failed ? `\nglide-check: ${failed} run(s) failed` : `\nglide-check: all ${results.length} runs passed`);
process.exit(failed ? 1 : 0);
