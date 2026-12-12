import { z } from 'zod';
import { ContentId } from './content.ts';

/**
 * The world room's bubble message (docs/protocol.md, "Phrases and emotes"). The rules and
 * content/together.json's schema are in together-content.ts. Others see the bubble in the room
 * state (`bubble` and `bubbleCount` on the player), never as a message.
 */

/** `say`: shows the emote or phrase with this id in a bubble above your courier, to everyone on the map. */
export const SayMessage = z.strictObject({ id: ContentId });
export type SayMessage = z.infer<typeof SayMessage>;
