// The players the browser check makes. Each run tags its names with three letters of its own, so a
// run never collides with players an earlier run left behind, and isTestPlayer() recognises them,
// for scripts/container-check.mjs to delete inside its own local stack.
import { randomInt } from 'node:crypto';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Three letters, such as "Qeb": profile names take only letters and spaces. */
export function runTag(pick = randomInt) {
  const [first, ...rest] = Array.from({ length: 3 }, () => LETTERS[pick(LETTERS.length)]);
  return `${first.toUpperCase()}${rest.join('')}`;
}

export const botName = (tag) => `Bot Oblak ${tag}`;
export const deviceName = (browserName, device, language, tag) =>
  `${browserName === 'chromium' ? 'Kro' : 'Web'} ${device.startsWith('iphone') ? 'Tel' : 'Tab'} ${language === 'sl' ? 'Čšž' : 'Abc'} ${tag}`;
/** A profile the check locks with wrong PINs: `lock` is 'Zaklep' (locked once) or 'Dvakrat' (twice). */
export const lockedName = (lock, browserName, tag) => `${lock} ${browserName === 'chromium' ? 'Kro' : 'Web'} ${tag}`;

/** A profile made without a PIN, to add one from the settings; two letters keep it within 16. */
export const pinlessName = (browserName, language, tag) => `Dodaj ${browserName === 'chromium' ? 'Kro' : 'Web'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;
/** A profile whose save the check writes, to learn a move at its next level up. */
export const learnerName = (browserName, language, tag) => `Uči ${browserName === 'chromium' ? 'Kro' : 'Web'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the check starts from a prepared save, to play the battles: "Boj" with the browser and device in two letters. */
export const battlerName = (browserName, device, language, tag) => `Boj ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the check starts from a prepared save with a quest under way: "Pot" with the browser and device in two letters. */
export const storyName = (browserName, device, language, tag) => `Pot ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the check starts from a prepared save beside the gathering spots: "Lov" with the browser and device in two letters. */
export const skillerName = (browserName, device, language, tag) => `Lov ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the check starts from a prepared save beside the job board: "Oglas" with the browser and device in two letters. */
export const boardName = (browserName, device, language, tag) => `Oglas ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the check starts from a prepared save, to put a new move on a fight button: "Gumb" with the browser and device in two letters. */
export const loadoutName = (browserName, device, language, tag) => `Gumb ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the check starts from a prepared save, to hear "Read to me": "Glas" with the browser in a letter. */
export const voiceName = (browserName, language, tag) => `Glas ${browserName === 'chromium' ? 'K' : 'W'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A new profile the check makes, to hear its first talk read aloud: "Prvi" with the browser and device in two letters. */
export const firstTalkName = (browserName, device, language, tag) => `Prvi ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the arena check starts from a prepared save, to fight on the island: "Otok" with the browser and the phone, tablet or 360px in two letters. */
export const arenaName = (browserName, where, language, tag) =>
  `Otok ${browserName === 'chromium' ? 'K' : 'W'}${where.startsWith('iphone') ? 'T' : where.startsWith('ipad') ? 'P' : 'N'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the arena check starts from a prepared save beside a trainer, to fight them from a talk: "Trener" with the browser and device in two letters. */
export const trainerName = (browserName, device, language, tag) => `Trener ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the arena check starts from a prepared save, to lose two wild fights and be offered the turtle: "Želva" with the browser and device in two letters. */
export const turtleName = (browserName, device, language, tag) => `Želva ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the trade check starts from a prepared save, to trade with another: "Menja" with the browser and device in two letters. */
export const tradeName = (browserName, device, language, tag) => `Menja ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the glide check starts from a prepared save beside a glide spot: "Let" with the browser and device in two letters. */
export const glideName = (browserName, device, language, tag) => `Let ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the glide check starts from a prepared save below a quest's mark on a map's top rows: "Vrh" with the browser and device in two letters. */
export const summitName = (browserName, device, language, tag) => `Vrh ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

/** A profile the storm check starts from a prepared save with Bavko's storm hint: "Vihar" with the browser and device in two letters. */
export const stormName = (browserName, device, language, tag) => `Vihar ${browserName === 'chromium' ? 'K' : 'W'}${device.startsWith('iphone') ? 'T' : 'P'} ${language === 'sl' ? 'Čž' : 'Ab'} ${tag}`;

// Without a tag too: runs before tags left their players under the bare names.
const TEST_PLAYER = /^(?:Bot Oblak|(?:Kro|Web) (?:Tel|Tab) (?:Abc|Čšž)|(?:Zaklep|Dvakrat) (?:Kro|Web)|Dodaj (?:Kro|Web) (?:Abc|Čšž|Ab|Čž)|(?:Boj|Pot|Lov|Oglas|Gumb|Trener|Želva|Menja|Let|Vrh|Vihar|Prvi) [KW][TP] (?:Ab|Čž)|Otok [KW][TPN] (?:Ab|Čž)|Glas [KW] (?:Ab|Čž)|Uči (?:Kro|Web) (?:Ab|Čž))(?: [A-Z][a-z]{2})?$/;
export const isTestPlayer = (name) => TEST_PLAYER.test(name);
