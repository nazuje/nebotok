// Level 4 trade check: a whole trade between two players in the real client (apps/game/src/trades.ts
// and the player card in duels.ts) against the real server, in headless, muted Chromium or WebKit.
// The server runs in this process, from the built game, with ARENA_BATTLES off, so the player card
// offers only Trade. Two players, a phone and a tablet in the two languages (crossed between the
// browsers), stand a couple of tiles apart from prepared saves. The phone taps the tablet's courier
// and asks; the tablet sees the asked card (the trade picture, a speaker and the countdown) and says
// no, which the phone hears as a toast with its cross. After the 30 s pause the phone asks again and
// the tablet says yes. On the trade screen the phone puts its whole team in its tray and sees the
// refusal's picture (a team needs a creature that can still play) with Ready off, takes one back by
// tapping its slot, and adds two of a treat with the picker's plus; its fainted creature is dimmed with
// the arrow to the shrine, and on the phone Close and Ready stay on the screen. The tablet adds a
// creature and an ingredient and marks its tray ready, which the phone's next change clears. Both
// ready, both see the "swap?" screen side by side; the phone says "No, thanks" and both are back to
// choosing with its picture and line; both ready again, both say yes, the swap plays and both saves
// hold the new creatures with their first friend, which the tablet's team screen shows. Then the
// phone's connection drops twice, once while choosing and once after its yes on the swap screen:
// the tablet hears the trade is off, the phone's screen clears when it is back, nothing is swapped,
// and the two can trade again. Each step checks the
// test hook's trade state and the sounds it played. The bubble button (apps/game/src/bubbles.ts) shows on
// the world before and after, and it and its grid stay hidden under every card, including an ask that
// arrives while the tablet has the grid open. Fails on any console error, failed or outside
// request, small touch target or sideways scrolling.
//   node scripts/trade-check.mjs --browser chromium|webkit [--out <dir>]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createGameServer } from '../apps/server/src/app.ts';
import { readConfig } from '../apps/server/src/config.ts';
import { createLog } from '../apps/server/src/log.ts';
import { createServices } from '../apps/server/src/services.ts';
import { PLAYER_SPAWN, TRADE_PAUSE_MS, createSave, defaultSettings, emptyProgress, encounterZoneAt, isWalkable, newCreature } from '../packages/core/src/index.ts';
import { BROWSERS, DEVICES, nextFrames, presetLanguage, readState, reportCspViolations, screenshot, tappable, tilesToScreen, until, watch } from './lib/game-page.mjs';
import { inTurn, poll, sleep } from './lib/in-turn.mjs';
import { ROOT, freePort } from './lib/server-process.mjs';
import { runTag, tradeName } from './lib/test-players.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, browser: { type: 'string' } } });
const chosen = BROWSERS.find((browser) => browser.name === values.browser);
if (!chosen) {
  console.error(`trade-check: --browser must be one of ${BROWSERS.map((browser) => browser.name).join(', ')}, got "${values.browser}"`);
  process.exit(2);
}
if (!existsSync(join(ROOT, 'apps/game/dist/index.html'))) {
  console.error('trade-check: apps/game/dist is missing. Run: npm run build');
  process.exit(1);
}
const out = values.out ?? join(ROOT, '.proof', 'trade-check');
const shots = join(out, 'screenshots');
mkdirSync(shots, { recursive: true });
mkdirSync(join(out, 'logs'), { recursive: true });

const STRINGS = JSON.parse(readFileSync(join(ROOT, 'content/strings.json'), 'utf8'));
const STARTERS = JSON.parse(readFileSync(join(ROOT, 'content/starters.json'), 'utf8')).species;
const ITEMS = JSON.parse(readFileSync(join(ROOT, 'content/items.json'), 'utf8')).items;
const KINDS = JSON.parse(readFileSync(join(ROOT, 'content/inventory.json'), 'utf8')).kinds;
const MIN_TARGET_PX = 48;
const TAG = runTag();

/** The phone asks and gives a treat; the tablet answers and gives an ingredient. Languages cross between the browsers. */
const PLAYERS = {
  chromium: [
    { role: 'asker', where: 'iphone-portrait', language: 'en' },
    { role: 'answerer', where: 'ipad-landscape', language: 'sl' },
  ],
  webkit: [
    { role: 'asker', where: 'iphone-portrait', language: 'sl' },
    { role: 'answerer', where: 'ipad-landscape', language: 'en' },
  ],
}[chosen.name];
const tradeable = (kind) => ITEMS.find((item) => item.kind === kind && KINDS[kind].trade).id;
const TREAT = tradeable('treat');
const INGREDIENT = tradeable('ingredient');

const lines = [];
const dataDir = mkdtempSync(join(tmpdir(), 'nebotok-trade-check-'));
const config = readConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, ARENA_BATTLES: 'off', LOG_LEVEL: 'info' });
const log = createLog('info', (line) => lines.push(JSON.parse(line)));
const services = createServices(config, Date.now, log);
const gameServer = createGameServer(config, log, services);
const port = await freePort();
await gameServer.listen(port, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const allowedHost = new URL(base).host;
const world = services.world;
const results = [];

/** The asker stands on the spawn, the answerer two tiles off it, on a walkable tile out of the grass. */
const spawn = world.map.spawns[PLAYER_SPAWN];
const offsets = [
  [2, 0],
  [-2, 0],
  [0, 2],
  [0, -2],
  [1, 1],
  [1, 0],
];
const answererTile = offsets.map(([dx, dy]) => ({ x: spawn.x + dx, y: spawn.y + dy })).find((tile) => isWalkable(world.map, tile) && encounterZoneAt(world.map, tile) === null);
if (!answererTile) throw new Error('trade-check: nowhere to stand near the spawn');

const TEAMS = {
  asker: () => [newCreature(STARTERS[0], 6, world.battle), newCreature(STARTERS[1], 5, world.battle), { ...newCreature(STARTERS[1], 4, world.battle), hp: 0 }],
  answerer: () => [newCreature(STARTERS[2], 7, world.battle), newCreature(STARTERS[0], 3, world.battle)],
};
const BAGS = { asker: [{ item: TREAT, count: 3 }], answerer: [{ item: INGREDIENT, count: 4 }] };

/** A player of `spec` standing on its tile with its team and bag, saved in this server's database. */
async function preparePlayer(spec) {
  const name = tradeName(chosen.name, spec.where, spec.language, TAG);
  const made = await services.profiles.create({ name, avatar: spec.role === 'asker' ? 'green' : 'purple' });
  if (!made.ok) throw new Error(`trade-check: making ${name}: ${made.error}`);
  const at = spec.role === 'asker' ? spawn : answererTile;
  const position = { map: world.map.id, x: at.x, y: at.y, facing: 'down' };
  const progress = { ...emptyProgress(), team: TEAMS[spec.role](), inventory: BAGS[spec.role] };
  services.progress.save(made.value.id, createSave({ settings: defaultSettings(), name, language: spec.language, createdAt: new Date().toISOString(), position, ...progress }));
  return { id: made.value.id, name, tile: at, teamSize: progress.team.length };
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
/** Whether `locator` comes to match `wanted` elements within a few seconds: a slow headless WebKit can draw a frame after the test hook already shows the state. */
const drawn = (locator, wanted = 1) =>
  locator
    .nth(wanted - 1)
    .waitFor({ timeout: 5_000 })
    .then(
      async () => (await locator.count()) === wanted,
      () => false,
    );
/** Whether every element `selector` matches lies wholly on the screen, so it shows without scrolling. */
const onScreen = (page, selector) =>
  page.locator(selector).evaluateAll(
    (items) =>
      items.length > 0 &&
      items.every((item) => {
        const box = item.getBoundingClientRect();
        const { clientWidth, clientHeight } = document.documentElement;
        return box.width > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= clientHeight + 0.5 && box.right <= clientWidth + 0.5;
      }),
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
  // Every socket goes through here, so `drop` can cut the connection and refuse new ones for a while, as a phone losing the network does.
  const sockets = [];
  let offlineUntil = 0;
  await context.routeWebSocket(
    () => true,
    (socket) => {
      if (Date.now() < offlineUntil) {
        socket.close({ code: 4010, reason: 'trade-check offline' }).catch(() => {});
        return;
      }
      sockets.push({ socket, server: socket.connectToServer() });
    },
  );
  const drop = async (ms) => {
    offlineUntil = Date.now() + ms;
    await Promise.all(sockets.splice(0).flatMap(({ socket, server }) => [server.close({ code: 1001 }).catch(() => {}), socket.close({ code: 4010, reason: 'trade-check drop' }).catch(() => {})]));
  };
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
    await until(page, (s) => s.screen === 'world' && s.connection === 'connected' && s.progress?.team.length === player.teamSize, `${label}: the world`);
  };
  const tap = (selector) => page.locator(selector).first().tap({ timeout: 5_000 });
  const trade = (check, what, timeoutMs = 10_000) => until(page, (s) => check(s.trade, s), `${label}: ${what}`, timeoutMs);
  const played = async (id) => (await readState(page)).sounds.played.some((each) => each.id === id);
  /** Whether the bubble button and its grid are both hidden, in the test hook and on the page, within a second: they close on the frame after a card opens. */
  const bubblesHidden = async () => {
    const visible = () => page.locator('.say-button:visible, .say-grid:visible').count();
    const hidden = async () => {
      const { together } = await readState(page);
      return !together.button && !together.open && (await visible()) === 0;
    };
    if (await poll(hidden, { deadline: Date.now() + 1_000, intervalMs: 50 })) return true;
    const { screen, together } = await readState(page);
    problems.push(`${label} on ${screen}: bubble button ${together.button ? 'shown' : 'hidden'}, grid ${together.open ? 'open' : 'closed'}, ${await visible()} visible`);
    return false;
  };
  return { ...player, spec, label, page, shot, fits, signIn, tap, trade, played, bubblesHidden, drop, close: () => context.close() };
}

const say = (id, language) => STRINGS[id][language];
const openStep = (step) => (t) => t?.kind === 'open' && t.step === step;

/** The asker taps the answerer's courier and asks from the player card, which offers only Trade with arena fights off. */
async function askFromCard(asker, answerer, expect, { shoot }) {
  const shown = await readState(asker.page);
  const other = shown.players.find((each) => !each.self && each.name === answerer.name);
  if (!other) throw new Error(`${asker.label} does not see ${answerer.name}`);
  const [spot] = await tilesToScreen(asker.page, [{ x: Math.round(other.drawn.x), y: Math.round(other.drawn.y) }]);
  if (!tappable(asker.page, spot)) throw new Error(`${asker.label}: ${answerer.name}'s courier at ${JSON.stringify(spot)} is under the interface, not tappable`);
  await asker.page.touchscreen.tap(spot.x, spot.y);
  await until(asker.page, (s) => s.duel?.kind === 'menu', `${asker.label}: the player card`, 5_000);
  await nextFrames(asker.page);
  expect(await asker.bubblesHidden(), 'the bubble button shows over the player card');
  const card = asker.page.locator('#duel');
  expect((await card.locator('.player-trade:visible [data-picture="pictures/trade"]').count()) === 1, 'the player card shows no Trade button with its picture');
  expect((await card.locator('.duel-even-match, .duel-real-levels').count()) === 0, 'the player card offers a duel with arena fights off');
  expect((await card.locator('.player-name').textContent()) === answerer.name, `the player card is not titled ${answerer.name}`);
  if (shoot) {
    await asker.fits('the player card');
    await asker.shot('1-player-card');
  }
  await asker.tap('#duel .player-trade');
  await asker.trade((t) => t?.kind === 'asking', 'its ask waiting');
  expect(await asker.bubblesHidden(), 'the bubble button shows over the waiting card');
}

/**
 * The asker's connection drops while choosing (`pick`) or after its yes on the swap screen (`swap`):
 * the answerer's trade ends with "left", and the asker's screen, whose end message was lost, clears
 * with "the trade is off" once it is back.
 */
async function dropMidTrade(asker, answerer, expect, when) {
  await askFromCard(asker, answerer, expect, { shoot: false });
  await answerer.trade((t) => t?.kind === 'asked', `the ask before a drop mid-${when}`);
  await answerer.tap('#trade .trade-accept');
  await asker.trade(openStep('pick'), `the trade screen before a drop mid-${when}`);
  await answerer.trade(openStep('pick'), `the trade screen before a drop mid-${when}`);
  await asker.tap('#trade .tab-team');
  await asker.tap('#trade .trade-choice[data-place="team:0"]');
  await asker.trade((t) => t?.mine?.offer.length === 1, `a creature in its tray before a drop mid-${when}`);
  if (when === 'swap') {
    await answerer.tap('#trade .tab-bag');
    await answerer.tap(`#trade .trade-choice[data-place="item:${INGREDIENT}"]`);
    await answerer.trade((t) => t?.mine?.offer.length === 1, 'an ingredient in its tray before the drop');
    await answerer.tap('#trade .trade-ready');
    await answerer.trade((t) => t?.mine?.ready === true, 'its tray ready before the drop');
    await asker.tap('#trade .trade-ready');
    await asker.trade(openStep('confirm'), 'the swap screen before the drop');
    await asker.tap('#trade .trade-swap');
    await asker.trade((t) => t?.mine?.confirmed === true, 'its yes before the drop');
  }
  await asker.drop(3_000);
  await answerer.trade((t, s) => t === null && s.toast === 'trade.ended.left', `the trade ended by the drop mid-${when}`);
  await answerer.shot(`10-${when}-other-dropped`);
  await asker.trade((t, s) => t === null && s.connection === 'connected' && s.toast === 'trade.ended.cancelled', `its screen cleared after the drop mid-${when}`, 30_000);
  await until(asker.page, (s) => s.together.button, `${asker.label}: the bubble button back on the world after the drop mid-${when}`);
  await asker.shot(`10-${when}-after-reconnect`);
}

async function checkTrade(browser) {
  const problems = [];
  const notes = [];
  const screenshots = [];
  const expect = (ok, message) => {
    if (!ok) problems.push(message);
  };
  /** On a phone the trade screen keeps Close and Ready on the screen; only the list to choose from scrolls. */
  const keepsButtons = async (player, where) => {
    const selectors = ['#trade .trade-close', '#trade .trade-ready'];
    const shown = await Promise.all(selectors.map((selector) => onScreen(player.page, selector)));
    selectors.forEach((selector, index) => expect(shown[index], `${player.label} on ${where}: ${selector} is not wholly on the screen`));
  };
  const [asker, answerer] = await inTurn(PLAYERS, (spec) => openPlayer(browser, spec, problems, screenshots));
  try {
    await asker.signIn();
    await answerer.signIn();
    await until(asker.page, (s) => s.players.some((each) => !each.self && each.name === answerer.name && each.x === answerer.tile.x && each.y === answerer.tile.y && !each.moving), `${asker.label}: ${answerer.name} standing near`);
    await until(asker.page, (s) => s.together.button, `${asker.label}: the bubble button on the world`);
    await asker.shot('0-world');

    // An ask, and a no.
    await askFromCard(asker, answerer, expect, { shoot: true });
    let state = await answerer.trade((t) => t?.kind === 'asked' && t.with !== '', 'the asked card');
    expect(state.trade.leftMs > 0, `the asked card shows ${state.trade.leftMs} ms left`);
    expect(await answerer.played('world.trade.asked'), 'the asked card played no world.trade.asked');
    const asked = answerer.page.locator('#trade');
    expect((await asked.locator('.duel-name').textContent()) === asker.name, `the asked card does not name ${asker.name}`);
    expect((await asked.locator('.duel-faces .avatar').count()) === 1 && (await asked.locator('.duel-faces [data-picture="pictures/trade"]').count()) === 1, 'the asked card shows no courier and trade picture');
    expect((await asked.locator('.trade-speaker:visible').count()) === 1, 'the asked card has no speaker button, so its line has no clip');
    expect((await asked.locator('.duel-line').textContent())?.includes(say('trade.asked', answerer.spec.language)), 'the asked card does not say trade.asked');
    expect((await asked.locator('.trade-accept [data-picture="pictures/check"]').count()) === 1 && (await asked.locator('.trade-decline [data-picture="pictures/cross"]').count()) === 1, 'the asked card has no tick and cross');
    expect(await answerer.bubblesHidden(), 'the bubble button shows over the asked card');
    await answerer.fits('the asked card');
    await answerer.shot('2-asked');
    await answerer.tap('#trade .trade-decline');
    state = await until(asker.page, (s) => s.trade === null && s.toast === 'trade.no', `${asker.label}: the no as a toast`, 10_000);
    expect(state.toastPicture === 'pictures/cross', `the no shows the picture ${state.toastPicture}`);
    expect(await asker.played('world.trade.declined'), 'the no played no world.trade.declined');
    await asker.shot('3-declined');

    // The pair waits after a no; then a yes.
    // This time the ask arrives while the answerer has the bubble grid open: the grid closes under the asked card.
    await sleep(TRADE_PAUSE_MS + 1_000);
    await answerer.tap('.say-button');
    await until(answerer.page, (s) => s.together.open, `${answerer.label}: the bubble grid`);
    await askFromCard(asker, answerer, expect, { shoot: false });
    await answerer.trade((t) => t?.kind === 'asked', 'the second ask');
    expect(await answerer.bubblesHidden(), 'the bubble grid stays open under the asked card');
    await answerer.shot('2b-asked-over-grid');
    await answerer.tap('#trade .trade-accept');
    await answerer.trade(openStep('pick'), 'the trade screen');
    await asker.trade(openStep('pick'), 'the trade screen');

    // The empty trade screen on the phone: the fainted creature dimmed with the arrow to the shrine.
    const fainted = asker.page.locator('#trade .trade-choice[data-fainted="true"]');
    expect((await drawn(fainted.locator('.rest-hint:visible'))) && (await fainted.getAttribute('data-place')) === 'team:2', 'the fainted creature shows no rest hint');
    expect((await asker.page.locator('#trade .trade-choice[data-fainted="false"] .rest-hint').count()) === 0, 'a standing creature shows the rest hint');
    await keepsButtons(asker, 'the empty trade screen');
    await asker.fits('the empty trade screen');
    await asker.shot('3c-empty-trade');

    // The asker's whole team: refused with its picture, Ready off; one taken back by its slot.
    await asker.tap('#trade .trade-choice[data-place="team:0"]');
    await asker.trade((t) => t?.mine?.offer.length === 1, 'the first creature in its tray');
    expect(await asker.played('world.trade.slot'), 'a slot filled played no world.trade.slot');
    await asker.tap('#trade .trade-choice[data-place="team:1"]');
    state = await asker.trade((t) => t?.mine?.offer.length === 2 && t.blocked?.reason === 'noStanding', 'its whole team refused');
    expect(state.trade.blocked.mine === true, `the refusal is about ${state.trade.blocked.mine ? 'its' : 'their'} side`);
    const blocked = asker.page.locator('#trade .trade-blocked[data-reason="noStanding"]');
    expect(await drawn(blocked.locator('[data-picture="pictures/heart"]:visible')), 'the refusal shows no heart picture');
    expect((await blocked.textContent())?.includes(say('trade.blocked.noStanding', asker.spec.language)), 'the refusal does not say trade.blocked.noStanding');
    expect((await blocked.locator('.trade-speaker').count()) === 1, 'the refusal has no speaker button');
    expect(await asker.page.locator('#trade .trade-ready').isDisabled(), 'Ready can be tapped while the trays are refused');
    await keepsButtons(asker, 'the refusal');
    await asker.fits('the refusal');
    await asker.shot('4-refusal');
    await asker.tap('#trade .trade-tray.mine .trade-slot:nth-child(2) .trade-slot-button');
    await asker.trade((t) => t?.mine?.offer.length === 1 && t.blocked === null, 'the second creature taken back');

    // Two of a treat with the plus.
    await asker.tap('#trade .tab-bag');
    await asker.tap(`#trade .trade-choice[data-place="item:${TREAT}"]`);
    await asker.trade((t) => t?.mine?.offer.some((slot) => slot.item === TREAT && slot.count === 1), `one ${TREAT} in its tray`);
    await asker.tap('#trade .trade-more');
    await asker.trade((t) => t?.mine?.offer.some((slot) => slot.item === TREAT && slot.count === 2), `two ${TREAT} in its tray`);

    // The answerer's creature and ingredient, and ready; a change on the other side clears it.
    await answerer.tap('#trade .trade-choice[data-place="team:0"]');
    await answerer.trade((t) => t?.mine?.offer.length === 1, 'a creature in its tray');
    await answerer.tap('#trade .tab-bag');
    await answerer.tap(`#trade .trade-choice[data-place="item:${INGREDIENT}"]`);
    await answerer.trade((t) => t?.mine?.offer.length === 2 && t.theirs.slots.length === 2, 'both trays filled');
    await answerer.tap('#trade .trade-ready');
    await answerer.trade((t) => t?.mine?.ready === true, 'its tray ready');
    state = await asker.trade((t) => t?.theirs?.ready === true, 'their tray ready');
    expect(await asker.played('world.trade.ready'), 'their tray ready played no world.trade.ready');
    expect(await drawn(asker.page.locator('#trade .trade-tray.theirs .trade-ready-mark [data-picture="pictures/check"]')), 'their ready tray shows no tick');
    expect((await asker.page.locator('#trade .trade-tray.theirs .trade-slot .creature').count()) === 1 && (await asker.page.locator('#trade .trade-tray.theirs .trade-slot .level-badge').count()) === 1, 'their tray shows no creature with its level');
    expect((await asker.page.locator('#trade .trade-tray.mine .trade-count').count()) === 1, 'its tray shows no count on the treat');
    expect((await asker.bubblesHidden()) && (await answerer.bubblesHidden()), 'the bubble button shows over the trade screen');
    await asker.fits('the trade screen');
    await asker.shot('5-trade-screen');
    await answerer.fits('the trade screen');
    await answerer.shot('5-trade-screen');
    await asker.tap('#trade .trade-more');
    await answerer.trade((t) => t?.mine?.ready === false && t.theirs.slots.some((slot) => slot.item === TREAT && slot.count === 3), 'its ready cleared by their change');
    notes.push('a tray change cleared the other tray\'s ready mark');

    // Both ready: the "swap?" screen, both yes, the swap.
    await answerer.tap('#trade .trade-ready');
    await answerer.trade((t) => t?.mine?.ready === true, 'its tray ready again');
    await asker.tap('#trade .trade-ready');
    await asker.trade(openStep('confirm'), 'the swap screen');
    await answerer.trade(openStep('confirm'), 'the swap screen');
    await inTurn([asker, answerer], async (player) => {
      const sides = player.page.locator('#trade .trade-swap-sides');
      expect((await drawn(sides.locator('.trade-swap-side.give .trade-swap-slot'), 2)) && (await drawn(sides.locator('.trade-swap-side.get .trade-swap-slot'), 2)), `${player.label}'s swap screen does not show two slots each way`);
      expect((await drawn(player.page.locator('#trade .trade-swap [data-picture="pictures/check"]'))) && (await drawn(player.page.locator('#trade .trade-back [data-picture="pictures/cross"]'))), `${player.label}'s swap screen has no big tick and cross`);
      expect(await player.bubblesHidden(), `${player.label}'s bubble button shows over the swap screen`);
      await player.fits('the swap screen');
      await player.shot('6-swap');
    });

    // "No, thanks" on the swap screen: both are back to choosing, with a picture, a line and a sound, and get ready again.
    await asker.tap('#trade .trade-back');
    // Side by side: the notice shows for only a few seconds.
    await Promise.all([asker, answerer].map(async (player) => {
      await player.trade((t) => openStep('pick')(t) && t.backToPick, 'back to choosing after "No, thanks"');
      const notice = player.page.locator('#trade .trade-back-notice');
      expect(await drawn(notice.locator('[data-picture="pictures/again"]:visible')), `${player.label}'s back-to-choosing notice shows no picture`);
      expect((await notice.textContent())?.includes(say('trade.backToPick', player.spec.language)), `${player.label}'s back-to-choosing notice does not say trade.backToPick`);
      expect((await notice.locator('.trade-speaker').count()) === 1, `${player.label}'s back-to-choosing notice has no speaker button`);
      expect((await readState(player.page)).sounds.played.slice(-4).some((each) => each.id === 'world.trade.declined'), `${player.label} played no world.trade.declined going back to choosing`);
      await player.fits('back to choosing');
      await player.shot('6b-back-to-pick');
    }));
    await keepsButtons(asker, 'back to choosing');
    await answerer.tap('#trade .trade-ready');
    await answerer.trade((t) => t?.mine?.ready === true, 'its tray ready after "No, thanks"');
    await asker.tap('#trade .trade-ready');
    await asker.trade(openStep('confirm'), 'the swap screen again');
    await answerer.trade(openStep('confirm'), 'the swap screen again');
    await asker.tap('#trade .trade-swap');
    await asker.trade((t) => t?.mine?.confirmed === true, 'its yes');
    await answerer.tap('#trade .trade-swap');
    await inTurn([asker, answerer], async (player) => {
      const swapped = await player.trade((t) => t?.kind === 'done', 'the swap');
      expect(swapped.trade.gave.length === 2 && swapped.trade.got.length === 2, `${player.label} swapped ${JSON.stringify(swapped.trade)}`);
      expect(await player.played('world.trade.done'), `${player.label}'s swap played no world.trade.done`);
    });
    await sleep(800);
    await answerer.shot('7-swapped');
    await asker.shot('7-swapped');
    const got = (await readState(answerer.page)).trade?.got.find((slot) => slot.creature);
    expect(got?.creature.firstFriend === asker.name, `the creature the answerer got has the first friend ${got?.creature.firstFriend}, not ${asker.name}`);
    await asker.trade((t) => t === null, 'the trade screen gone by itself', 5_000);
    await answerer.trade((t) => t === null, 'the trade screen gone by itself', 5_000);
    await until(asker.page, (s) => s.together.button, `${asker.label}: the bubble button back on the world`);
    await asker.shot('9-world-again');

    // Both saves, and the first friend on the team screen.
    const saved = (player) => services.progress.load(player.id)?.data;
    const askerSave = saved(asker);
    const answererSave = saved(answerer);
    expect(askerSave?.team.length === 3 && askerSave.team[2]?.species === STARTERS[2] && askerSave.team[2].firstFriend === answerer.name, `the asker's saved team is ${JSON.stringify(askerSave?.team.map(({ species, firstFriend }) => ({ species, firstFriend })))}`);
    expect(answererSave?.team.length === 2 && answererSave.team[1]?.species === STARTERS[0] && answererSave.team[1].firstFriend === asker.name, `the answerer's saved team is ${JSON.stringify(answererSave?.team.map(({ species, firstFriend }) => ({ species, firstFriend })))}`);
    expect(askerSave?.inventory.some((entry) => entry.item === INGREDIENT && entry.count === 1) && !askerSave.inventory.some((entry) => entry.item === TREAT), `the asker's saved bag is ${JSON.stringify(askerSave?.inventory)}`);
    expect(answererSave?.inventory.some((entry) => entry.item === TREAT && entry.count === 3) && answererSave.inventory.some((entry) => entry.item === INGREDIENT && entry.count === 3), `the answerer's saved bag is ${JSON.stringify(answererSave?.inventory)}`);

    // Two drops mid-trade: nothing more is swapped, and the pair can trade again after each.
    await dropMidTrade(asker, answerer, expect, 'pick');
    await dropMidTrade(asker, answerer, expect, 'swap');
    expect(lines.filter((line) => line.msg === 'trade swapped').length === 1, 'a trade cut by a drop swapped');
    expect(JSON.stringify(saved(asker)?.team) === JSON.stringify(askerSave?.team), 'the asker\'s saved team changed in a trade cut by a drop');
    notes.push('two drops mid-trade ended it for both and cleared the dropped page');

    await until(answerer.page, (s) => s.progress?.team[1]?.firstFriend === asker.name, `${answerer.label}: the new creature in its team`);
    await answerer.tap('.team-button');
    await until(answerer.page, (s) => s.screen === 'team', `${answerer.label}: the team screen`);
    const friend = answerer.page.locator('#team .team-card .first-friend');
    const wanted = say('trade.firstFriend', answerer.spec.language).replace('{name}', asker.name);
    expect((await friend.count()) === 1 && (await friend.textContent()) === wanted, `the team screen shows ${await friend.count()} first friend lines, not "${wanted}"`);
    expect((await friend.locator('[data-picture="pictures/heart"]').count()) === 1, 'the first friend line has no heart picture');
    await friend.scrollIntoViewIfNeeded();
    await answerer.fits('the team screen');
    await answerer.shot('8-first-friend');
  } catch (error) {
    problems.push(error.message.split('\n')[0]);
  } finally {
    await asker.close();
    await answerer.close();
  }
  results.push({ label: `${chosen.name} ${PLAYERS.map((spec) => `${spec.where}-${spec.language}`).join(' with ')}`, ok: problems.length === 0, problems, notes, screenshots });
}

try {
  const browser = await chosen.type.launch(chosen.options);
  try {
    const started = performance.now();
    await checkTrade(browser);
    results.at(-1).durationMs = Math.round(performance.now() - started);
  } finally {
    await browser.close();
  }
} finally {
  await gameServer.gracefullyShutdown(false);
  services.close();
  const serverProblems = lines.filter((line) => line.level === 'error').map((line) => `server error log: ${line.msg}`);
  if (!lines.some((line) => line.msg === 'trade swapped')) serverProblems.push('the server swapped no trade');
  results.push({ label: 'server', ok: serverProblems.length === 0, problems: serverProblems, screenshots: [] });
  writeFileSync(join(out, 'logs', `trade-check-${chosen.name}-server.log`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  rmSync(dataDir, { recursive: true, force: true });
}

writeFileSync(join(out, 'logs', `trade-check-${chosen.name}.json`), `${JSON.stringify(results, null, 2)}\n`);
for (const result of results) {
  const took = result.durationMs === undefined ? '' : ` ${(result.durationMs / 1000).toFixed(1)}s`;
  console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.label}${took}`);
  for (const problem of result.problems) console.log(`       - ${problem}`);
  for (const note of result.notes ?? []) console.log(`       note: ${note}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(failed ? `\ntrade-check: ${failed} run(s) failed` : `\ntrade-check: all ${results.length} runs passed`);
process.exit(failed ? 1 : 0);
