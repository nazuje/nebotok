import { z } from 'zod';
import { ContentId, type Item } from './content.ts';

/**
 * content/storms.json (docs/design.md, "Storm events"): when a storm comes to an island, how its
 * wisps drift, how much calm pushes it back for how many couriers, and what helping gives. The rules
 * that play it are in storm-event.ts.
 */

/** The most wisps a storm keeps out at once. */
export const MAX_WISPS = 16;
/** How many couriers the calm targets can tell apart: the last target holds for this many and more. */
export const MAX_STORM_TARGETS = 12;

const Minutes = z.number().int().min(1).max(240);
const Gift = z.strictObject({ item: ContentId, count: z.number().int().min(1).max(20) });

/** How a storm's wisps come and drift; a great storm's first stage uses the same block (great-storm-content.ts). */
export const StormWisps = z.strictObject({
  /** How many wisps are out at once; one more drifts in at each drift until there are this many. */
  count: z.number().int().min(1).max(MAX_WISPS),
  /** Every this many wisps is a gust, which needs two couriers; 0 for none. Gusts come only while two or more couriers are on the island. */
  gustEvery: z.number().int().min(0).max(MAX_WISPS),
  /** How often each wisp drifts one tile (or stays), in ms. */
  driftMs: z.number().int().min(500).max(60_000),
  /** New wisps appear at most this many steps from a courier on the island, and at least two. */
  reach: z.number().int().min(2).max(32),
});

/** Calm targets by how many couriers are on the island: 1, 2, … and the last for more. Never falling. */
export function calmTargets(name: string) {
  return z
    .array(z.number().int().min(1).max(999))
    .min(1)
    .max(MAX_STORM_TARGETS)
    .refine((targets) => targets.every((target, at) => at === 0 || target >= (targets[at - 1] ?? 0)), `${name} never fall as couriers join`);
}

/** What everyone who helped gets when the clouds break: items, and experience for every team creature. */
export const StormRewards = z.strictObject({ items: z.array(Gift).max(4), xp: z.number().int().min(0).max(200) });

export const StormsFile = z.strictObject({
  /** The story flag a courier needs before storms come to an island they stand on. */
  unlockFlag: ContentId,
  /** Minutes of play between storms, drawn anew after each one, while someone who may meet one is on an open island. */
  everyMinutes: z
    .strictObject({ min: Minutes, max: Minutes })
    .refine(({ min, max }) => min <= max, 'everyMinutes.min must not be above everyMinutes.max'),
  /** A storm not pushed back by then drifts away. */
  lastsSeconds: z.number().int().min(30).max(600),
  wisps: StormWisps,
  calm: z.strictObject({
    /** Calm a wisp gives when it pops, and a gust. */
    wisp: z.number().int().min(1).max(20),
    gust: z.number().int().min(1).max(60),
    /** The calm that pushes the storm back, by how many couriers are on the island. */
    targets: calmTargets('calm.targets'),
  }),
  /** What everyone who popped a wisp gets when the clouds break. */
  rewards: StormRewards,
  placeholder: z.boolean().optional(),
});
export type StormsFile = z.infer<typeof StormsFile>;

/** What storms.json names and the other content must have: its story flag and its reward items. */
export function stormProblems(storms: StormsFile, { flags, items }: { readonly flags: ReadonlySet<string>; readonly items: ReadonlyMap<string, Item> }): string[] {
  const problems: string[] = [];
  if (!flags.has(storms.unlockFlag)) problems.push(`storms.json: unlockFlag "${storms.unlockFlag}" is not a flag story.json declares`);
  for (const { item } of storms.rewards.items) if (!items.has(item)) problems.push(`storms.json: reward item "${item}" is not in items.json`);
  return problems;
}
