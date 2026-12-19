import {
  goalIsland,
  goalTile as goalTileIn,
  glidesTo,
  nextGoal,
  SERVER_MESSAGES,
  type Goal,
  type GoalSearch,
  type Language,
  type PictureId,
  type Point,
  type ProgressMessage,
  type QuestChanged,
  type SkillsMessage,
  type StoryMessage,
  type WorldMap,
} from '@nebotok/core';
import { createBagScreen } from './bag-screen.ts';
import type { WorldRoom } from './connection.ts';
import { element } from './dom.ts';
import { createStoryButtons } from './hud.ts';
import { ISLANDS } from './islands.ts';
import { createJournalScreen } from './journal-screen.ts';
import { createQuestToast, questHint, type NewsLines, type NewsPicture, type NewsSaid, type NewsTone, type QuestToastState } from './quest-toast.ts';
import { speakerButton } from './speaker-button.ts';
import type { SoundPlayer } from './sound.ts';
import { questSound } from './sounds-world.ts';
import type { Speech } from './speech.ts';
import { STORY, storyProgress } from './story-content.ts';
import { text } from './strings.ts';

/** A screen over the world that the bag and the journal put up. */
export type StoryOverlay = 'bag' | 'journal';

export type StoryOptions = {
  language(): Language;
  /** Something else is in front of the world (a battle, the starter, the profile list), so the bag and journal stay shut. */
  blocked(): boolean;
  /** The map and your own courier's tile on it, as the server last said, once both are known. */
  standing(): { map: WorldMap; tile: Point } | null;
  /** Every island's map loaded so far, for a goal on another island. */
  maps(): readonly WorldMap[];
  /** The player's skills, as the server last sent them. */
  skills(): SkillsMessage | null;
  /** The spots resting for this player now, in id order. */
  resting(): readonly string[];
  /** Shows the player a tile on the map: the compass, and the journal's "Where next?". */
  lookAt(tile: Point): void;
  /** Which overlay is up changed, so the page shows another screen and input may change. */
  changed(): void;
  /** Reads a new quest banner's hint aloud, and again from its speaker button, and news' own line. */
  speech: Speech;
  /** Plays each toast's sound as it shows: a new quest, a step done, a quest's fanfare, and the news' own. */
  sound: Pick<SoundPlayer, 'play'>;
  /** Where the compass points instead of the story's goal while something more pressing needs the player (the great storm), or null. */
  compassOverride?(): GoalPlace | null;
  /** Quest changes wait to show while this holds (the great storm arriving or calmed), and other news goes first. */
  questsHeld?(): boolean;
};

export type TestStory = {
  story: StoryMessage | null;
  /** The journal has news the player has not opened it for. */
  journalNews: boolean;
  questToast: QuestToastState | null;
  /** The tile the compass button shows, while it is on screen. */
  compass: Point | null;
  /** The island the goal is on when it is another one, whose glide spot the compass shows instead; else null. */
  compassIsland: string | null;
  /** The item the bag shows about, if the bag is open. */
  bag: { selected: string | null } | null;
  journal: { unfolded: string[]; goal: Point | null } | null;
};

export type Story = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Called every frame. */
  frame(): void;
  overlay(): StoryOverlay | null;
  /** Forgets the player's story, as when they leave the world. */
  reset(): void;
  /** Shows other news in the quest toast's queue, led by a picture when it has one, with the sound it plays and the line read aloud as it shows. */
  news(lines: NewsLines, tone: NewsTone, picture?: NewsPicture, sound?: string, said?: NewsSaid): void;
  /** The story's flags, as the server last sent them; none before. */
  flags(): readonly string[];
  snapshot(): TestStory;
};

/**
 * The bag, the journal and the quest toasts: the `progress`, `story` and `quest.changed` messages
 * from the server (docs/protocol.md "Talking, quests and the bag"), the two HUD buttons, and the
 * screens they open over the world.
 */
export function createStory(options: StoryOptions): Story {
  let progress: ProgressMessage | null = null;
  let saved: StoryMessage | null = null;
  let overlay: StoryOverlay | null = null;
  let news = false;

  const current = () => (progress ? storyProgress(progress, saved, options.skills()) : null);
  const { speech } = options;
  const toast = createQuestToast(element<HTMLElement>('.quest-toast'), options.language, {
    speaker: (change, language) => {
      const hint = questHint(change, language);
      return hint !== null && speech.has(null, hint) ? speakerButton('quest-speaker', text('speech.play', language), () => speech.say(null, hint)) : null;
    },
    shown: (change, language) => {
      const hint = questHint(change, language);
      if (hint !== null) speech.onHint(hint);
    },
    say: (words) => speech.onHint(words),
    play: (sound) => options.sound.play(sound),
    story: () => saved,
    held: () => options.questsHeld?.() ?? false,
  });
  const close = () => open(null);
  const bag = createBagScreen(element<HTMLElement>('#bag'), { language: options.language, progress: current, closed: close });
  const placeOf = (goal: Goal): GoalPlace | null => {
    const standing = options.standing();
    if (!standing) return null;
    const resting = new Set(options.resting());
    return goalPlace(goal, standing.map, options.maps(), { from: standing.tile, usable: (spot) => spotUsable(spot, options.skills()), resting: (spot) => resting.has(spot) });
  };
  const tileOf = (goal: Goal): Point | null => placeOf(goal)?.tile ?? null;
  const journal = createJournalScreen(element<HTMLElement>('#journal'), {
    language: options.language,
    progress: () => (saved ? current() : null),
    skills: options.skills,
    goalTile: tileOf,
    whereNext: (tile) => {
      close();
      options.lookAt(tile);
    },
    closed: close,
  });
  // The compass's goal is worked out again only when what it is worked out from changed (`compassKey`).
  let compassFrom: readonly unknown[] = [];
  let compassPlace: GoalPlace | null = null;
  function compassGoal(): GoalPlace | null {
    const from = compassKey({ progress, saved, skills: options.skills(), standing: options.standing(), maps: options.maps(), resting: options.resting() });
    if (sameCompassKey(from, compassFrom)) return compassPlace;
    compassFrom = from;
    const story = saved ? current() : null;
    const goal = story ? nextGoal(story, STORY) : null;
    compassPlace = goal ? placeOf(goal) : null;
    return compassPlace;
  }
  let compass: GoalPlace | null = null;
  const buttons = createStoryButtons({
    bag: () => open('bag'),
    journal: () => open('journal'),
    whereNext: () => {
      if (compass) options.lookAt(compass.tile);
    },
  });

  function open(next: StoryOverlay | null) {
    if (next !== null && (options.blocked() || progress === null)) return;
    // Opening the journal reads the news, so its toasts have said what they had to.
    if (next === 'journal') {
      news = false;
      toast.clear();
    }
    if (next === overlay) return;
    overlay = next;
    if (next === 'bag') bag.open();
    else bag.close();
    if (next === 'journal') journal.open();
    else journal.close();
    options.changed();
  }

  function changedQuest(change: QuestChanged) {
    toast.show(change, questSound(change));
    if (overlay !== 'journal') news = true;
  }

  return {
    joined: (room) => {
      const stops = [
        room.onMessage(SERVER_MESSAGES.progress, (message: ProgressMessage) => {
          progress = message;
        }),
        room.onMessage(SERVER_MESSAGES.story, (message: StoryMessage) => {
          saved = message;
        }),
        room.onMessage(SERVER_MESSAGES.questChanged, changedQuest),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
    frame: () => {
      if (overlay !== null && options.blocked()) close();
      compass = overlay === null && !options.blocked() ? (options.compassOverride?.() ?? compassGoal()) : null;
      buttons.render(progress !== null, news, compass !== null, options.language(), islandPicture(compass?.island ?? null));
      bag.render();
      journal.render();
      toast.render(overlay === null && !options.blocked());
    },
    overlay: () => overlay,
    reset: () => {
      progress = null;
      saved = null;
      news = false;
      toast.clear();
      close();
    },
    news: (lines, tone, picture, sound, said) => toast.news(lines, tone, picture, sound, said),
    flags: () => saved?.flags ?? [],
    snapshot: () => ({
      story: saved,
      journalNews: news,
      questToast: toast.state(),
      compass: compass?.tile ?? null,
      compassIsland: compass?.island ?? null,
      bag: overlay === 'bag' ? bag.state() : null,
      journal: overlay === 'journal' ? journal.state() : null,
    }),
  };
}

/** What the compass's goal is worked out from: the story, the skills, where the player stands and which spots rest. */
export type CompassInputs = {
  readonly progress: ProgressMessage | null;
  readonly saved: StoryMessage | null;
  readonly skills: SkillsMessage | null;
  readonly standing: { map: WorldMap; tile: Point } | null;
  readonly maps: readonly WorldMap[];
  readonly resting: readonly string[];
};

/**
 * The compass's inputs as values to compare one by one (`sameCompassKey`). The resting spots go in
 * as one string, so a new list of the same spots each frame is no change, while a spot starting or
 * stopping its rest is one.
 */
export function compassKey(inputs: CompassInputs): readonly unknown[] {
  const { standing } = inputs;
  return [inputs.progress, inputs.saved, inputs.skills, standing?.map, standing?.tile.x, standing?.tile.y, inputs.maps, inputs.resting.join(' ')];
}

/** Whether two compass keys are the same, so the compass's goal stays as it was. */
export function sameCompassKey(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, at) => value === b[at]);
}

/** Whether the player's skill level is high enough for a spot. */
export function spotUsable(spot: string, skills: SkillsMessage | null): boolean {
  const found = STORY.skills?.spots.get(spot);
  if (!found) return false;
  const level = skills?.skills.find((entry) => entry.skill === found.skill)?.level ?? 1;
  return level >= found.level;
}

/** Where on `map` the player goes for a goal (core `goalTile`), with this page's story content. */
export function goalTile(goal: Goal, map: WorldMap, near?: GoalSearch): Point | null {
  return goalTileIn(goal, map, STORY, near);
}

/** Where the compass points for a goal, and the island it is on when that is not the one the player stands on. */
export type GoalPlace = { readonly tile: Point; readonly island: string | null };

/**
 * Where the compass and the journal point for a goal: its tile on `here`, the map the player
 * stands on, else the nearest glide spot on `here` towards the first other island whose map has
 * it, with that island. Null when it is on no map, or no glide spot here reaches its island.
 */
export function goalPlace(goal: Goal, here: WorldMap, maps: readonly WorldMap[], near?: GoalSearch): GoalPlace | null {
  const tile = goalTile(goal, here, near);
  if (tile) return { tile, island: null };
  const mapId = goalIsland(goal, maps.filter((map) => map.id !== here.id), STORY);
  const island = ISLANDS.find((each) => each.map === mapId);
  if (!island) return null;
  const from = near?.from;
  const distance = (at: Point) => (from ? Math.abs(at.x - from.x) + Math.abs(at.y - from.y) : 0);
  const spot = glidesTo(here, island.id)
    .flatMap((glide) => here.glides[glide] ?? [])
    .toSorted((a, b) => distance(a) - distance(b))[0];
  return spot ? { tile: { x: spot.x, y: spot.y }, island: island.id } : null;
}

/** The picture of the island with id `id`, or null. */
function islandPicture(id: string | null): PictureId | null {
  return ISLANDS.find((island) => island.id === id)?.picture ?? null;
}
