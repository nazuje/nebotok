import type { Point } from './grid.ts';
import type { WorldMap } from './map.ts';
import type { Goal } from './quests.ts';
import type { StationKind } from './skill-content.ts';
import type { StoryContent } from './story.ts';

/**
 * Where a goal (core `nextGoal`) is on the maps: the tile on one map, and which map has it, so the
 * compass and the journal can point there, or at a glide spot towards it.
 */

/**
 * Where the player stands, which spots they can use and which rest for them now, so a gather goal
 * goes to the nearest ready one.
 */
export type GoalSearch = { readonly from: Point; usable(spot: string): boolean; resting?(spot: string): boolean };

/** The middle of the tall grass a step needs, or of the first tall grass on the map for any. */
function grassTile(map: WorldMap, zone: string | undefined): Point | null {
  const area = map.encounterAreas.find((each) => zone === undefined || each.zone === zone);
  return area ? { x: area.x + Math.floor(area.width / 2), y: area.y + Math.floor(area.height / 2) } : null;
}

/**
 * The nearest spot on `map` that gives `item`: among the usable ones that are not resting when there
 * are any, else among the usable ones, else among them all.
 */
function spotTile(map: WorldMap, item: string, content: Pick<StoryContent, 'skills'>, near: GoalSearch | undefined): Point | null {
  const spots = Object.entries(map.spots).filter(([id]) => content.skills?.spots.get(id)?.item === item);
  const usable = spots.filter(([id]) => near?.usable(id) ?? true);
  const ready = usable.filter(([id]) => !(near?.resting?.(id) ?? false));
  const from = near?.from;
  const distance = (at: Point) => (from ? Math.abs(at.x - from.x) + Math.abs(at.y - from.y) : 0);
  const among = [ready, usable, spots].find((each) => each.length > 0) ?? [];
  return among.map(([, at]) => at).toSorted((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** The first station of a kind on `map`. */
function stationTile(map: WorldMap, kind: StationKind, content: Pick<StoryContent, 'skills'>): Point | null {
  return Object.entries(map.stations).find(([id]) => content.skills?.stations.get(id)?.kind === kind)?.[1] ?? null;
}

/**
 * Where on `map` the player goes for a goal: the character, shrine, mark or tall grass it names,
 * the nearest ready and usable spot of an item to gather, the cooking pot, the job board, or the
 * character who rings the storm bell for a storm to help with. Null when it is on
 * no spot of this map.
 */
export function goalTile(goal: Goal, map: WorldMap, content: Pick<StoryContent, 'skills'>, near?: GoalSearch): Point | null {
  if (goal.kind !== 'step') return map.npcs[goal.npc] ?? null;
  const { step } = goal;
  if (step.kind === 'talk') return map.npcs[step.npc] ?? null;
  if (step.kind === 'deliver') return map.npcs[step.to] ?? null;
  if (step.kind === 'visitShrine') return map.shrines[step.shrine] ?? null;
  if (step.kind === 'reach') return map.marks[step.mark] ?? null;
  if (step.kind === 'gather') return spotTile(map, step.item, content, near);
  if (step.kind === 'cook') return stationTile(map, 'cookingPot', content);
  if (step.kind === 'finishJobs') return stationTile(map, 'jobBoard', content);
  if (step.kind === 'helpStorm') return map.npcs[step.caller] ?? null;
  return grassTile(map, step.kind === 'winBattles' ? step.zone : undefined);
}

/** The id of the first of `maps`, in their order, where the goal is (`goalTile`), or null when it is on none. */
export function goalIsland(goal: Goal, maps: readonly WorldMap[], content: Pick<StoryContent, 'skills'>): string | null {
  return maps.find((map) => goalTile(goal, map, content) !== null)?.id ?? null;
}
