import { BUBBLE_GAP_MS, TogetherFile, bubbleOf, type EmoteMotion, type Language, type PictureId } from '@nebotok/core';
import together from '../../../content/together.json';

/**
 * Phrases and emotes (docs/design.md, "Together"; docs/protocol.md, "Phrases and emotes"), the
 * page's side without the DOM: what a bubble shows and says, how it moves the courier, and what a
 * page plays when one appears.
 */

/** The emotes and phrases of the grid, in grid order. */
export const TOGETHER: TogetherFile = TogetherFile.parse(together);

/**
 * How long after a `say` the page waits before it sends another. The server drops any bubble
 * within `BUBBLE_GAP_MS` of the last one by its own clock, and a message can arrive sooner after
 * the one before than it was sent, so the page keeps a little more apart.
 */
export const SEND_GAP_MS = BUBBLE_GAP_MS + 150;

/** The picture of an emote or phrase, or null for an id together.json does not have. */
export function bubblePicture(id: string): PictureId | null {
  const bubble = bubbleOf(TOGETHER, id);
  if (!bubble) return null;
  return bubble.kind === 'emote' ? bubble.emote.picture : bubble.phrase.picture;
}

/** A phrase's words in `language`, or null for an emote or an unknown id. */
export function bubbleWords(id: string, language: Language): string | null {
  const bubble = bubbleOf(TOGETHER, id);
  return bubble?.kind === 'phrase' ? bubble.phrase.text[language] : null;
}

/** How an emote moves the courier, `none` for a phrase or an unknown id. */
export function bubbleMotion(id: string): EmoteMotion {
  const bubble = bubbleOf(TOGETHER, id);
  return bubble?.kind === 'emote' ? bubble.emote.motion : 'none';
}

/** A hop is two small jumps; a wiggle three rocks side to side. Both end well inside `BUBBLE_MS`. */
const HOP_PX = 3;
const HOP_MS = 280;
const HOPS = 2;
const WIGGLE_DEGREES = 10;
const WIGGLE_MS = 260;
const WIGGLES = 3;

/** How far a courier is lifted, in whole pixels, and tilted, in degrees, `elapsedMs` into its emote's motion. */
export function courierMotion(motion: EmoteMotion, elapsedMs: number): { readonly lift: number; readonly angle: number } {
  if (motion === 'hop' && elapsedMs >= 0 && elapsedMs < HOP_MS * HOPS) return { lift: Math.round(HOP_PX * Math.abs(Math.sin((Math.PI * elapsedMs) / HOP_MS))), angle: 0 };
  if (motion === 'wiggle' && elapsedMs >= 0 && elapsedMs < WIGGLE_MS * WIGGLES) return { lift: 0, angle: Math.round(WIGGLE_DEGREES * Math.sin((2 * Math.PI * elapsedMs) / WIGGLE_MS)) };
  return { lift: 0, angle: 0 };
}

/** What a page knows as a bubble appears over a courier. */
export type BubbleHeard = {
  /** Over your own courier. */
  readonly self: boolean;
  /** The phrase's words in the player's language, null for an emote. */
  readonly words: string | null;
  /** Whether those words have a clip. */
  readonly hasClip: boolean;
  /** The player's sounds setting. */
  readonly soundsOn: boolean;
  /** The player's "Read to me" setting. */
  readonly readToMe: boolean;
  /** Whether a clip is being read aloud now, such as a talk line. */
  readonly speaking: boolean;
};

/**
 * What a page plays as a bubble appears: the chirp, and the words to read aloud, or null. Your own
 * phrase is read to you while sounds are on, in place of the chirp. Another courier's bubble
 * chirps, and their phrase is read too with "Read to me" on, unless something else is being read.
 */
export function bubbleSounds(heard: BubbleHeard): { readonly chirp: boolean; readonly read: string | null } {
  const { self, words, hasClip, soundsOn, readToMe, speaking } = heard;
  if (self) return words !== null && hasClip && soundsOn ? { chirp: false, read: words } : { chirp: true, read: null };
  return { chirp: true, read: words !== null && hasClip && readToMe && !speaking ? words : null };
}
