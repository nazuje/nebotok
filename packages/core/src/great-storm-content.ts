import { z } from 'zod';
import { ContentId, type Island, type Item } from './content.ts';
import { eyeRing } from './great-storm.ts';
import type { WorldMap } from './map.ts';
import { StormRewards, StormWisps, calmTargets } from './storm-content.ts';
import { stormGround } from './storm-event.ts';

/**
 * content/great-storm.json (docs/design.md, "The great storm"): where the great storm comes, its
 * two stages (the wisps, then Oblakojed's eye with lit spots on a ring of path tiles), the shrine
 * light from other islands, how long it lasts and rests, and what helping gives. The rules that play
 * it are in great-storm.ts.
 */

/** The most lit spots the eye shows at once: one for each courier on the island, up to `eye.spots`. */
export const MAX_EYE_SPOTS = 6;
/** The ring around the eye mark needs at least this many storm-ground tiles, so lit spots can move. */
export const MIN_EYE_RING = 8;

const Calm = (max: number) => z.number().int().min(0).max(max);

export const GreatStormFile = z
  .strictObject({
    /** The island the great storm always comes to (world.json). */
    island: ContentId,
    /** The point of the island map's `marks` layer Oblakojed's eye opens over. */
    eyeMark: ContentId,
    /** The lit spots glow on the ring of path tiles this many tiles from the eye, diagonals too. */
    ringRadius: z.number().int().min(2).max(8),
    /** A courier with this story flag sees Oblakojed's face and name; one without sees a nameless swirl. */
    faceFlag: ContentId,
    /** A courier with this flag has made friends with Oblakojed: hungry days may bring it, and they may ring the bell again. */
    friendFlag: ContentId,
    /** A great storm not calmed by then drifts away. */
    lastsSeconds: z.number().int().min(60).max(1_800),
    /** It drifts away after this long with no free courier on its island. */
    emptySeconds: z.number().int().min(10).max(600),
    /** Minutes before a courier's bell can call it again, after it was calmed or drifted away. A grown-up's call skips the rest. */
    restMinutes: z.strictObject({ calmed: z.number().int().min(0).max(240), drifted: z.number().int().min(0).max(240) }),
    /** After the chapter, every this many scheduled storms is a great one (a hungry day); 0 for never. */
    everyNthStorm: z.number().int().min(0).max(50),
    /** Stage 1's wisps, as in storms.json. */
    wisps: StormWisps,
    eye: z
      .strictObject({
        /** At most this many lit spots: one for each courier on the island. */
        spots: z.number().int().min(1).max(MAX_EYE_SPOTS),
        /** Every this many ms Oblakojed looks somewhere else and the lit spots move. */
        lookMs: z.number().int().min(2_000).max(30_000),
        /** Every this many ms each held lit spot gives calm. */
        everyMs: z.number().int().min(250).max(5_000),
      })
      .refine(({ lookMs, everyMs }) => everyMs <= lookMs, 'eye.everyMs must not be above eye.lookMs'),
    calm: z
      .strictObject({
        /** Calm a wisp and a gust give in stage 1. */
        wisp: z.number().int().min(1).max(20),
        gust: z.number().int().min(1).max(60),
        /** Calm each held lit spot gives every `eye.everyMs`. */
        spot: z.number().int().min(1).max(20),
        /** The burst when two or more spots are lit and every one is held as they move. */
        together: Calm(60),
        /** Calm a shrine lit on another island gives, once per island per stage. */
        beacon: Calm(60),
        /** The calm at which the eye opens (the stage mark), by how many couriers are on the island: 1, 2, … and the last for more. */
        wispTargets: calmTargets('calm.wispTargets'),
        /** The calm the eye stage needs on top of the mark, by couriers the same way. */
        eyeTargets: calmTargets('calm.eyeTargets'),
      })
      .refine(({ wispTargets, eyeTargets }) => wispTargets.length === eyeTargets.length, 'calm.wispTargets and calm.eyeTargets have one target for each count of couriers, so the same length'),
    /** What every helper gets when it is calmed: items, and experience for every team creature. */
    rewards: StormRewards,
    placeholder: z.boolean().optional(),
  });
export type GreatStormFile = z.infer<typeof GreatStormFile>;

/**
 * What great-storm.json is checked against: the story's flags, the items, world.json's islands,
 * every map, and the ways into storm bells that check flags instead of a `helpStorm` step
 * (core `stormBellFlags`).
 */
export type GreatStormLinks = {
  readonly flags: ReadonlySet<string>;
  readonly items: ReadonlyMap<string, Item>;
  readonly islands: readonly Island[];
  readonly maps: readonly WorldMap[];
  readonly bells: readonly { readonly label: string; readonly flags: readonly string[] }[];
};

/**
 * What great-storm.json names and the other content must have: its island and that island's map,
 * the eye mark on the map's `marks` layer with at least MIN_EYE_RING storm-ground tiles on its ring,
 * both flags declared in story.json, and its reward items. A storm bell reached without the
 * `helpStorm` step must be reached with `friendFlag` set: only a courier who made friends with
 * Oblakojed rings it again after the chapter.
 */
export function greatStormProblems(great: GreatStormFile, { flags, items, islands, maps, bells }: GreatStormLinks): string[] {
  const label = 'great-storm.json';
  const problems: string[] = [];
  const island = islands.find((each) => each.id === great.island);
  const map = island ? maps.find((each) => each.id === island.map) : undefined;
  if (!island) problems.push(`${label}: island "${great.island}" is not in world.json`);
  else if (!map) problems.push(`${label}: island "${great.island}" has no map "${island.map}"`);
  else {
    const eye = map.marks[great.eyeMark];
    if (!eye) problems.push(`${label}: eyeMark "${great.eyeMark}" is not on the "marks" layer of maps/${map.id}.tmj`);
    else {
      const ring = eyeRing(stormGround(map), eye, great.ringRadius).length;
      if (ring < MIN_EYE_RING) problems.push(`${label}: the ring ${great.ringRadius} tiles around "${great.eyeMark}" has ${ring} path tiles a lit spot may glow on, fewer than ${MIN_EYE_RING}; move the mark onto open paths`);
    }
  }
  for (const key of ['faceFlag', 'friendFlag'] as const) if (!flags.has(great[key])) problems.push(`${label}: ${key} "${great[key]}" is not a flag story.json declares`);
  for (const { item } of great.rewards.items) if (!items.has(item)) problems.push(`${label}: reward item "${item}" is not in items.json`);
  for (const bell of bells) if (!bell.flags.includes(great.friendFlag)) problems.push(`${bell.label}: rings the storm bell without the helpStorm step, so it must check { "flag": "${great.friendFlag}", "set": true } (friendFlag)`);
  return problems;
}
