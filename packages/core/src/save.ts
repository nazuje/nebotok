import { z } from 'zod';
import { ContentId, LanguageSchema } from './content.ts';
import { DirectionSchema } from './grid.ts';
import { defaultLoadout, type LoadoutContent } from './loadout.ts';
import { MapId } from './map.ts';
import { CourierName } from './profile.ts';

/** The version `createSave` writes. Raise it only together with a migration from the version before. */
export const SAVE_VERSION = 9;

/** How many creatures a player's storage holds, besides the team of up to 6. */
export const STORAGE_LIMIT = 200;
export const NICKNAME_MAX = 16;

const SaveDataV1 = z.strictObject({
  name: z.string().trim().min(1).max(40),
  language: LanguageSchema,
  createdAt: z.iso.datetime(),
});

const Tile = z.number().int().min(0).max(1_023);

/** v2 adds where the player stood when they left. null means they have not been placed yet. */
const SaveDataV2 = z.strictObject({
  name: z.string().trim().min(1).max(40),
  language: LanguageSchema,
  createdAt: z.iso.datetime(),
  position: z.strictObject({ map: MapId, x: Tile, y: Tile, facing: DirectionSchema }).nullable(),
});

const uniqueIds = (ids: readonly string[]) => new Set(ids).size === ids.length;

/**
 * One creature a player owns, as v3 saves it. `hp` is its health now (0 when fainted); `xp` is the
 * experience gained since it reached `level`; `moves` are the one to four it knows, in slot order.
 */
const CreatureV3 = z.strictObject({
  species: ContentId,
  level: z.number().int().min(1).max(100),
  xp: z.number().int().min(0).max(10_000_000),
  hp: z.number().int().min(0).max(1_023),
  moves: z.array(ContentId).min(1).max(4).refine(uniqueIds, 'a creature knows each move once'),
  nickname: z.string().trim().min(1).max(NICKNAME_MAX).optional(),
});

/**
 * v3 adds creatures, treats and shrines. `team` is the up to 6 creatures that battle, in order;
 * `storage` the rest. Both empty means the player has not chosen a starter yet. `inventory` holds
 * each item id once, with how many. `lastShrine` is where they wake after their team faints (null:
 * the map's player spawn). `seen` and `befriended` are species ids, each once.
 */
const SaveDataV3 = z.strictObject({
  name: z.string().trim().min(1).max(40),
  language: LanguageSchema,
  createdAt: z.iso.datetime(),
  position: z.strictObject({ map: MapId, x: Tile, y: Tile, facing: DirectionSchema }).nullable(),
  team: z.array(CreatureV3).max(6),
  storage: z.array(CreatureV3).max(STORAGE_LIMIT),
  inventory: z
    .array(z.strictObject({ item: ContentId, count: z.number().int().min(1).max(999) }))
    .max(500)
    .refine((entries) => uniqueIds(entries.map((entry) => entry.item)), 'each item appears once'),
  lastShrine: z.strictObject({ map: MapId, shrine: ContentId }).nullable(),
  seen: z.array(ContentId).max(1_000).refine(uniqueIds, 'each species appears once'),
  befriended: z.array(ContentId).max(1_000).refine(uniqueIds, 'each species appears once'),
});

/** Quests a player can have going at once, and how many quest ids and story flags a save keeps. */
export const MAX_ACTIVE_QUESTS = 50;
export const MAX_STORY_IDS = 1_000;

/**
 * One quest a player is doing, as v4 saves it: `step` is the index of the current step in the
 * quest's `steps`, and `count` the progress on it (battles won, creatures befriended) since it began.
 */
const QuestProgressV4 = z.strictObject({
  quest: ContentId,
  step: z.number().int().min(0).max(49),
  count: z.number().int().min(0).max(999),
});

/** A player's story: the quests going on, the quests done and the story flags set. Each id once. */
const StoryV4 = z
  .strictObject({
    active: z
      .array(QuestProgressV4)
      .max(MAX_ACTIVE_QUESTS)
      .refine((entries) => uniqueIds(entries.map((entry) => entry.quest)), 'each quest appears once'),
    done: z.array(ContentId).max(MAX_STORY_IDS).refine(uniqueIds, 'each quest appears once'),
    flags: z.array(ContentId).max(MAX_STORY_IDS).refine(uniqueIds, 'each flag appears once'),
  })
  .refine((story) => story.active.every((entry) => !story.done.includes(entry.quest)), 'a quest is active or done, not both');

/**
 * v4 adds the story. Ids the content no longer has stay in the save until `pruneStory` drops them
 * when it is loaded; a later version may reset the placeholder story and keep everything else.
 */
const SaveDataV4 = z.strictObject({ ...SaveDataV3.shape, story: StoryV4 });

/** Skills a save can list, and jobs a board can hold. */
export const MAX_SAVED_SKILLS = 20;
export const MAX_BOARD_JOBS = 5;
const JobNumber = z.number().int().min(1).max(2 ** 31 - 1);

/**
 * A skill's level, as v5 saves it: `xp` is the experience since reaching `level`, as creatures
 * keep it, so a later change to the curve never takes a level away. A skill not listed is level 1.
 */
const SkillLevelV5 = z.strictObject({ skill: ContentId, level: z.number().int().min(1).max(99), xp: z.number().int().min(0).max(1_000_000) });

/** One job on the board: `job` is its number (the draw it came from), `progress` how many of `count` are done, `to` the character a delivery goes to. */
const BoardJobV5 = z
  .strictObject({ job: JobNumber, template: ContentId, item: ContentId, count: z.number().int().min(1).max(999), to: ContentId.nullable(), progress: z.number().int().min(0).max(999) })
  .refine((job) => job.progress <= job.count, 'a job is never past its count');

/**
 * The job board, once opened: job `n` is drawn from an RNG seeded by `seed` and `n`, `drawn` jobs so
 * far, `done` of them finished. Each job number once.
 */
const JobsV5 = z
  .strictObject({
    seed: z.number().int().min(0).max(0xffffffff),
    drawn: z.number().int().min(0).max(2 ** 31 - 1),
    done: z.number().int().min(0).max(2 ** 31 - 1),
    board: z.array(BoardJobV5).max(MAX_BOARD_JOBS),
  })
  .refine((jobs) => uniqueIds(jobs.board.map((job) => String(job.job))), 'each job appears once')
  .refine((jobs) => jobs.done <= jobs.drawn && jobs.board.every((job) => job.job <= jobs.drawn), 'jobs are numbered up to the ones drawn');

/** v5 adds skills and the job board (null until the player first opens it). Spot rests are not saved. */
const SaveDataV5 = z.strictObject({
  ...SaveDataV4.shape,
  skills: z
    .array(SkillLevelV5)
    .max(MAX_SAVED_SKILLS)
    .refine((entries) => uniqueIds(entries.map((entry) => entry.skill)), 'each skill appears once'),
  jobs: JobsV5.nullable(),
});

/**
 * The player's own settings, kept with them so they follow the player to any device: `readToMe`
 * plays talk lines and quest hints aloud by themselves (a speaker button plays them either way).
 */
const SettingsV6 = z.strictObject({ readToMe: z.boolean() });

/** v6 adds the player's settings. */
const SaveDataV6 = z.strictObject({ ...SaveDataV5.shape, settings: SettingsV6 });

/**
 * A creature's loadout, as v7 saves it: the move on each arena button (quick, special, ultimate), or
 * null for an empty one. Which moves suit which button depends on content, so the save repair checks
 * that (`repairLoadout`), not the schema.
 */
const LoadoutV7 = z.tuple([ContentId.nullable(), ContentId.nullable(), ContentId.nullable()]);

/** One creature a player owns, as v7 saves it: v3's, with its loadout. `moves` stays while turn battles live. */
const CreatureV7 = z.strictObject({ ...CreatureV3.shape, loadout: LoadoutV7 });

/** The player's settings since v7: `turtle` is their own easier arena setting (docs/arena.md, "The turtle setting"). */
const SettingsV7 = z.strictObject({ readToMe: z.boolean(), turtle: z.boolean() });

/** v7 gives every creature a loadout and adds the turtle setting. */
const SaveDataV7 = z.strictObject({
  ...SaveDataV6.shape,
  team: z.array(CreatureV7).max(6),
  storage: z.array(CreatureV7).max(STORAGE_LIMIT),
  settings: SettingsV7,
});

/** The player's settings since v8: `sounds` plays sound effects and haptics; "Read to me" stays apart. */
const SettingsV8 = z.strictObject({ readToMe: z.boolean(), turtle: z.boolean(), sounds: z.boolean() });

/** v8 adds the sounds setting. */
const SaveDataV8 = z.strictObject({ ...SaveDataV7.shape, settings: SettingsV8 });

/**
 * One creature a player owns, as v9 saves it: v7's, with its `firstFriend`, the name of the courier
 * who gave it away the first time it was traded. It is set once and never changed (core `applyTrade`).
 */
const CreatureV9 = z.strictObject({ ...CreatureV7.shape, firstFriend: CourierName.optional() });

/** v9 lets a creature remember its first friend. */
const SaveDataV9 = z.strictObject({
  ...SaveDataV8.shape,
  team: z.array(CreatureV9).max(6),
  storage: z.array(CreatureV9).max(STORAGE_LIMIT),
});

export const CreatureInstance = CreatureV9;
export type CreatureInstance = z.infer<typeof CreatureInstance>;
export const Loadout = LoadoutV7;
export type Loadout = z.infer<typeof Loadout>;
export const StoryProgress = StoryV4;
export type StoryProgress = z.infer<typeof StoryProgress>;
export type QuestProgress = StoryProgress['active'][number];
export const SkillLevel = SkillLevelV5;
export type SkillLevel = z.infer<typeof SkillLevel>;
export const BoardJob = BoardJobV5;
export type BoardJob = z.infer<typeof BoardJob>;
export const JobsProgress = JobsV5;
export type JobsProgress = z.infer<typeof JobsProgress>;
export const PlayerSettings = SettingsV8;
export type PlayerSettings = z.infer<typeof PlayerSettings>;
export const SaveData = SaveDataV9;
export type SaveData = z.infer<typeof SaveData>;
export type SaveFile = { readonly v: typeof SAVE_VERSION; readonly data: SaveData };

/** How the data of each version looked, so an old save is checked before it is upgraded. */
export const SAVE_SCHEMAS: Readonly<Record<number, z.ZodType>> = {
  1: SaveDataV1,
  2: SaveDataV2,
  3: SaveDataV3,
  4: SaveDataV4,
  5: SaveDataV5,
  6: SaveDataV6,
  7: SaveDataV7,
  8: SaveDataV8,
  9: SaveDataV9,
};

/** A migration reads the content it needs, such as which moves suit which arena button, as an argument. */
export type Migration = (data: unknown, content: LoadoutContent) => unknown;

/** `migrations[n]` turns version n data into version n + 1 data. */
export const migrations: Readonly<Record<number, Migration>> = {
  // A v1 player has never been placed on a map, so they start at the spawn.
  1: (data) => ({ ...(data as z.infer<typeof SaveDataV1>), position: null }),
  // A v2 player has no creatures yet: like a new player, they choose a starter and get its treats.
  2: (data) => ({ ...(data as z.infer<typeof SaveDataV2>), team: [], storage: [], inventory: [], lastShrine: null, seen: [], befriended: [] }),
  // A v3 player has started no quest yet; their creatures, items and shrine stay as they are.
  3: (data) => ({ ...(data as z.infer<typeof SaveDataV3>), story: { active: [], done: [], flags: [] } }),
  // A v4 player has every skill at level 1 and has never opened the job board.
  4: (data) => ({ ...(data as z.infer<typeof SaveDataV4>), skills: [], jobs: null }),
  // Sound never plays unasked, so a v5 player has "Read to me" off until they turn it on.
  5: (data) => ({ ...(data as z.infer<typeof SaveDataV5>), settings: { readToMe: false } }),
  // Each creature gets the default loadout: on each button its level has unlocked, the first move of
  // that kind it has learned by its level, even one it forgot in a turn battle. The turtle setting starts off.
  6: (data, content) => {
    const old = data as z.infer<typeof SaveDataV6>;
    const equip = (creature: z.infer<typeof CreatureV3>) => ({ ...creature, loadout: defaultLoadout(creature, content) });
    return { ...old, team: old.team.map(equip), storage: old.storage.map(equip), settings: { ...old.settings, turtle: false } };
  },
  // Game sounds are on for every player, as for a new one; the speaker in the settings turns them off.
  7: (data) => {
    const old = data as z.infer<typeof SaveDataV7>;
    return { ...old, settings: { ...old.settings, sounds: true } };
  },
  // No creature has been traded yet, so none has a first friend: a v8 save is a v9 save as it is.
  8: (data) => data as z.infer<typeof SaveDataV8>,
};

/**
 * A new player's settings: "Read to me" is on, so a child who can't read hears the game from the
 * first talk (readers switch it off), fights are not made easier, and game sounds are on. Every
 * save since v6 holds its own `readToMe`, so this reaches only players with no save yet.
 */
export function defaultSettings(): PlayerSettings {
  return { readToMe: true, turtle: false, sounds: true };
}

const Envelope = z.object({ v: z.number().int().min(1), data: z.unknown() });

export class SaveError extends Error {
  override name = 'SaveError';
}

export function createSave(data: SaveData): SaveFile {
  return { v: SAVE_VERSION, data: SaveData.parse(data) };
}

/** A save of any version, checked and upgraded to SAVE_VERSION. `content` is today's: see `Migration`. */
export function migrateSave(raw: unknown, content: LoadoutContent): SaveFile {
  const envelope = Envelope.safeParse(raw);
  if (!envelope.success) throw new SaveError(`not a save file: ${envelope.error.issues[0]?.message ?? 'bad shape'}`);
  const { v } = envelope.data;
  if (v > SAVE_VERSION) throw new SaveError(`save version ${v} is newer than this game (${SAVE_VERSION})`);

  const own = SAVE_SCHEMAS[v];
  if (!own) throw new SaveError(`no schema for save version ${v}`);
  const checked = own.safeParse(envelope.data.data);
  if (!checked.success) throw new SaveError(`save version ${v} is damaged: ${checked.error.issues[0]?.message ?? 'bad data'}`);

  let data: unknown = checked.data;
  for (let from = v; from < SAVE_VERSION; from += 1) {
    const step = migrations[from];
    if (!step) throw new SaveError(`no migration from save version ${from}`);
    data = step(data, content);
  }
  return { v: SAVE_VERSION, data: SaveData.parse(data) };
}
