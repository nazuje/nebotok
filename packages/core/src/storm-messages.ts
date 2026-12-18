import { z } from 'zod';
import type { StormKind } from './great-storm.ts';
import type { StormEnd, StormReward } from './storm-event.ts';

/**
 * The storm messages (docs/protocol.md, "Storms"). The storm itself, its wisps and its calm meter
 * are in the world room's state, for everyone; these are the requests and the endings.
 */

/** `storm.pop`: pops the wisp `wisp` the player stands within STORM_REACH of. */
export const StormPopMessage = z.strictObject({ wisp: z.number().int().min(0).max(65_535) });
export type StormPopMessage = z.infer<typeof StormPopMessage>;

/** `storm.ended`, to everyone: the storm (`kind`: an ordinary one or the great storm) over `island` was pushed back or drifted away, and whether this player helped. */
export type StormEndedMessage = { readonly kind: StormKind; readonly island: string; readonly end: StormEnd; readonly helped: boolean };

/** `storm.reward`, to each helper of a storm pushed back, once their reward is in their bag (straight after `storm.ended` unless they were busy); `kind` as in `storm.ended`. */
export type StormRewardMessage = StormReward & { readonly kind: StormKind; readonly island: string };
