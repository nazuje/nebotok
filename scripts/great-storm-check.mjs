// Level 4 great storm check: the great storm (docs/design.md, "The great storm") in the real client
// (apps/game/src/great-storm.ts) against the real server, in headless, muted Chromium or WebKit. The
// server runs in this process, from the built game, with great-storm.json's numbers made small: three
// wisps that never drift and no gusts, a stage mark of four, a shrine light worth one, and an eye
// whose together burst alone fills the meter for two couriers. Its clock can jump, so the eye's lit
// spots move when the check says. Two players, a phone and a tablet in the two languages (crossed
// between the browsers), have seen Oblakojed's face: the phone, with "Read to me" on, stands on the
// post island, the tablet a few tiles from Vetrnica's shrine. The great storm comes to the post
// island: the phone sees the dark sky, Oblakojed and the stage's meter; the tablet sees the banner
// with Oblakojed and the island, taps "Walk to the shrine" and lights it, and the phone sees the beam
// arrive. A third page, a courier still in chapter 1, comes to the post island and sees only the
// nameless swirl, then leaves. The phone pops wisps until the eye opens and the compass and an arrow
// point at the lit spot. The tablet glides over; the spots move to two, both walk onto one, where the
// lower session id keeps it and the other's compass and arrow turn to the other spot; it walks there, and
// as Oblakojed looks away the together burst calms the storm: both see the calm cloud, the rainbow
// and the reward card, and both saves hold the reward. Then a second great storm comes and drifts
// away unhelped: the phone sees the sleepy cloud float off. The phone asks for the arrival, the eye,
// the thanks and the drifting lines; the others, with "Read to me" off, ask for none.
// Fails on any console error, failed or outside request, small touch target or sideways scrolling;
// only a clip the page cut off while it loaded, for the next line, may fail.
//   node scripts/great-storm-check.mjs --browser chromium|webkit [--out <dir>]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createGameServer } from '../apps/server/src/app.ts';
import { readConfig } from '../apps/server/src/config.ts';
import { createLog } from '../apps/server/src/log.ts';
import { createServices } from '../apps/server/src/services.ts';
import { GREAT_AFTER_MS, createSave, defaultSettings, emptyProgress, isWalkable, newCreature, shrineAt } from '../packages/core/src/index.ts';
import { BROWSERS, DEVICES, animationsSettled, cameraStill, nextFrames, presetLanguage, readState, reportCspViolations, screenshot, selfIn, settledOn, tappable, tilesToScreen, until, walkByTaps, watch } from './lib/game-page.mjs';
import { inTurn, poll, sleep } from './lib/in-turn.mjs';
import { ROOT, freePort } from './lib/server-process.mjs';
import { runTag, stormName } from './lib/test-players.mjs';
import { clipFor, silenceClips } from './lib/voice-check.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, browser: { type: 'string' } } });
const chosen = BROWSERS.find((browser) => browser.name === values.browser);
if (!chosen) {
  console.error(`great-storm-check: --browser must be one of ${BROWSERS.map((browser) => browser.name).join(', ')}, got "${values.browser}"`);
  process.exit(2);
}
if (!existsSync(join(ROOT, 'apps/game/dist/index.html'))) {
  console.error('great-storm-check: apps/game/dist is missing. Run: npm run build');
  process.exit(1);
}
const out = values.out ?? join(ROOT, '.proof', 'great-storm-check');
const shots = join(out, 'screenshots');
mkdirSync(shots, { recursive: true });
mkdirSync(join(out, 'logs'), { recursive: true });

const STRINGS = JSON.parse(readFileSync(join(ROOT, 'content/strings.json'), 'utf8'));
const MIN_TARGET_PX = 48;
const TAG = runTag();

/** The phone leads on the storm's island; the tablet helps from Vetrnica; a chapter 1 courier looks in. Languages cross between the browsers. */
const PLAYERS = {
  chromium: [
    { role: 'lead', where: 'iphone-portrait', language: 'en' },
    { role: 'helper', where: 'ipad-landscape', language: 'sl' },
    { role: 'newcomer', where: 'ipad-landscape', language: 'en' },
  ],
  webkit: [
    { role: 'lead', where: 'iphone-portrait', language: 'sl' },
    { role: 'helper', where: 'ipad-landscape', language: 'en' },
    { role: 'newcomer', where: 'ipad-landscape', language: 'sl' },
  ],
}[chosen.name];

const lines = [];
const clock = { offset: 0 };
const dataDir = mkdtempSync(join(tmpdir(), 'nebotok-great-storm-check-'));
const config = readConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, ARENA_BATTLES: 'off', LOG_LEVEL: 'info' });
const log = createLog('info', (line) => lines.push(JSON.parse(line)));
const services = createServices(config, () => Date.now() + clock.offset, log);
const real = services.world;
/** No tall grass anywhere, so no wild battle starts on the way to a wisp, a shrine or a lit spot. */
const maps = new Map([...real.maps].map(([id, map]) => [id, { ...map, encounterAreas: [] }]));
const greatStorm = {
  ...real.greatStorm,
  wisps: { count: 3, gustEvery: 0, driftMs: 60_000, reach: 4 },
  // Spots stay lit the longest the schema allows, and give calm the slowest, so the check moves them by the clock and only the together burst fills the meter.
  eye: { spots: 4, lookMs: 30_000, everyMs: 5_000 },
  calm: { ...real.greatStorm.calm, wisp: 1, spot: 1, together: 20, beacon: 1, wispTargets: [4, 4], eyeTargets: [60, 20] },
};
/** No ordinary storm comes while the clock jumps. */
const storms = { ...real.storms, everyMinutes: { min: 240, max: 240 } };
const stormIsland = real.islands.find((island) => island.id === greatStorm.island);
const stormMap = maps.get(stormIsland.map);
const world = { ...real, map: maps.get(real.map.id), maps, storms, greatStorm };
const gameServer = createGameServer(config, log, { ...services, world });
const port = await freePort();
await gameServer.listen(port, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const allowedHost = new URL(base).host;
const results = [];

const helperIsland = real.islands.find((island) => island.id === 'vetrnica');
if (!helperIsland) throw new Error('great-storm-check: world.json has no vetrnica island');
const helperMap = maps.get(helperIsland.map);
const helperGlide = Object.keys(helperMap.glides).find((glide) => helperMap.glides[glide].reaches.includes(stormIsland.id));
if (!helperGlide) throw new Error(`great-storm-check: no glide spot on ${helperMap.id} reaches ${stormIsland.id}`);
const free = (map, tile) =>
  isWalkable(map, tile) && shrineAt(map, tile) === null && !Object.values(map.npcs).some((npc) => npc.x === tile.x && npc.y === tile.y) && !Object.values(map.glides).some((glide) => glide.x === tile.x && glide.y === tile.y);
const steps = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
/** A free tile `least` to `most` steps from `from`, nearest first. */
function tileNear(map, from, least, most) {
  const tiles = [];
  for (let dy = -most; dy <= most; dy += 1) for (let dx = -most; dx <= most; dx += 1) tiles.push({ x: from.x + dx, y: from.y + dy });
  return tiles.filter((tile) => steps(tile, from) >= least && steps(tile, from) <= most && free(map, tile)).toSorted((a, b) => steps(a, from) - steps(b, from))[0];
}
const helperShrine = Object.values(helperMap.shrines)[0];
if (!helperShrine) throw new Error(`great-storm-check: ${helperMap.id} has no shrine`);
const tiles = {
  lead: stormMap.spawns.player,
  helper: tileNear(helperMap, helperShrine, 4, 6),
  newcomer: tileNear(stormMap, stormMap.spawns.player, 5, 7),
};
if (!tiles.helper || !tiles.newcomer) throw new Error(`great-storm-check: nowhere to stand: ${JSON.stringify(tiles)}`);
const ready = [real.storms.unlockFlag, greatStorm.faceFlag, ...(helperIsland.unlockFlag === null ? [] : [helperIsland.unlockFlag])];

/** A player of `spec` on its island and tile with a creature, saved in this server's database: the lead and helper have seen Oblakojed's face, the newcomer has no story flags; only the lead has "Read to me" on. */
async function preparePlayer(spec) {
  const name = stormName(chosen.name, spec.where, spec.language, TAG);
  const made = await services.profiles.create({ name, avatar: { lead: 'green', helper: 'purple', newcomer: 'green' }[spec.role] });
  if (!made.ok) throw new Error(`great-storm-check: making ${name}: ${made.error}`);
  const map = spec.role === 'helper' ? helperMap : stormMap;
  const at = tiles[spec.role];
  const position = { map: map.id, x: at.x, y: at.y, facing: 'down' };
  const flags = spec.role === 'newcomer' ? [] : ready;
  const progress = { ...emptyProgress(), team: [newCreature('glowbun', 5, real.battle)], story: { ...emptyProgress().story, flags } };
  services.progress.save(made.value.id, createSave({ settings: { ...defaultSettings(), readToMe: spec.role === 'lead' }, name, language: spec.language, createdAt: new Date().toISOString(), position, ...progress }));
  return { id: made.value.id, name, map };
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
  const label = `${chosen.name}-${spec.where}-${spec.language}${spec.role === 'newcomer' ? '-chapter1' : ''}`;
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
    await until(page, (s) => s.screen === 'world' && s.connection === 'connected' && s.map === player.map.id && s.progress !== null && s.story !== null, `${label}: the world`);
  };
  return { ...player, spec, label, page, shot, fits, signIn, asked, close: () => context.close() };
}

const say = (id, language) => STRINGS[id][language];
const heard = (state, id) => state.sounds.played.some((each) => each.id === id);
const worldOf = (map) => ({ ...world, map });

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

/** Asks for the great storm as `scripts/admin.sh great-storm` does, again while the last one is still clearing, until the room starts it. */
async function askGreatStorm() {
  const island = greatStorm.island;
  const started = await poll(
    async () => {
      const from = lines.length;
      const answer = () => lines.slice(from).find((line) => line.msg === 'storm requested' && line.island === island && line.kind === 'great')?.answer;
      services.stormRequests.request(island, services.now(), 'great');
      await poll(() => answer() !== undefined, { deadline: Date.now() + 5_000 });
      return answer() === 'started';
    },
    { deadline: Date.now() + 20_000, intervalMs: 250 },
  );
  if (!started) throw new Error(`the room did not start the great storm over ${island}: ${JSON.stringify(lines.filter((line) => line.msg === 'storm requested'))}`);
}

/** Free tiles beside `tile`, diagonals too, with no wisp and no other courier on them in `state`, nearest its own courier first. */
function beside(tile, state) {
  const from = selfIn(state);
  const taken = [...state.greatStorm.wisps, ...state.players.filter((player) => !player.self)];
  return [[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]]
    .map(([dx, dy]) => ({ x: tile.x + dx, y: tile.y + dy }))
    .filter((each) => free(stormMap, each) && !taken.some((other) => other.x === each.x && other.y === each.y))
    .toSorted((a, b) => steps(a, from) - steps(b, from));
}

/** `player` taps the wisp nearest its courier, from beside it, walking there first when it is off screen. Waits for it to pop or the eye to open. */
async function popNearestWisp(player, notes) {
  const state = await until(player.page, (s) => settledOn(s) || s.greatStorm.stage === 'eye', `${player.label}: standing still before tapping a wisp`);
  if (state.greatStorm.stage === 'eye') return;
  await cameraStill(player.page);
  const self = selfIn(state);
  const wisp = state.greatStorm.wisps.toSorted((a, b) => steps(a, self) - steps(b, self))[0];
  if (!wisp) return;
  let [spot] = await tilesToScreen(player.page, [wisp]);
  if (!tappable(player.page, spot) || Math.max(Math.abs(wisp.x - self.x), Math.abs(wisp.y - self.y)) > 1) {
    const near = beside(wisp, state)[0];
    if (!near) throw new Error(`${player.label}: nowhere to stand beside wisp ${wisp.id}`);
    await walkByTaps(player.page, worldOf(stormMap), near, { notes });
    [spot] = await tilesToScreen(player.page, [wisp]);
  }
  await player.page.touchscreen.tap(spot.x, spot.y);
  await until(player.page, (s) => s.greatStorm.stage === 'eye' || !s.greatStorm.wisps.some((each) => each.id === wisp.id), `${player.label}: wisp ${wisp.id} to pop`, 15_000);
}

const MAX_POPS = 12;

/** `player` pops the nearest wisp again and again until the eye opens. */
async function popUntilEye(player, notes, pops = MAX_POPS) {
  if ((await readState(player.page)).greatStorm.stage !== 'wisps') return;
  if (pops === 0) throw new Error(`${player.label}: the eye did not open after ${MAX_POPS} wisps`);
  await popNearestWisp(player, notes);
  await popUntilEye(player, notes, pops - 1);
}

/** `player` on Vetrnica walks beside its glide spot, taps it and glides to the storm's island, landing there. */
async function glideOver(player, notes) {
  const glide = helperMap.glides[helperGlide];
  const near = tileNear(helperMap, glide, 1, 1);
  await walkByTaps(player.page, worldOf(helperMap), near, { notes });
  await cameraStill(player.page);
  const [spot] = await tilesToScreen(player.page, [glide]);
  if (!tappable(player.page, spot)) throw new Error(`${player.label}: the glide spot ${helperGlide} is under the interface`);
  await player.page.touchscreen.tap(spot.x, spot.y);
  await until(player.page, (s) => s.glide?.kind === 'chart' && s.screen === 'glide', `${player.label}: the sky chart`, 10_000);
  await player.page.locator(`#glide .chart-island[data-island="${stormIsland.id}"]`).tap({ timeout: 5_000 });
  const go = player.page.locator('#glide .chart-go');
  await go.and(player.page.locator(':enabled')).waitFor({ timeout: 5_000 });
  await go.tap();
  await until(player.page, (s) => s.screen === 'world' && s.map === stormMap.id && s.players.some((each) => each.self) && settledOn(s), `${player.label}: landed on ${stormMap.id}`, 20_000);
}

/** Moves the server's clock past the eye's next look, so the lit spots move (and burst, when every one is held). */
const eyeLooksAway = () => {
  clock.offset += greatStorm.eye.lookMs + 500;
};

/** The great storm arrives: the phone sees it overhead, the tablet the banner on Vetrnica with "Walk to the shrine". */
async function arrival(lead, helper, expect) {
  const beforeArrival = lead.asked.length;
  await askGreatStorm();
  const here = await until(lead.page, (s) => s.greatStorm.shown === 'here' && s.greatStorm.sky.dark && s.greatStorm.sky.wisps === 3 && s.greatStorm.panel, `${lead.label}: the great storm over ${stormIsland.id}`, 10_000);
  expect(here.greatStorm.view === 'face' && here.greatStorm.stage === 'wisps', `${lead.label}: the storm shows as ${here.greatStorm.view} in stage ${here.greatStorm.stage}`);
  expect(here.greatStorm.mark === 4 && here.greatStorm.calm === 0, `${lead.label}: the meter starts at ${here.greatStorm.calm} with its mark at ${here.greatStorm.mark}`);
  expect(heard(here, 'world.great.arrive'), `${lead.label}: the arrival played no world.great.arrive`);
  await lead.page.locator('#great-storm .great-meter[data-stage="wisps"] .great-meter-bar').waitFor({ timeout: 5_000 });
  const card = await lead.page.locator('#great-storm').textContent();
  expect(!/\d/.test(card ?? ''), `${lead.label}: the card shows numbers: "${card}"`);
  const nearestWisp = here.greatStorm.wisps.toSorted((a, b) => steps(a, selfIn(here)) - steps(b, selfIn(here)) || a.id - b.id)[0];
  expect(JSON.stringify(here.greatStorm.compass?.tile) === JSON.stringify({ x: nearestWisp?.x, y: nearestWisp?.y }), `${lead.label}: the compass points at ${JSON.stringify(here.greatStorm.compass)}, not the nearest wisp ${JSON.stringify(nearestWisp)}`);
  expect(here.npcs.every((npc) => npc.id !== 'vetrinka' || npc.mark !== 'turnIn'), `${lead.label}: Vetrinka's turn-in mark shows over the storm`);
  expect((await lead.page.locator('#great-storm [data-picture="pictures/oblakojed-storm"]').count()) === 1, `${lead.label}: the card shows no Oblakojed`);
  const line = await lead.page.locator('#great-storm .storm-event-line').first().textContent();
  expect(line === say('greatStorm.arrive.face', lead.spec.language), `${lead.label}: the arrival says "${line}"`);
  // Oblakojed drifts in from the east over four seconds.
  await sleep(4_500);
  expect((await readState(lead.page)).greatStorm.sky.cloud === 'sky', `${lead.label}: no Oblakojed in the sky`);
  await lead.fits('the great storm arriving');
  await lead.shot('1-arrives');
  await readAloud(lead, beforeArrival, [say('greatStorm.arrive.face', lead.spec.language)], 'the great storm arriving', expect);

  const banner = await until(helper.page, (s) => s.greatStorm.shown === 'elsewhere' && s.greatStorm.panel && s.greatStorm.beacon === false, `${helper.label}: the banner for ${stormIsland.id}`, 10_000);
  expect(JSON.stringify(banner.greatStorm.shrine) === JSON.stringify(helperShrine), `${helper.label}: the banner walks to ${JSON.stringify(banner.greatStorm.shrine)}, not the shrine`);
  expect(JSON.stringify(banner.greatStorm.compass?.tile) === JSON.stringify(helperShrine), `${helper.label}: the compass points at ${JSON.stringify(banner.greatStorm.compass)}, not the shrine`);
  expect(banner.greatStorm.sky.shrineGlow, `${helper.label}: the shrine does not glow`);
  expect(heard(banner, 'world.storm.far'), `${helper.label}: the banner played no world.storm.far`);
  const words = await helper.page.locator('#great-storm .storm-event-line').first().textContent();
  expect(words?.includes(stormIsland.name[helper.spec.language]), `${helper.label}: the banner says "${words}", not naming ${stormIsland.id}`);
  const pictures = await helper.page.locator('#great-storm [data-picture]').evaluateAll((shown) => shown.map((each) => each.dataset.picture));
  for (const picture of ['oblakojed-storm', stormIsland.picture]) expect(pictures.includes(`pictures/${picture}`), `${helper.label}: the banner shows no ${picture}`);
  await helper.page.locator('#great-storm .great-storm-shrine').waitFor({ timeout: 5_000 });
  await helper.fits('the great storm banner');
  await helper.shot('2-banner-shrine');
}

/** The tablet walks to its shrine with one tap and lights it; the phone sees the beam arrive. */
async function shrineLight(lead, helper, expect) {
  await helper.page.locator('#great-storm .great-storm-shrine').tap();
  const lit = await until(helper.page, (s) => s.greatStorm.beacon === true, `${helper.label}: the shrine lit`, 20_000);
  expect(lines.some((line) => line.msg === 'beacon lit' && line.island === helperIsland.id), 'the server lit no beacon on Vetrnica');
  expect(heard(lit, 'world.great.beacon'), `${helper.label}: the shrine played no world.great.beacon`);
  await helper.page.locator('#great-storm .storm-event-way').waitFor({ timeout: 5_000 });
  const light = await helper.page.locator('#great-storm .great-storm-light').textContent();
  expect(light === say('greatStorm.lightSent', helper.spec.language), `${helper.label}: the banner says "${light}" once lit`);
  const glide = await until(helper.page, (s) => s.greatStorm.compass?.island === stormIsland.id, `${helper.label}: the compass on the glide spot`, 5_000);
  expect(glide.greatStorm.sky.shrineBeams >= 1, `${helper.label}: no beam left the shrine`);
  await sleep(600);
  await helper.shot('3-shrine-lit');

  const beam = await until(lead.page, (s) => s.greatStorm.beams === 1 && s.greatStorm.sky.beams >= 1 && s.greatStorm.calm === 1, `${lead.label}: the beam from ${helperIsland.id}`, 10_000);
  expect(heard(beam, 'world.great.beacon'), `${lead.label}: the beam played no world.great.beacon`);
  await lead.page.locator('#great-storm .great-storm-beams').waitFor({ timeout: 5_000 });
  await sleep(500);
  await lead.shot('3-beam');
}

/** A courier still in chapter 1 comes to the island: the storm is a nameless swirl, with no Oblakojed anywhere. */
async function spoilerSafe(newcomer, expect) {
  await newcomer.signIn();
  const state = await until(newcomer.page, (s) => s.greatStorm.shown === 'here' && s.greatStorm.panel, `${newcomer.label}: the great storm overhead`, 10_000);
  expect(state.greatStorm.view === 'swirl', `${newcomer.label}: sees the ${state.greatStorm.view} view, not the swirl`);
  expect((await newcomer.page.locator('#great-storm[data-view="swirl"] [data-picture="pictures/great-swirl"]').count()) === 1, `${newcomer.label}: the card shows no swirl`);
  expect((await newcomer.page.locator('#great-storm [data-picture="pictures/oblakojed-storm"]').count()) === 0, `${newcomer.label}: the card shows Oblakojed`);
  const card = await newcomer.page.locator('#great-storm').textContent();
  expect(card?.includes(say('greatStorm.arrive.swirl', newcomer.spec.language)) && !card.includes('Oblakojed'), `${newcomer.label}: the card says "${card}"`);
  await sleep(4_500);
  await newcomer.fits('the spoiler-safe storm');
  await newcomer.shot('4-swirl');
  expect(newcomer.asked.length === 0, `${newcomer.label}: with "Read to me" off the storm asked for ${JSON.stringify(newcomer.asked)}`);
}

/** The phone pops wisps until the eye opens: the eye cloud, the lit spot, and the compass and arrow on it. */
async function eyeOpens(lead, notes, expect) {
  const beforeEye = lead.asked.length;
  await popUntilEye(lead, notes);
  const eye = await until(lead.page, (s) => s.greatStorm.stage === 'eye' && s.greatStorm.spots.length >= 1 && s.greatStorm.sky.cloud === 'eye', `${lead.label}: the eye open`, 10_000);
  expect(lines.some((line) => line.msg === 'great storm stage' && line.stage === 'eye'), 'the server opened no eye');
  expect(heard(eye, 'world.great.eye'), `${lead.label}: the eye played no world.great.eye`);
  expect(eye.greatStorm.sky.spots === eye.greatStorm.spots.length, `${lead.label}: ${eye.greatStorm.sky.spots} spots drawn for ${eye.greatStorm.spots.length} lit`);
  expect(eye.greatStorm.nearest !== null && JSON.stringify(eye.greatStorm.compass?.tile) === JSON.stringify(eye.greatStorm.nearest), `${lead.label}: the compass points at ${JSON.stringify(eye.greatStorm.compass)}, not the lit spot ${JSON.stringify(eye.greatStorm.nearest)}`);
  expect(eye.greatStorm.sky.arrow !== null, `${lead.label}: no arrow over the lit spot`);
  expect(eye.greatStorm.meter < 50, `${lead.label}: the eye's bar starts ${eye.greatStorm.meter}% full`);
  await lead.page.locator('#great-storm .great-meter[data-stage="eye"] .great-meter-bar').waitFor({ timeout: 5_000 });
  const line = await lead.page.locator('#great-storm .storm-event-line').first().textContent();
  expect(line === say('greatStorm.eye', lead.spec.language), `${lead.label}: the eye says "${line}"`);
  await readAloud(lead, beforeEye, [say('greatStorm.eye', lead.spec.language)], 'the eye opening', expect);
  await lead.fits('the eye');
  // Oblakojed fades out of the sky as the eye fades in, on the canvas, which the page's animations do not cover.
  await sleep(1_000);
  await lead.shot('5-eye-spots');
}

/** The couriers connected in `state`: the chapter 1 courier who left is still listed, away. */
const connectedIn = (state) => state.players.filter((each) => each.connected);

/**
 * Both couriers walk onto one lit spot: the lower session id keeps it, and the other's compass,
 * arrow and camera go to the other spot, on both pages alike.
 */
async function sharedSpot(lead, helper, shared, other, notes, expect) {
  const both = [lead, helper];
  await walkByTaps(lead.page, worldOf(stormMap), shared, { notes });
  await walkByTaps(helper.page, worldOf(stormMap), shared, { notes });
  const on = (s) => connectedIn(s).length === 2 && connectedIn(s).every((each) => each.x === shared.x && each.y === shared.y && !each.moving);
  const states = await inTurn(both, (player) => until(player.page, (s) => settledOn(s, shared) && on(s) && s.greatStorm.nearest !== null, `${player.label}: both couriers on lit spot ${shared.id}`, 10_000));
  const keeper = connectedIn(states[0]).map((each) => each.id).toSorted()[0];
  states.forEach((state, index) => {
    const keeps = selfIn(state).id === keeper;
    const spot = keeps ? shared : other;
    const tile = JSON.stringify({ x: spot.x, y: spot.y });
    expect(JSON.stringify(state.greatStorm.nearest) === tile && JSON.stringify(state.greatStorm.compass?.tile) === tile, `${both[index].label}: sharing lit spot ${shared.id} with the ${keeps ? 'lower' : 'higher'} id, the arrow points at ${JSON.stringify(state.greatStorm.nearest)} and the compass at ${JSON.stringify(state.greatStorm.compass)}, not ${tile}`);
  });
  return both.find((_, index) => selfIn(states[index]).id !== keeper) ?? helper;
}

/** The two couriers share a lit spot until one is sent on, stand on one each, then Oblakojed looks away: the together burst calms it. */
async function together(lead, helper, notes, expect) {
  eyeLooksAway();
  const both = [lead, helper];
  const states = await inTurn(both, (player) => until(player.page, (s) => s.greatStorm.stage === 'eye' && s.greatStorm.spots.length === 2 && settledOn(s), `${player.label}: two lit spots`, 10_000));
  const spots = states[0].greatStorm.spots;
  const leadSelf = selfIn(states[0]);
  const leadSpot = spots.toSorted((a, b) => steps(a, leadSelf) - steps(b, leadSelf))[0];
  const helperSpot = spots.find((spot) => spot.id !== leadSpot.id);
  const sentOn = await sharedSpot(lead, helper, leadSpot, helperSpot, notes, expect);
  await walkByTaps(sentOn.page, worldOf(stormMap), helperSpot, { notes });
  const held = await inTurn(both, (player) => until(player.page, (s) => s.greatStorm.spots.length === 2 && s.greatStorm.spots.every((spot) => spot.held), `${player.label}: both spots held`, 10_000));
  expect(held[0].greatStorm.sky.held === 2 && held[0].greatStorm.sky.arrow === null, `${lead.label}: drawn ${held[0].greatStorm.sky.held} held spots, arrow ${JSON.stringify(held[0].greatStorm.sky.arrow)}`);
  await inTurn(both, (player) => player.shot('6-both-on-spots'));
  const beforeEnd = lead.asked.length;
  eyeLooksAway();
  await inTurn(both, async (player) => {
    const state = await until(player.page, (s) => s.greatStorm.shown === 'calmed' && s.greatStorm.sky.ending === 'calmed' && s.greatStorm.rewards === 1 && s.questToast?.change === 'good', `${player.label}: Oblakojed calm and the reward`, 15_000);
    expect(state.questToast.lines[0] === say('greatStorm.thanks', player.spec.language), `${player.label}: the reward card says ${JSON.stringify(state.questToast.lines)}`);
    expect(state.greatStorm.ended?.end === 'calmed' && state.greatStorm.ended.helped === true, `${player.label}: storm.ended was ${JSON.stringify(state.greatStorm.ended)}`);
    expect(heard(state, 'world.great.calmed'), `${player.label}: the calming played no world.great.calmed`);
    expect(state.greatStorm.sky.rainbow && !state.greatStorm.sky.dark && state.greatStorm.sky.spots === 0, `${player.label}: the sky after calming is ${JSON.stringify(state.greatStorm.sky)}`);
    await player.fits('Oblakojed calm and the reward');
    await animationsSettled(player.page);
    // The rainbow and the calm cloud fade in on the canvas, which the page's animations do not cover.
    await sleep(1_200);
    await player.shot('7-calmed-reward');
    for (const gift of greatStorm.rewards.items) {
      const saved = services.progress.load(player.id)?.data.inventory.find((entry) => entry.item === gift.item)?.count ?? 0;
      expect(saved >= gift.count, `${player.label}: the save holds ${saved} ${gift.item}`);
    }
  });
  const ended = lines.find((line) => line.msg === 'great storm ended');
  // The tablet still stands by Vetrnica's shrine as the eye opens, which lights nothing without a fresh step: one beam.
  expect(ended?.end === 'calmed' && ended.together >= 1 && ended.beams >= 1 && ended.helpers === 2, `the great storm ended ${JSON.stringify(ended)}`);
  await readAloud(lead, beforeEnd, [say('greatStorm.thanks', lead.spec.language)], 'the reward card', expect);
}

/** A second great storm drifts away with nobody helping: the sleepy cloud floats off. */
async function drifted(lead, expect) {
  clock.offset += GREAT_AFTER_MS + 1_000;
  await until(lead.page, (s) => s.greatStorm.shown === 'none', `${lead.label}: the first great storm gone`, 10_000);
  await askGreatStorm();
  await until(lead.page, (s) => s.greatStorm.shown === 'here' && s.greatStorm.stage === 'wisps', `${lead.label}: the second great storm`, 10_000);
  const beforeDrift = lead.asked.length;
  clock.offset += greatStorm.lastsSeconds * 1_000 + 1_000;
  const state = await until(lead.page, (s) => s.greatStorm.shown === 'drifted' && s.greatStorm.sky.ending === 'drifted', `${lead.label}: the great storm drifted away`, 10_000);
  expect(heard(state, 'world.great.drifted'), `${lead.label}: the drifting played no world.great.drifted`);
  const words = await lead.page.locator('#great-storm .storm-event-line').first().textContent();
  expect(words === say('greatStorm.drifted', lead.spec.language), `${lead.label}: the drifting says "${words}"`);
  expect((await lead.page.locator('#great-storm [data-picture="pictures/clock"]').count()) === 1, `${lead.label}: the drifting card shows no clock`);
  expect(lines.some((line) => line.msg === 'great storm ended' && line.end === 'drifted'), 'the second great storm did not drift away');
  await readAloud(lead, beforeDrift, [say('greatStorm.drifted', lead.spec.language)], 'the drifting', expect);
  await sleep(1_500);
  await lead.shot('8-drifted');
}

async function checkGreatStorm(browser) {
  const problems = [];
  const notes = [];
  const screenshots = [];
  const expect = (ok, message) => {
    if (!ok) problems.push(message);
  };
  const [lead, helper, newcomer] = await inTurn(PLAYERS, (spec) => openPlayer(browser, spec, problems, screenshots));
  try {
    await lead.signIn();
    await helper.signIn();
    await arrival(lead, helper, expect);
    await shrineLight(lead, helper, expect);
    notes.push(`the tablet on ${helperIsland.id} lit its shrine with one tap and the phone on ${stormIsland.id} saw the beam`);
    await spoilerSafe(newcomer, expect);
    await newcomer.close();
    notes.push('a courier in chapter 1 saw only the nameless swirl');
    await eyeOpens(lead, notes, expect);
    await glideOver(helper, notes);
    await together(lead, helper, notes, expect);
    notes.push('two couriers on one lit spot: the higher session id was sent to the other spot; both held a spot each and the together burst calmed the great storm; both saves hold the reward');
    await drifted(lead, expect);
    notes.push('a second great storm drifted away unhelped');
    expect(helper.asked.length === 0, `${helper.label}: with "Read to me" off the storm asked for ${JSON.stringify(helper.asked)}`);
    notes.push(`with "Read to me" on, ${lead.label} asked for ${new Set(lead.asked).size} different clips; the others, with it off, for none`);
  } catch (error) {
    problems.push(error.message.split('\n')[0]);
  } finally {
    await lead.close();
    await helper.close();
    await newcomer.close().catch(() => {});
  }
  results.push({ label: `${chosen.name} ${PLAYERS.map((spec) => `${spec.role} ${spec.where}-${spec.language}`).join(', ')}`, ok: problems.length === 0, problems, notes, screenshots });
}

try {
  const browser = await chosen.type.launch(chosen.options);
  try {
    const started = performance.now();
    await checkGreatStorm(browser);
    results.at(-1).durationMs = Math.round(performance.now() - started);
  } finally {
    await browser.close();
  }
} finally {
  await gameServer.gracefullyShutdown(false);
  services.close();
  const serverProblems = lines.filter((line) => line.level === 'error').map((line) => `server error log: ${line.msg}`);
  if (lines.filter((line) => line.msg === 'storm reward given' && line.kind === 'great').length < 2) serverProblems.push('the server gave fewer than two great storm rewards');
  results.push({ label: 'server', ok: serverProblems.length === 0, problems: serverProblems, screenshots: [] });
  writeFileSync(join(out, 'logs', `great-storm-check-${chosen.name}-server.log`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  rmSync(dataDir, { recursive: true, force: true });
}

writeFileSync(join(out, 'logs', `great-storm-check-${chosen.name}.json`), `${JSON.stringify(results, null, 2)}\n`);
for (const result of results) {
  const took = result.durationMs === undefined ? '' : ` ${(result.durationMs / 1000).toFixed(1)}s`;
  console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.label}${took}`);
  for (const problem of result.problems) console.log(`       - ${problem}`);
  for (const note of result.notes ?? []) console.log(`       note: ${note}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(failed ? `\ngreat-storm-check: ${failed} run(s) failed` : `\ngreat-storm-check: all ${results.length} runs passed`);
process.exit(failed ? 1 : 0);
