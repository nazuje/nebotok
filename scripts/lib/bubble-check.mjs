// Phrases and emotes in the browser check (docs/design.md, "Together"; apps/game/src/bubbles.ts),
// played by the page and the bot that meets it: the bubble button sits at the bottom right, 64px,
// clear of the joystick's half and the compass, and opens a grid of every emote and phrase in the
// page's language. The page sends an emote and then a phrase, each closing the grid; the bot sees
// both on the server, its own courier's bubbles show, and the phrase is read to the sender. Taps
// right after a bubble are held back with a toast and its sound, so the page sends at most one per
// gap. The bot then sends an emote and a phrase: the page shows each over the bot, above its name,
// with the phrase in the page's own language, records the chirp, reads the phrase on a tap of the
// bubble, and takes it away after BUBBLE_MS.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUBBLE_GAP_MS, BUBBLE_MS } from '../../packages/core/src/index.ts';
import { inTurn, poll, sleep } from './in-turn.mjs';
import { animationsSettled, nextFrames, readState, until } from './game-page.mjs';
import { ROOT } from './server-process.mjs';

const STRINGS = JSON.parse(readFileSync(join(ROOT, 'content/strings.json'), 'utf8'));
const TOGETHER = JSON.parse(readFileSync(join(ROOT, 'content/together.json'), 'utf8'));
const BUTTON_PX = 64;
/** What the page sends: an emote that wiggles, then a phrase; the bot an emote that hops, then another phrase. */
const PAGE_EMOTE = TOGETHER.emotes.find((emote) => emote.motion === 'wiggle');
const PAGE_PHRASE = TOGETHER.phrases[0];
const SPAM_PHRASE = TOGETHER.phrases[1];
const BOT_EMOTE = TOGETHER.emotes.find((emote) => emote.motion === 'hop');
const BOT_PHRASE = TOGETHER.phrases[2];
/** A bubble's time as the page sees it can run past BUBBLE_MS by a server tick, a patch and a polled frame. */
const LATE_MS = 1_500;
const EARLY_MS = 400;

/**
 * Mutes every audio element before it plays. A phrase is read aloud as a clip, and WebKit has no
 * muted mode as Chromium has, so a clip must never reach the speakers of the computer running the check.
 */
export const muteMedia = () => {
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function playMuted() {
    this.muted = true;
    return play.call(this);
  };
};

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const pageNow = (page) => page.evaluate(() => performance.now());
const serverPlayer = (room, name) => [...(room.state.players?.values() ?? [])].find((player) => player.name === name);

/** The bubble button: shown on the world, big, labelled, in reach of the right thumb and clear of the joystick and the compass. */
async function buttonPlaced(page, { language, expect }) {
  await until(page, (s) => s.together.button, 'the bubble button on the world');
  const button = page.locator('.say-button');
  const box = await button.boundingBox();
  const { width, height } = page.viewportSize();
  expect(box && box.width >= BUTTON_PX && box.height >= BUTTON_PX, `the bubble button is ${JSON.stringify(box)}, under ${BUTTON_PX}px`);
  expect(box && box.x >= width / 2 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `the bubble button at ${JSON.stringify(box)} is not on the right half of the ${width} by ${height} screen, clear of the joystick`);
  const compass = await page.locator('.compass-button').boundingBox();
  expect(!box || !compass || !overlaps(box, compass), `the bubble button ${JSON.stringify(box)} covers the compass ${JSON.stringify(compass)}`);
  expect((await button.getAttribute('aria-label')) === STRINGS['together.button'][language], `the bubble button is labelled "${await button.getAttribute('aria-label')}" in ${language}`);
}

/** The grid: every emote as a picture and every phrase with its words in the page's language, on screen. */
async function gridShown(page, { language, expect, check }) {
  await page.locator('.say-button').tap();
  await until(page, (s) => s.together.open, 'the bubble grid');
  await nextFrames(page);
  await animationsSettled(page);
  expect((await page.locator('.say-emote').count()) === TOGETHER.emotes.length, `the grid shows ${await page.locator('.say-emote').count()} emotes, not ${TOGETHER.emotes.length}`);
  const words = (await page.locator('.say-phrase').allTextContents()).map((each) => each.trim());
  const wanted = TOGETHER.phrases.map((phrase) => phrase.text[language]);
  expect(JSON.stringify(words) === JSON.stringify(wanted), `the grid's phrases read ${JSON.stringify(words)}, not ${JSON.stringify(wanted)}`);
  const card = await page.locator('.say-card').boundingBox();
  const { width, height } = page.viewportSize();
  expect(card && card.x >= 0 && card.y >= 0 && card.x + card.width <= width && card.y + card.height <= height, `the grid at ${JSON.stringify(card)} does not fit the ${width} by ${height} screen`);
  await check('the bubble grid', '5b-say-grid');
}

/** One tap on the grid sends a bubble and closes it; the bot sees it on the server and the page over its own courier. */
async function sendFromGrid(page, room, id, { selfName, expect }) {
  const before = (await readState(page)).together.sent.length;
  await page.locator(`.say-grid [data-say="${id}"]`).tap();
  const state = await until(page, (s) => !s.together.open && s.together.sent.length === before + 1, `the grid to send ${id} and close`);
  expect(state.together.sent.at(-1)?.id === id, `the grid sent ${JSON.stringify(state.together.sent.at(-1))}, not ${id}`);
  const onServer = await poll(() => serverPlayer(room, selfName)?.bubble === id, { deadline: Date.now() + 5_000 });
  expect(onServer, `the bot never saw ${id} over the page's courier on the server`);
  await until(page, (s) => s.together.shown.some((shown) => shown.self && shown.id === id), `${id} over the page's own courier`, 5_000);
  return state.together.sent.at(-1).at;
}

/** Taps on the grid right after a bubble are held back with the wait toast and its sound, and nothing more reaches the server. */
async function spamHeld(page, room, sentAt, { selfName, expect, notes }) {
  const count = serverPlayer(room, selfName)?.bubbleCount;
  await page.locator('.say-button').tap();
  await until(page, (s) => s.together.open, 'the bubble grid again');
  await inTurn([1, 2, 3], () => page.locator(`.say-grid [data-say="${SPAM_PHRASE.id}"]`).tap());
  const tappedBy = (await pageNow(page)) - sentAt;
  const state = await readState(page);
  const sent = state.together.sent;
  const tooClose = sent.slice(1).filter((each, at) => each.at - sent[at].at < BUBBLE_GAP_MS);
  expect(tooClose.length === 0, `the page sent bubbles closer than ${BUBBLE_GAP_MS} ms apart: ${JSON.stringify(sent)}`);
  if (tappedBy < BUBBLE_GAP_MS) {
    expect(state.together.held >= 3 && sent.at(-1)?.id !== SPAM_PHRASE.id, `three quick taps after a bubble were not all held back: ${JSON.stringify(state.together)}`);
    expect(state.toast === 'together.wait', `quick taps toasted ${state.toast}, not together.wait`);
    expect(state.sounds.played.some((played) => played.id === 'ui.toast' && played.at >= sentAt), `quick taps recorded ${JSON.stringify(state.sounds.played.slice(-5))}, no wait sound`);
  } else notes.push(`the quick taps took ${Math.round(tappedBy)} ms after the bubble, past its gap, so only the spacing of what was sent was checked`);
  await sleep(BUBBLE_GAP_MS);
  const after = serverPlayer(room, selfName)?.bubbleCount;
  expect(tappedBy >= BUBBLE_GAP_MS || after === count, `the server counted ${after - count} more bubbles from three quick taps`);
  await page.locator('.say-close').tap();
  await until(page, (s) => !s.together.open, 'the bubble grid closed');
}

/** The bot's bubble over its courier: shown in the page's language, with the chirp. Returns when the page first saw it. */
async function botBubble(page, room, id, { botName, language, expect }) {
  room.send('say', { id });
  const state = await until(page, (s) => s.together.shown.some((shown) => shown.who === botName && shown.id === id), `${id} over the bot`, 5_000);
  const seen = state.together.seen.findLast((each) => each.who === botName && each.id === id);
  const shown = state.together.shown.find((each) => each.who === botName);
  const words = TOGETHER.phrases.find((phrase) => phrase.id === id)?.text[language] ?? null;
  expect(shown.words === words, `the bot's ${id} reads ${JSON.stringify(shown.words)}, not ${JSON.stringify(words)} in ${language}`);
  const chirped = await poll(async () => (await readState(page)).sounds.played.some((played) => played.id === 'world.bubble' && played.at >= seen.at - 50), { deadline: Date.now() + 3_000 });
  expect(chirped, `the bot's ${id} recorded no world.bubble chirp`);
  return seen.at;
}

/** The bot's phrase sits just above its name tag, and a tap on it reads it aloud. */
async function phraseOverBot(page, { botName, language, expect, shot }) {
  const words = BOT_PHRASE.text[language];
  const bubble = page.locator('.bubble-phrase', { hasText: words });
  await nextFrames(page);
  await animationsSettled(page);
  const box = await bubble.boundingBox();
  const tag = await page.locator('.name-tag', { hasText: botName }).boundingBox();
  expect(box && tag && box.y + box.height <= tag.y + 1 && box.x < tag.x + tag.width && tag.x < box.x + box.width, `the bot's bubble ${JSON.stringify(box)} is not just above its name ${JSON.stringify(tag)}`);
  await shot('5c-bubble-over-other');
  const asked = (await readState(page)).voice.asked;
  await bubble.tap();
  const heard = await poll(async () => (await readState(page)).voice.asked > asked, { deadline: Date.now() + 3_000 });
  expect(heard, 'a tap on the bot’s phrase did not read it aloud');
}

/** Plays phrases and emotes with the bot standing near the page's courier. */
export async function playBubbles(page, room, { language, botName, selfName, expect, check, shot, notes }) {
  await buttonPlaced(page, { language, expect });
  await gridShown(page, { language, expect, check });
  const emoteAt = await sendFromGrid(page, room, PAGE_EMOTE.id, { selfName, expect });
  await sleep(Math.max(0, emoteAt + BUBBLE_GAP_MS + 200 - (await pageNow(page))));
  const asked = (await readState(page)).voice.asked;
  await page.locator('.say-button').tap();
  await until(page, (s) => s.together.open, 'the bubble grid for a phrase');
  const phraseAt = await sendFromGrid(page, room, PAGE_PHRASE.id, { selfName, expect });
  const read = await poll(async () => (await readState(page)).voice.asked > asked, { deadline: Date.now() + 3_000 });
  expect(read, 'the page’s own phrase was not read to it with sounds on');
  await spamHeld(page, room, phraseAt, { selfName, expect, notes });

  await botBubble(page, room, BOT_EMOTE.id, { botName, language, expect });
  await sleep(BUBBLE_GAP_MS + 200);
  const seenAt = await botBubble(page, room, BOT_PHRASE.id, { botName, language, expect });
  await phraseOverBot(page, { botName, language, expect, shot });
  await until(page, (s) => !s.together.shown.some((shown) => shown.who === botName), 'the bot’s bubble to go', BUBBLE_MS + LATE_MS + 2_000);
  const lasted = (await pageNow(page)) - seenAt;
  expect(lasted >= BUBBLE_MS - EARLY_MS && lasted <= BUBBLE_MS + LATE_MS, `the bot's bubble lasted ${Math.round(lasted)} ms, not about ${BUBBLE_MS} ms`);
  expect((await page.locator('.bubble', { hasText: BOT_PHRASE.text[language] }).count()) === 0, 'the bot’s bubble is still on the page after it went');
}
