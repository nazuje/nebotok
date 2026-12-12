import { z } from 'zod';
import { PICTURES } from './art.ts';
import { ContentId, LocalizedText } from './content.ts';

/**
 * Phrases and emotes (docs/design.md, "Together"): content/together.json's schema, and the rules for
 * the bubble a player's courier shows. The server sends only an id, so each player sees and hears a
 * phrase in their own language.
 */

/** A bubble shows above the courier this long; a new one replaces it. */
export const BUBBLE_MS = 3_000;
/** A player shows at most one bubble this often; the server drops extras. */
export const BUBBLE_GAP_MS = 1_500;
/** The most emotes and phrases the grid holds, each. */
export const MAX_EMOTES = 12;
export const MAX_PHRASES = 12;
/** A phrase fits a bubble over a courier. */
export const MAX_PHRASE_LENGTH = 24;

/** How an emote moves the courier while its bubble shows. */
export const EMOTE_MOTIONS = ['hop', 'wiggle', 'none'] as const;
export type EmoteMotion = (typeof EMOTE_MOTIONS)[number];

/** A picture with a name to read aloud from the grid, and a small move of the courier. */
export const Emote = z.strictObject({ id: ContentId, picture: z.enum(PICTURES), name: LocalizedText, motion: z.enum(EMOTE_MOTIONS) });
export type Emote = z.infer<typeof Emote>;

const PhraseText = z.string().trim().min(1).max(MAX_PHRASE_LENGTH);

/** A picture and a few words, shown in the bubble and read aloud. */
export const Phrase = z.strictObject({ id: ContentId, picture: z.enum(PICTURES), text: z.strictObject({ en: PhraseText, sl: PhraseText }) });
export type Phrase = z.infer<typeof Phrase>;

/** content/together.json: the emotes and phrases of the speech-bubble grid, in grid order. Every id once, across both. */
export const TogetherFile = z.strictObject({ emotes: z.array(Emote).min(1).max(MAX_EMOTES), phrases: z.array(Phrase).min(1).max(MAX_PHRASES) }).superRefine(({ emotes, phrases }, ctx) => {
  const ids = [...emotes, ...phrases].map((entry) => entry.id);
  ids.forEach((id, at) => {
    if (ids.indexOf(id) !== at) ctx.addIssue({ code: 'custom', message: `"${id}" appears twice among the emotes and phrases`, path: at < emotes.length ? ['emotes', at, 'id'] : ['phrases', at - emotes.length, 'id'] });
  });
});
export type TogetherFile = z.infer<typeof TogetherFile>;

/** What a bubble id names. */
export type Bubble = { readonly kind: 'emote'; readonly emote: Emote } | { readonly kind: 'phrase'; readonly phrase: Phrase };

/** The emote or phrase with this id, or null for an id together.json does not have. */
export function bubbleOf(together: TogetherFile, id: string): Bubble | null {
  const emote = together.emotes.find((entry) => entry.id === id);
  if (emote) return { kind: 'emote', emote };
  const phrase = together.phrases.find((entry) => entry.id === id);
  return phrase ? { kind: 'phrase', phrase } : null;
}

/** Whether `say` may show this id. */
export const isBubbleId = (together: TogetherFile, id: string): boolean => bubbleOf(together, id) !== null;
