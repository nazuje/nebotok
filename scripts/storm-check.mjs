// Level 4 storm check: a storm event (docs/design.md, "Storm events") in the real client
// (apps/game/src/storm-event.ts) against the real server, in headless, muted Chromium or WebKit. The
// server runs in this process, from the built game, with storms.json's numbers made small: four wisps
// that never drift, the fourth a gust, and a calm target that needs all four. Two players, a phone
// and a tablet in the two languages (crossed between the browsers), stand on the post island six
// tiles apart, both with Bavko's storm hint. First a storm comes to another island: both see the
// banner with the island's picture, the phone taps "Show the way" and the camera looks at the glide
// spot there, the tablet hides the banner; the server's clock moves on until that storm drifts away.
// Then a storm comes to the post island: both see the dark sky, the wisps and the calm meter. The
// phone walks beside the gust and taps it, and is told it needs a second courier; the tablet comes
// beside it too and the gust pops for both. The phone pops a plain wisp with a tap from beside it,
// the tablet walks into the rest, and the storm is pushed back: both see the rainbow and the reward
// card, and both saves hold the reward. The phone has "Read to me" on, with every clip answered
// silently: it asks for the banner's island name and line, the arrival with the gust rule, "needs
// two" for the gust tapped alone and the reward's thanks; the tablet, with it off, asks for none.
// Fails on any console error, failed or outside request, small touch target or sideways scrolling;
// only a clip the page cut off while it loaded, for the next line, may fail.
//   node scripts/storm-check.mjs --browser chromium|webkit [--out <dir>]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createGameServer } from '../apps/server/src/app.ts';
import { readConfig } from '../apps/server/src/config.ts';
import { createLog } from '../apps/server/src/log.ts';
import { createServices } from '../apps/server/src/services.ts';
import { STORM_AFTER_MS } from '../apps/server/src/storms.ts';
import { PLAYER_SPAWN, createSave, defaultSettings, emptyProgress, glidesTo, isWalkable, newCreature, shrineAt } from '../packages/core/src/index.ts';
import { BROWSERS, DEVICES, animationsSettled, cameraStill, nextFrames, presetLanguage, readState, reportCspViolations, screenshot, selfIn, settledOn, tappable, tilesToScreen, until, walkByTaps, watch } from './lib/game-page.mjs';
import { inTurn, poll, sleep } from './lib/in-turn.mjs';
import { ROOT, freePort } from './lib/server-process.mjs';
import { runTag, stormName } from './lib/test-players.mjs';
import { clipFor, silenceClips } from './lib/voice-check.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, browser: { type: 'string' } } });
const chosen = BROWSERS.find((browser) => browser.name === values.browser);
if (!chosen) {
  console.error(`storm-check: --browser must be one of ${BROWSERS.map((browser) => browser.name).join(', ')}, got "${values.browser}"`);
  process.exit(2);
}
if (!existsSync(join(ROOT, 'apps/game/dist/index.html'))) {
  console.error('storm-check: apps/game/dist is missing. Run: npm run build');
  process.exit(1);
}
const out = values.out ?? join(ROOT, '.proof', 'storm-check');
const shots = join(out, 'screenshots');
mkdirSync(shots, { recursive: true });
mkdirSync(join(out, 'logs'), { recursive: true });

const STRINGS = JSON.parse(readFileSync(join(ROOT, 'content/strings.json'), 'utf8'));
const MIN_TARGET_PX = 48;
const TAG = runTag();
/** Six tiles apart, so no wisp starts beside both couriers and pops as a gust before anyone moves. */
const APART = 6;

/** The phone leads; the tablet helps. Languages cross between the browsers. */
const PLAYERS = {
  chromium: [
    { role: 'lead', where: 'iphone-portrait', language: 'en' },
    { role: 'helper', where: 'ipad-landscape', language: 'sl' },
  ],
  webkit: [
    { role: 'lead', where: 'iphone-portrait', language: 'sl' },
    { role: 'helper', where: 'ipad-landscape', language: 'en' },
  ],
}[chosen.name];

const lines = [];
const clock = { offset: 0 };
const dataDir = mkdtempSync(join(tmpdir(), 'nebotok-storm-check-'));
const config = readConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, ARENA_BATTLES: 'off', LOG_LEVEL: 'info' });
const log = createLog('info', (line) => lines.push(JSON.parse(line)));
const services = createServices(config, () => Date.now() + clock.offset, log);
const real = services.world;
const home = { ...real.map, encounterAreas: [] };
/** Four wisps that stay put, the fourth a gust while both couriers are there, and a target of all four for two. */
const storms = {
  ...real.storms,
  everyMinutes: { min: 240, max: 240 },
  wisps: { count: 4, gustEvery: 4, driftMs: 60_000, reach: 4 },
  calm: { wisp: 1, gust: 2, targets: [5, 5] },
};
const world = { ...real, map: home, maps: new Map([...real.maps, [home.id, home]]), storms };
const gameServer = createGameServer(config, log, { ...services, world });
const port = await freePort();
await gameServer.listen(port, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const allowedHost = new URL(base).host;
const results = [];

const homeIsland = real.islands.find((island) => island.map === home.id);
const away = real.islands.find((island) => island.map !== home.id && glidesTo(home, island.id).length > 0);
if (!away) throw new Error('storm-check: no glide spot on the start map reaches another island');
const free = (tile) => isWalkable(home, tile) && shrineAt(home, tile) === null && !Object.values(home.npcs).some((npc) => npc.x === tile.x && npc.y === tile.y) && !Object.values(home.glides).some((glide) => glide.x === tile.x && glide.y === tile.y);
const spawn = home.spawns[PLAYER_SPAWN];
const helperTile = [APART, -APART, 0].flatMap((dx) => [0, 1, -1, 2, -2].map((dy) => ({ x: spawn.x + dx, y: spawn.y + dy }))).find((tile) => free(tile) && Math.abs(tile.x - spawn.x) + Math.abs(tile.y - spawn.y) >= APART - 1);
if (!helperTile) throw new Error('storm-check: nowhere for the helper to stand');
const flags = [real.storms.unlockFlag, ...(away.unlockFlag === null ? [] : [away.unlockFlag])];

/** A player of `spec` with Bavko's storm hint, standing on its tile with a creature, saved in this server's database; the lead has "Read to me" on. */
async function preparePlayer(spec) {
  const name = stormName(chosen.name, spec.where, spec.language, TAG);
  const made = await services.profiles.create({ name, avatar: spec.role === 'lead' ? 'green' : 'purple' });
  if (!made.ok) throw new Error(`storm-check: making ${name}: ${made.error}`);
  const at = spec.role === 'lead' ? spawn : helperTile;
  const position = { map: home.id, x: at.x, y: at.y, facing: 'down' };
  const progress = { ...emptyProgress(), team: [newCreature('glowbun', 5, real.battle)], story: { ...emptyProgress().story, flags } };
  services.progress.save(made.value.id, createSave({ settings: { ...defaultSettings(), readToMe: spec.role === 'lead' }, name, language: spec.language, createdAt: new Date().toISOString(), position, ...progress }));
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

/** One player's page on its device and language, with what it found wrong, its screenshots and the clips it asked for. */
async function openPlayer(browser, spec, problems, screenshots) {
  const player = await preparePlayer(spec);
  const device = DEVICES.find((each) => each.name === spec.where);
  const context = await browser.newContext({ ...device.descriptor, serviceWorkers: 'block' });
  const asked = await silenceClips(context);
  await context.addInitScript(presetLanguage, spec.language);
  await context.addInitScript(reportCspViolations);
  const page = await context.newPage();
  const label = `${chosen.name}-${spec.where}-${spec.language}`;
  watch(context, page, problems, { allowedHost, mayCancel: (url) => url.pathname.startsWith('/voice/') });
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
    await until(page, (s) => s.screen === 'world' && s.connection === 'connected' && s.map === home.id && s.progress !== null && s.story !== null, `${label}: the world`);
  };
  return { ...player, spec, label, page, shot, fits, signIn, asked, close: () => context.close() };
}

const say = (id, language) => STRINGS[id][language];
const heard = (state, id) => state.sounds.played.some((each) => each.id === id);

/**
 * Waits for `player`'s page to ask for the narrator's clip of each of `words`, in order, after its
 * first `from` asks; a problem if it does not. Headless WebKit on a Mac never ends the silenced
 * empty clip (on Linux it does), so there only the first of `words` is sure to be asked for and checked.
 */
async function readAloud(player, from, words, where, expect) {
  const clips = (chosen.name === 'webkit' ? words.slice(0, 1) : words).map((line) => clipFor(player.spec.language, null, line));
  const inOrder = () => {
    const after = player.asked.slice(from);
    let at = 0;
    for (const clip of clips) {
      const found = clip === null ? -1 : after.indexOf(clip, at);
      if (found < 0) return false;
      at = found + 1;
    }
    return true;
  };
  const ok = await poll(inOrder, { deadline: Date.now() + 10_000 });
  expect(ok, `${player.label} ${where}: "Read to me" asked for ${JSON.stringify(player.asked.slice(from))}, not ${JSON.stringify(clips)} for ${JSON.stringify(words)}`);
}

/** Asks for a storm over `island` as scripts/admin.sh does, again while the last one is still clearing, until the room starts it. */
async function askStorm(island) {
  const started = await poll(
    async () => {
      const from = lines.length;
      const answer = () => lines.slice(from).find((line) => line.msg === 'storm requested' && line.island === island)?.answer;
      services.stormRequests.request(island, services.now());
      await poll(() => answer() !== undefined, { deadline: Date.now() + 5_000 });
      return answer() === 'started';
    },
    { deadline: Date.now() + 20_000, intervalMs: 250 },
  );
  if (!started) throw new Error(`the room did not start a storm over ${island}: ${JSON.stringify(lines.filter((line) => line.msg === 'storm requested'))}`);
}

/**
 * Free tiles beside `tile`, diagonals too, with no wisp and no other courier on them in `state`,
 * nearest its own courier first. A tap on another courier opens its player card instead of walking.
 */
function beside(tile, state) {
  const from = selfIn(state);
  const taken = [...state.stormEvent.wisps, ...state.players.filter((player) => !player.self)];
  return [[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]]
    .map(([dx, dy]) => ({ x: tile.x + dx, y: tile.y + dy }))
    .filter((each) => free(each) && !taken.some((other) => other.x === each.x && other.y === each.y))
    .toSorted((a, b) => Math.abs(a.x - from.x) + Math.abs(a.y - from.y) - (Math.abs(b.x - from.x) + Math.abs(b.y - from.y)));
}

/** Taps the wisp `id` on `player`'s screen: from beside it the page sends `storm.pop`, from farther it walks into it. Waits for it to pop. */
async function tapWisp(player, id, notes) {
  const state = await until(player.page, (s) => settledOn(s), `${player.label}: standing still before tapping wisp ${id}`);
  await cameraStill(player.page);
  const wisp = state.stormEvent.wisps.find((each) => each.id === id);
  if (!wisp) return;
  let [spot] = await tilesToScreen(player.page, [wisp]);
  if (!tappable(player.page, spot)) {
    const near = beside(wisp, state)[0];
    if (!near) throw new Error(`${player.label}: nowhere to stand beside wisp ${id}`);
    await walkByTaps(player.page, world, near, { notes });
    [spot] = await tilesToScreen(player.page, [wisp]);
  }
  await player.page.touchscreen.tap(spot.x, spot.y);
  await until(player.page, (s) => !s.stormEvent.wisps.some((each) => each.id === id), `${player.label}: wisp ${id} to pop`, 15_000);
}

async function checkStorm(browser) {
  const problems = [];
  const notes = [];
  const screenshots = [];
  const expect = (ok, message) => {
    if (!ok) problems.push(message);
  };
  const [lead, helper] = await inTurn(PLAYERS, (spec) => openPlayer(browser, spec, problems, screenshots));
  const both = [lead, helper];
  try {
    await lead.signIn();
    await helper.signIn();

    // A storm over another island: a banner with its picture, the way there, and a button to hide it.
    const beforeBanner = lead.asked.length;
    await askStorm(away.id);
    await inTurn(both, async (player) => {
      const state = await until(player.page, (s) => s.stormEvent.shown === 'elsewhere' && s.stormEvent.panel, `${player.label}: the banner for ${away.id}`, 10_000);
      await player.page.locator('#storm-event .storm-event-card').waitFor({ timeout: 5_000 });
      expect(state.stormEvent.island === away.id, `${player.label}: the banner is for ${state.stormEvent.island}`);
      expect(state.stormEvent.way !== null, `${player.label}: the banner shows no way to ${away.id}`);
      const words = await player.page.locator('#storm-event .storm-event-line').textContent();
      expect(words?.includes(away.name[player.spec.language]), `${player.label}: the banner says "${words}", not naming ${away.id}`);
      expect((await player.page.locator(`#storm-event [data-picture="pictures/${away.picture}"]`).count()) === 1, `${player.label}: the banner shows no picture of ${away.id}`);
      expect((await player.page.locator('#storm-event [data-picture="pictures/storm-cloud"]').count()) === 1, `${player.label}: the banner shows no storm cloud`);
      expect(heard(state, 'world.storm.far'), `${player.label}: the banner played no world.storm.far`);
      await player.fits('the storm banner');
      await player.shot(`1-banner-${away.id}`);
    });
    await readAloud(lead, beforeBanner, [away.name[lead.spec.language], say('stormEvent.goHelp', lead.spec.language)], 'the banner', expect);
    const banner = await readState(lead.page);
    await lead.page.locator('#storm-event .storm-event-way').tap();
    const looked = await until(lead.page, (s) => s.looking !== null, `${lead.label}: the camera to look at the glide spot`, 5_000);
    expect(JSON.stringify(looked.looking) === JSON.stringify(banner.stormEvent.way), `${lead.label}: "Show the way" looked at ${JSON.stringify(looked.looking)}, not ${JSON.stringify(banner.stormEvent.way)}`);
    await sleep(900);
    await lead.shot('1-banner-way');
    await helper.page.locator('#storm-event .storm-event-close').tap();
    await until(helper.page, (s) => s.stormEvent.shown === 'elsewhere' && !s.stormEvent.panel, `${helper.label}: the banner hidden`, 5_000);
    notes.push(`a storm over ${away.id} showed its banner on ${homeIsland.id}; "Show the way" looked at its glide spot and the banner hid`);

    // That storm drifts away unseen, with no penalty: the banner goes, and the sky clears after its ending.
    clock.offset += storms.lastsSeconds * 1_000 + 1_000;
    await inTurn(both, (player) => until(player.page, (s) => s.stormEvent.shown === 'none' && !s.stormEvent.panel, `${player.label}: the banner gone once ${away.id}'s storm drifted`, 10_000));
    expect(lines.some((line) => line.msg === 'storm ended' && line.island === away.id && line.end === 'drifted'), `the storm over ${away.id} did not drift away`);
    clock.offset += STORM_AFTER_MS;
    await until(lead.page, (s) => s.looking === null, `${lead.label}: the camera back on the courier`, 10_000);

    // A storm over the post island: the dark sky, four wisps with one gust, and the calm meter.
    const beforeArrival = lead.asked.length;
    await askStorm(homeIsland.id);
    await inTurn(both, async (player) => {
      const state = await until(player.page, (s) => s.stormEvent.shown === 'here' && s.stormEvent.sky.dark && s.stormEvent.sky.wisps === 4, `${player.label}: the storm over ${homeIsland.id}`, 10_000);
      expect(state.stormEvent.target === 5 && state.stormEvent.calm === 0, `${player.label}: the meter starts at ${state.stormEvent.calm} / ${state.stormEvent.target}`);
      expect(state.stormEvent.wisps.filter((wisp) => wisp.gust).length === 1, `${player.label}: ${state.stormEvent.wisps.filter((wisp) => wisp.gust).length} gusts, not one`);
      expect(heard(state, 'world.storm.arrive'), `${player.label}: the storm played no world.storm.arrive`);
      await player.shot('2-storm-arrives');
    });
    await readAloud(lead, beforeArrival, ['stormEvent.here', 'stormEvent.gust'].map((id) => say(id, lead.spec.language)), 'the storm arriving with a gust', expect);
    await sleep(900);
    await inTurn(both, async (player) => {
      await player.page.locator('#storm-event .storm-meter-bar').waitFor({ timeout: 5_000 });
      const meter = await player.page.locator('#storm-event .storm-event-line').first().textContent();
      expect(meter?.includes(say('stormEvent.here', player.spec.language)) && !/\d/.test(meter), `${player.label}: the meter says "${meter}"`);
      expect((await player.page.locator('#storm-event .storm-event-gust').count()) === 1, `${player.label}: the meter says nothing about the gust`);
      await player.fits('the calm meter');
      await player.shot('3-wisps-meter');
    });

    // The gust: alone beside it the lead is told it needs another courier; with the helper beside it too it pops for both.
    const start = await readState(lead.page);
    const gust = start.stormEvent.wisps.find((wisp) => wisp.gust);
    const leadSpot = beside(gust, start)[0];
    if (!leadSpot) throw new Error(`nowhere to stand beside the gust at ${gust.x},${gust.y}`);
    await walkByTaps(lead.page, world, leadSpot, { notes });
    expect((await readState(lead.page)).stormEvent.wisps.some((wisp) => wisp.id === gust.id), `${lead.label}: the gust popped before the helper came`);
    const [gustSpot] = await tilesToScreen(lead.page, [gust]);
    const beforeGust = lead.asked.length;
    await lead.page.touchscreen.tap(gustSpot.x, gustSpot.y);
    const told = await until(lead.page, (s) => s.toast === 'stormEvent.needTwo', `${lead.label}: told the gust needs two`, 5_000);
    expect(told.stormEvent.wisps.some((wisp) => wisp.id === gust.id), `${lead.label}: the gust popped for one courier`);
    expect(told.toastPicture === 'pictures/storm-gust', `${lead.label}: the needs-two toast shows ${told.toastPicture}, not the gust`);
    await readAloud(lead, beforeGust, [say('stormEvent.needTwo', lead.spec.language)], 'the gust tapped alone', expect);
    await lead.shot('4-gust-needs-two');
    const now = await readState(helper.page);
    const helperSpot = beside(gust, now).find((tile) => !(tile.x === leadSpot.x && tile.y === leadSpot.y));
    if (!helperSpot) throw new Error(`nowhere for the helper beside the gust at ${gust.x},${gust.y}`);
    await walkByTaps(helper.page, world, helperSpot, { notes });
    await inTurn(both, (player) => until(player.page, (s) => !s.stormEvent.wisps.some((wisp) => wisp.id === gust.id), `${player.label}: the gust to pop for two`, 10_000));
    const afterGust = await readState(lead.page);
    expect(afterGust.stormEvent.helpers === 2, `${lead.label}: ${afterGust.stormEvent.helpers} helpers after the gust`);
    expect(heard(afterGust, 'world.storm.gust'), `${lead.label}: the gust played no world.storm.gust`);
    await inTurn(both, (player) => player.shot('5-two-at-gust'));
    notes.push('the gust refused one courier and popped for two');

    // The plain wisps: the lead taps one from beside it, the helper walks into the rest; the last one calms the storm.
    const beforeEnd = lead.asked.length;
    const first = afterGust.stormEvent.wisps.find((wisp) => !wisp.gust);
    if (first) {
      const near = beside(first, afterGust)[0];
      if (near) await walkByTaps(lead.page, world, near, { notes });
      await tapWisp(lead, first.id, notes);
    }
    const rest = (await readState(helper.page)).stormEvent.wisps;
    await inTurn(rest, (wisp) => tapWisp(helper, wisp.id, notes));

    // Pushed back: the rainbow, the reward card on both, and the reward in both saves.
    await inTurn(both, async (player) => {
      const state = await until(player.page, (s) => s.stormEvent.shown === 'calmed' && s.stormEvent.sky.ending === 'rainbow' && s.stormEvent.rewards === 1 && s.questToast?.change === 'good', `${player.label}: the rainbow and the reward`, 15_000);
      expect(state.questToast.lines[0] === say('stormEvent.thanks', player.spec.language), `${player.label}: the reward card says ${JSON.stringify(state.questToast.lines)}`);
      expect(state.stormEvent.ended?.end === 'calmed' && state.stormEvent.ended.helped === true, `${player.label}: storm.ended was ${JSON.stringify(state.stormEvent.ended)}`);
      expect(heard(state, 'world.storm.calmed'), `${player.label}: the rainbow played no world.storm.calmed`);
      expect(!state.stormEvent.sky.dark && state.stormEvent.sky.wisps === 0, `${player.label}: the sky is still dark or has wisps after the storm`);
      await player.fits('the rainbow and the reward');
      await animationsSettled(player.page);
      // The rainbow fades in on the canvas, which the page's animations do not cover.
      await sleep(1_000);
      await player.shot('6-rainbow-reward');
      const gift = storms.rewards.items[0];
      const saved = services.progress.load(player.id)?.data.inventory.find((entry) => entry.item === gift.item)?.count ?? 0;
      expect(saved >= gift.count, `${player.label}: the save holds ${saved} ${gift.item}`);
    });
    notes.push('the storm was pushed back by two couriers: both saw the rainbow and the reward card, and both saves hold the reward');
    await readAloud(lead, beforeEnd, [say('stormEvent.thanks', lead.spec.language)], 'the reward card', expect);
    expect(helper.asked.length === 0, `${helper.label}: with "Read to me" off the storm asked for ${JSON.stringify(helper.asked)}`);
    notes.push(`with "Read to me" on, ${lead.label} asked for ${new Set(lead.asked).size} different storm clips; ${helper.label}, with it off, for none`);
  } catch (error) {
    problems.push(error.message.split('\n')[0]);
  } finally {
    await lead.close();
    await helper.close();
  }
  results.push({ label: `${chosen.name} ${PLAYERS.map((spec) => `${spec.where}-${spec.language}`).join(' with ')}`, ok: problems.length === 0, problems, notes, screenshots });
}

try {
  const browser = await chosen.type.launch(chosen.options);
  try {
    const started = performance.now();
    await checkStorm(browser);
    results.at(-1).durationMs = Math.round(performance.now() - started);
  } finally {
    await browser.close();
  }
} finally {
  await gameServer.gracefullyShutdown(false);
  services.close();
  const serverProblems = lines.filter((line) => line.level === 'error').map((line) => `server error log: ${line.msg}`);
  if (lines.filter((line) => line.msg === 'storm reward given').length < 2) serverProblems.push('the server gave fewer than two storm rewards');
  results.push({ label: 'server', ok: serverProblems.length === 0, problems: serverProblems, screenshots: [] });
  writeFileSync(join(out, 'logs', `storm-check-${chosen.name}-server.log`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  rmSync(dataDir, { recursive: true, force: true });
}

writeFileSync(join(out, 'logs', `storm-check-${chosen.name}.json`), `${JSON.stringify(results, null, 2)}\n`);
for (const result of results) {
  const took = result.durationMs === undefined ? '' : ` ${(result.durationMs / 1000).toFixed(1)}s`;
  console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.label}${took}`);
  for (const problem of result.problems) console.log(`       - ${problem}`);
  for (const note of result.notes ?? []) console.log(`       note: ${note}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(failed ? `\nstorm-check: ${failed} run(s) failed` : `\nstorm-check: all ${results.length} runs passed`);
process.exit(failed ? 1 : 0);
