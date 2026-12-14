// Level 4 glide check: gliding between islands in the real client (apps/game/src/glides.ts) against
// the real server, in headless, muted Chromium or WebKit. The server runs in this process, from the
// built game. Two players, a phone and a tablet in the two languages (crossed between the browsers),
// stand on the post island from prepared saves: the phone beside the glide spot, with the story flag
// that opens the first island it reaches, the tablet a few tiles off. The phone taps the glide spot
// and sees the glide card with a picture button for each island it reaches, only that one open, taps
// it, sees the gliding card, and lands on its landing, where the map drawn is that island and the
// tablet's courier is gone. The tablet sees the phone's courier vanish
// as it takes off and stay gone. Then the phone glides back, lands beside the glide spot it left, and
// the tablet sees it again. Each step checks the test hook and the server's saves. Fails on any
// console error, failed or outside request, small touch target or sideways scrolling.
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
import { BROWSERS, DEVICES, nextFrames, presetLanguage, readState, reportCspViolations, screenshot, tappable, tilesToScreen, until, watch } from './lib/game-page.mjs';
import { inTurn, sleep } from './lib/in-turn.mjs';
import { ROOT, freePort } from './lib/server-process.mjs';
import { glideName, runTag } from './lib/test-players.mjs';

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
/** The flyer has the story flag that opens the island it glides to, and no other. */
const flyerFlags = away.unlockFlag === null ? [] : [away.unlockFlag];
const cardIslands = home.glides[outward].reaches.map((id) => ({ id, open: islandOpen(world.islands.find((island) => island.id === id), flyerFlags) }));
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

/** A player of `spec` standing on its tile with a creature, saved in this server's database. */
async function preparePlayer(spec) {
  const name = glideName(chosen.name, spec.where, spec.language, TAG);
  const made = await services.profiles.create({ name, avatar: spec.role === 'flyer' ? 'green' : 'purple' });
  if (!made.ok) throw new Error(`glide-check: making ${name}: ${made.error}`);
  const at = spec.role === 'flyer' ? besideGlide : stayerTile;
  const position = { map: home.id, x: at.x, y: at.y, facing: 'down' };
  const flags = spec.role === 'flyer' ? flyerFlags : [];
  const progress = { ...emptyProgress(), team: [newCreature('glowbun', 5, world.battle)], story: { ...emptyProgress().story, flags } };
  services.progress.save(made.value.id, createSave({ settings: defaultSettings(), name, language: spec.language, createdAt: new Date().toISOString(), position, ...progress }));
  return { id: made.value.id, name, tile: at };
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
    await until(page, (s) => s.screen === 'world' && s.connection === 'connected' && s.map === home.id && s.progress !== null, `${label}: the world`);
  };
  const tap = (selector) => page.locator(selector).first().tap({ timeout: 5_000 });
  return { ...player, spec, label, page, shot, fits, signIn, tap, close: () => context.close() };
}

const say = (id, language) => STRINGS[id][language];

/** Taps the glide spot `glide` on the map the flyer stands on: its card opens with the islands it reaches. */
async function openGlide(flyer, map, glide, expect) {
  const [spot] = await tilesToScreen(flyer.page, [map.glides[glide]]);
  if (!tappable(flyer.page, spot)) throw new Error(`${flyer.label}: the glide spot ${glide} at ${JSON.stringify(spot)} is under the interface, not tappable`);
  await flyer.page.touchscreen.tap(spot.x, spot.y);
  const state = await until(flyer.page, (s) => s.glide?.kind === 'pick' && s.screen === 'glide', `${flyer.label}: the glide card of ${glide}`, 10_000);
  await flyer.page.locator('#glide .glide-island').first().waitFor({ timeout: 5_000 });
  expect(state.glide.from === glide, `${flyer.label}: the glide card is for ${state.glide.from}, not ${glide}`);
  return state;
}

/** The flyer taps the island `island` on the open glide card, glides, and lands on `map` at `landing`; `watcher`, if given, sees the courier vanish as it takes off. */
async function glideTo(flyer, island, map, landing, expect, { shoot, watcher = null }) {
  const button = flyer.page.locator(`#glide .glide-island[data-island="${island.id}"]`);
  // The card is drawn on the frame after the test hook shows it.
  await button.waitFor({ timeout: 5_000 }).catch(() => {});
  expect((await button.count()) === 1 && !(await button.isDisabled()), `${flyer.label}: the glide card has no open button for ${island.id}`);
  expect((await button.locator(`[data-picture="pictures/${island.picture}"]`).count()) === 1, `${flyer.label}: the ${island.id} button shows no picture ${island.picture}`);
  expect((await button.getAttribute('aria-label'))?.includes(island.name[flyer.spec.language]) || (await button.textContent())?.includes(island.name[flyer.spec.language]), `${flyer.label}: the ${island.id} button does not name it`);
  await button.tap();
  // Mid-glide the courier is on no map, so the test hook is not `ready`.
  const flying = await until(flyer.page, (s) => s.glide?.kind === 'gliding', `${flyer.label}: the gliding card`, 5_000, { ready: false });
  expect((await flyer.page.locator('#glide .duel-line').textContent())?.includes(say('glide.gliding', flyer.spec.language)), `${flyer.label}: the gliding card does not say glide.gliding`);
  expect(flying.players.length === 0, `${flyer.label}: ${flying.players.length} couriers shown while gliding`);
  if (watcher) {
    await until(watcher.page, (s) => !s.players.some((each) => each.name === flyer.name), `${watcher.label}: ${flyer.name} gone while gliding`, 2_000);
    if (shoot) await watcher.shot(`2-other-gliding`);
  }
  if (shoot) {
    await flyer.fits('the gliding card');
    await flyer.shot(`2-gliding-to-${island.id}`);
  }
  const landed = await until(flyer.page, (s) => s.glide === null && s.screen === 'world' && s.map === map.id && s.players.some((each) => each.self), `${flyer.label}: the landing on ${map.id}`, 15_000);
  const me = landed.players.find((each) => each.self);
  expect(Math.abs(me.x - landing.x) + Math.abs(me.y - landing.y) <= 2, `${flyer.label}: landed at ${me.x},${me.y}, not by the landing ${landing.x},${landing.y}`);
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

    // The glide card: a picture button for each island the spot reaches, and a close button.
    const card = await openGlide(flyer, home, outward, expect);
    expect(JSON.stringify(card.glide.islands) === JSON.stringify(cardIslands), `${flyer.label}: the glide card offers ${JSON.stringify(card.glide.islands)}`);
    expect((await flyer.page.locator('#glide .duel-title').textContent()) === say('glide.title', flyer.spec.language), `${flyer.label}: the glide card is not titled glide.title`);
    expect((await flyer.page.locator('#glide .glide-close [data-picture="pictures/cross"]').count()) === 1, `${flyer.label}: the glide card has no close button with its cross`);
    await flyer.fits('the glide card');
    await flyer.shot('1-glide-card');
    // Close, then open again: closing sends nothing.
    await flyer.tap('#glide .glide-close');
    await until(flyer.page, (s) => s.glide === null && s.screen === 'world', `${flyer.label}: the glide card closed`, 5_000);
    await flyer.page.locator('#glide').waitFor({ state: 'hidden', timeout: 5_000 });
    await openGlide(flyer, home, outward, expect);

    // Off to the other island: the tablet sees the courier vanish, and it stays gone.
    const there = await glideTo(flyer, away, awayMap, awayMap.landings[outward] ?? awayMap.spawns[PLAYER_SPAWN], expect, { shoot: true, watcher: stayer });
    expect(!sees(await readState(stayer.page)), `${stayer.label}: still sees ${flyer.name} after it landed on ${away.id}`);
    expect(there.players.length === 1, `${flyer.label}: sees ${there.players.length - 1} other couriers on ${away.id}`);
    await stayer.shot('3-other-gone');
    await flyer.fits(`the world on ${away.id}`);
    await flyer.shot(`4-on-${away.id}`);
    const saved = services.progress.load(flyer.id)?.data.position;
    expect(saved?.map === away.map, `${flyer.label}: saved on ${saved?.map}, not ${away.map}`);
    notes.push(`glided to ${away.id} and was saved there; the other courier vanished from the tablet`);

    // And back: the tablet sees the courier again beside the glide spot it left.
    await openGlide(flyer, awayMap, homeward, expect);
    await flyer.shot(`5-glide-card-on-${away.id}`);
    await glideTo(flyer, homeIsland, home, home.landings[homeward] ?? spawn, expect, { shoot: false });
    // Drawn with its name tag, not only in the test hook: a slow headless WebKit draws a frame later.
    await until(stayer.page, (s) => sees(s) && s.tags.some((tag) => tag.name === flyer.name), `${stayer.label}: ${flyer.name} back on the post island`, 10_000);
    // Headless WebKit can paint the courier a moment after its page has it.
    await sleep(800);
    await stayer.shot('6-other-back');
    await flyer.shot('6-back-home');
    notes.push('glided back home, where the tablet saw the courier again');
  } catch (error) {
    problems.push(error.message.split('\n')[0]);
  } finally {
    await flyer.close();
    await stayer.close();
  }
  results.push({ label: `${chosen.name} ${PLAYERS.map((spec) => `${spec.where}-${spec.language}`).join(' with ')}`, ok: problems.length === 0, problems, notes, screenshots });
}

try {
  const browser = await chosen.type.launch(chosen.options);
  try {
    const started = performance.now();
    await checkGlide(browser);
    results.at(-1).durationMs = Math.round(performance.now() - started);
  } finally {
    await browser.close();
  }
} finally {
  await gameServer.gracefullyShutdown(false);
  services.close();
  const serverProblems = lines.filter((line) => line.level === 'error').map((line) => `server error log: ${line.msg}`);
  if (lines.filter((line) => line.msg === 'glide landed').length < 2) serverProblems.push('the server landed fewer than two glides');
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
