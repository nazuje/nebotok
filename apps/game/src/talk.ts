import {
  DIRECTIONS,
  NARRATOR,
  choiceKind,
  choicePicture,
  findPath,
  isWalkable,
  nextGoal,
  npcInReach,
  npcMarks,
  pathCost,
  samePoint,
  stepFrom,
  type BoardJob,
  type ChoiceKind,
  type Direction,
  type Language,
  type Mood,
  type NpcMark,
  type PictureId,
  type Point,
  type ProgressMessage,
  type StoryContent,
  type StoryProgress,
  type TalkNode,
  type WorldMap,
} from '@nebotok/core';

/**
 * A choice as the talk box shows it: what it says, the index to answer with, its picture (core
 * `choicePicture`) and its kind (core `choiceKind`), which makes the one that takes a quest the
 * strong button and the one that declines the quiet one.
 */
export type TalkChoice = { readonly say: string; readonly index: number; readonly picture: PictureId | null; readonly kind: ChoiceKind | null };

/** A line of a talk as the talk box shows it, in one language. */
export type TalkLine = {
  /** The character who says it, or null for the narrator. */
  readonly speaker: string | null;
  readonly name: string | null;
  readonly say: string;
  readonly mood: Mood | null;
  /** The choices `talk.node` shows, in its order. */
  readonly choices: readonly TalkChoice[];
  /** How quickly the speaker talks, 1 (slow) to 3 (quick). */
  readonly pace: number;
};

/** The words of the node a `talk.node` names, or null when this page's content does not know it. */
export function talkLine(talk: Pick<TalkNode, 'npc' | 'node' | 'choices'>, content: StoryContent, language: Language): TalkLine | null {
  const nodes = content.dialogue.get(talk.npc)?.nodes;
  const node = nodes?.[talk.node];
  if (!nodes || !node) return null;
  const speakerId = node.speaker ?? talk.npc;
  const speaker = speakerId === NARRATOR ? null : (content.npcs.get(speakerId) ?? null);
  const choices = talk.choices.flatMap((index) => {
    const choice = node.choices?.[index];
    return choice ? [{ say: choice.say[language], index, picture: choicePicture(nodes, choice), kind: choiceKind(nodes, choice) }] : [];
  });
  return {
    speaker: speaker?.id ?? null,
    name: speaker?.name[language] ?? null,
    say: node.say[language],
    mood: node.mood ?? null,
    choices,
    pace: speaker?.voice.pace ?? content.npcs.get(talk.npc)?.voice.pace ?? 2,
  };
}

/** The portrait frame for a mood: the mood's own when the portrait has one, else `neutral`. */
export function portraitFrame(frames: readonly string[], mood: Mood | null): string {
  return mood !== null && frames.includes(mood) ? mood : 'neutral';
}

/** Letters typed per second at each `voice.pace`. */
export const LETTERS_PER_SECOND: Readonly<Record<number, number>> = { 1: 28, 2: 40, 3: 56 };

/** How many letters of a line `length` long are typed `elapsedMs` after it began, at `pace`. */
export function typedLength(length: number, elapsedMs: number, pace: number): number {
  const perSecond = LETTERS_PER_SECOND[pace] ?? LETTERS_PER_SECOND[2]!;
  return Math.min(length, Math.max(0, Math.floor((elapsedMs * perSecond) / 1_000)));
}

/** Something on the map a courier walks up to and uses: a character, a gathering spot, a station or a glide spot. */
export type Target = { readonly kind: 'npc' | 'spot' | 'station' | 'glide'; readonly id: string };

const idAt = (points: Readonly<Record<string, Point>>, tile: Point): string | null => Object.entries(points).find(([, at]) => samePoint(at, tile))?.[0] ?? null;

/** The character standing on `tile`, if any. */
export function npcAt(map: WorldMap, tile: Point): string | null {
  return idAt(map.npcs, tile);
}

const TARGET_POINTS: Readonly<Record<Target['kind'], (map: WorldMap) => Readonly<Record<string, Point>>>> = {
  npc: (map) => map.npcs,
  spot: (map) => map.spots,
  station: (map) => map.stations,
  glide: (map) => map.glides,
};

/** The character, gathering spot, station or glide spot on `tile`, if any. */
export function targetAt(map: WorldMap, tile: Point): Target | null {
  for (const kind of ['npc', 'spot', 'station', 'glide'] as const) {
    const id = idAt(TARGET_POINTS[kind](map), tile);
    if (id !== null) return { kind, id };
  }
  return null;
}

/** Where a target stands on `map`, or null when it is not on it. */
export function targetTile(map: WorldMap, target: Target): Point | null {
  return TARGET_POINTS[target.kind](map)[target.id] ?? null;
}

/** The character on the tile your courier faces from `tile`, if any. */
export function facedNpc(map: WorldMap, tile: Point, facing: Direction): string | null {
  return npcAt(map, stepFrom(tile, facing));
}

/** The character, spot, station or glide spot on the tile your courier faces from `tile`, if any. */
export function facedTarget(map: WorldMap, tile: Point, facing: Direction): Target | null {
  return targetAt(map, stepFrom(tile, facing));
}

/**
 * Where to stand to talk to `npc` from `from`: `from` itself when already beside them, else the
 * free neighbour of theirs that `standBeside` picks. Null when none is.
 */
export function talkSpot(map: WorldMap, from: Point, npc: string, canReach: (tile: Point) => boolean): Point | null {
  const at = map.npcs[npc];
  if (!at) return null;
  if (npcInReach(map, from, npc)) return from;
  return standBeside(map, from, at, canReach);
}

/**
 * Where to stand to use what is on `at` from `from`: `from` itself when it is next to `at`, not
 * diagonally, else the free neighbour of `at` with the cheapest walk (core `pathCost`, so one
 * out of the tall grass wins unless it is much further) that `canReach` accepts. Null when none is.
 */
export function standBeside(map: WorldMap, from: Point, at: Point, canReach: (tile: Point) => boolean): Point | null {
  if (Math.abs(from.x - at.x) + Math.abs(from.y - at.y) === 1) return from;
  const spots = DIRECTIONS.map((direction) => stepFrom(at, direction)).flatMap((tile) => {
    if (!isWalkable(map, tile) || !canReach(tile)) return [];
    const path = findPath(map, from, tile);
    return path ? [{ tile, cost: pathCost(map, path) }] : [];
  });
  return spots.toSorted((a, b) => a.cost - b.cost)[0]?.tile ?? null;
}

/** The way a character on `from` turns to look at someone on `to`, by the longer axis. */
export function facingToward(from: Point, to: Point): Direction {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy < 0 ? 'up' : 'down';
}

export type HeadMark = NpcMark['mark'];

/**
 * The marks over characters' heads: core's `npcMarks`, and for a player with no creature yet a
 * new-quest mark on the character who offers the starter, so a new player knows whom to see. A
 * character with a delivery from the job `board` that the bag holds all of gets a turn-in mark.
 */
export function headMarks(progress: ProgressMessage | null, story: StoryProgress | null, content: StoryContent, board: readonly BoardJob[] | null = null): ReadonlyMap<string, HeadMark> {
  if (!progress || !story) return new Map();
  // Storage comes only at a shrine; the marks look only at the team, the story and the board's
  // jobs, so the board's seed and counts, which the client never gets, can be anything.
  const full = { ...progress, storage: [], story, skills: [], jobs: board ? { seed: 0, drawn: 0, done: 0, board: [...board] } : null };
  if (progress.needsStarter) {
    const goal = nextGoal(full, content);
    return new Map(goal?.kind === 'starter' ? [[goal.npc, 'newQuest' as const]] : []);
  }
  return new Map(npcMarks(full, content).map(({ npc, mark }) => [npc, mark]));
}

/** The character a new player should go to for their first creature, or null once they have one. */
export function starterNpc(progress: ProgressMessage | null, story: StoryProgress | null, content: StoryContent): string | null {
  if (!progress?.needsStarter || !story) return null;
  const goal = nextGoal({ ...progress, storage: [], story, skills: [], jobs: null }, content);
  return goal?.kind === 'starter' ? goal.npc : null;
}
