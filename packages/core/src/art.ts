import { z } from 'zod';
import type { ArenaKind, ArenaShape } from './arena-shapes.ts';

/**
 * Placeholder art as data. Each sprite is `content/art/<kind>/<name>.json`, and its id is
 * `<kind>/<name>`. A sprite is either drawn in its file (a palette and rows of characters, one
 * character per pixel), a recolour of another drawn sprite, or a PNG in `content/art/png/` with its
 * frames side by side. `docs/art.md` is the guide.
 */

export const SPRITE_KINDS = ['tiles', 'couriers', 'creatures', 'icons', 'backgrounds', 'items', 'weather', 'characters', 'portraits', 'effects', 'spots', 'stations', 'actions', 'games', 'skills', 'pictures'] as const;
export type SpriteKind = (typeof SPRITE_KINDS)[number];

/** "." is always transparent, so it can never be a palette colour. */
export const TRANSPARENT = '.';
export const MAX_COLOURS = 16;
const MAX_SIDE = 64;
const MAX_FRAMES = 64;
const MAX_ANIMATIONS = 16;

/** The facings the courier is drawn in. Facing left is facing right, mirrored. */
export const COURIER_FACINGS = ['down', 'up', 'right'] as const;
export type CourierFacing = (typeof COURIER_FACINGS)[number];
export const COURIER_POSES = ['stand', 'step-a', 'step-b'] as const;
export type CourierPose = (typeof COURIER_POSES)[number];
export const courierFrame = (facing: CourierFacing, pose: CourierPose) => `${facing}-${pose}`;
export const courierWalk = (facing: CourierFacing) => `walk-${facing}`;
/** The courier drawn for an avatar id that has no sprite of its own. */
export const DEFAULT_COURIER = 'couriers/courier';

/**
 * The picture kit: small pictures that say on screen what words would, for players who cannot read
 * yet. `arrow` points right; the game mirrors it to point left. The arena's pictures follow: a shape
 * picture for each arena shape, a corner mark for each kind, the fight's and duel's buttons, and
 * `digits`, one frame per digit. Then trading's pictures, and one picture for each emote and phrase of
 * content/together.json (trading's swap screen uses `swap`). Then gliding's: the glide spot on the
 * map, and the picture of each island in world.json. Last, storm events': a wisp and a gust drifting
 * on the map (each with a `drift` animation), the storm cloud and the rainbow after it. The great
 * storm's sit on their own line after trading's: its nameless swirl, Oblakojed's storm face, the
 * eye, a lit spot to stand in, a beam of shrine light and a glowing shrine.
 */
export const PICTURES = [
  'check', 'cross', 'heart', 'lock', 'clock', 'trophy', 'arrow', 'again', 'envelope', 'compass', 'footprints', 'bag-full', 'stamp', 'star-burst', 'speaker', 'flag', 'cloud-off', 'exclamation', 'puff', 'plus', 'minus', 'grown-up',
  'shape-bolt', 'shape-spray', 'shape-cone', 'shape-snare', 'shape-lunge', 'shape-burst', 'shape-puddle', 'shape-shield', 'shape-strike', 'shape-wall', 'shape-freeze', 'shape-zone', 'shape-weather',
  'kind-quick', 'kind-special', 'kind-ultimate',
  'dash', 'treat', 'swap', 'leave', 'turtle', 'digits', 'challenge', 'watch', 'even-match', 'level-badge', 'ring-out', 'team-three',
  'trade', 'ready', 'gift',
  'great-swirl', 'oblakojed-storm', 'storm-eye', 'light-spot', 'light-beam', 'shrine-light',
  'emote-wave', 'emote-laugh', 'emote-dance', 'emote-jump', 'emote-thumbs-up', 'emote-sleepy', 'emote-cheer', 'emote-shrug', 'emote-heart',
  'phrase-hi', 'phrase-come-here', 'phrase-follow-me', 'phrase-look', 'phrase-help', 'phrase-thank-you', 'phrase-good-game', 'phrase-want-to-trade',
  'glide', 'island-post', 'island-vetrnica', 'island-kapljica', 'island-ivje', 'island-meglica',
  'storm-wisp', 'storm-gust', 'storm-cloud', 'rainbow', 'bell',
] as const;
export type PictureId = (typeof PICTURES)[number];

/** Each arena shape's picture, drawn in the tint keys so a move's type colours it (`tintSprite`). */
export const SHAPE_PICTURES: Readonly<Record<ArenaShape, PictureId>> = {
  bolt: 'shape-bolt',
  spray: 'shape-spray',
  cone: 'shape-cone',
  snare: 'shape-snare',
  lunge: 'shape-lunge',
  burst: 'shape-burst',
  puddle: 'shape-puddle',
  shield: 'shape-shield',
  strike: 'shape-strike',
  wall: 'shape-wall',
  freeze: 'shape-freeze',
  zone: 'shape-zone',
  weather: 'shape-weather',
};

/** The mark in the corner of a move's button that says its kind. */
export const KIND_PICTURES: Readonly<Record<ArenaKind, PictureId>> = { quick: 'kind-quick', special: 'kind-special', ultimate: 'kind-ultimate' };

/** The frames of `pictures/digits`, by the digit each draws. */
export const DIGIT_FRAMES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] as const;

/**
 * The palette keys a shape picture draws in its move's type colours: the light, main and dark shade,
 * the keys creature sprites use for their weather's colours too.
 */
export const TINT_KEYS = { light: 'l', main: 'b', dark: 'd' } as const;

/** The sprite each kind of content needs, by its id. */
export const spriteFor = {
  avatar: (id: string) => `couriers/${id}`,
  species: (id: string) => `creatures/${id}`,
  /** The small picture of a species for the world, lists and menus. */
  speciesIcon: (id: string) => `icons/${id}`,
  weather: (id: string) => `backgrounds/${id}`,
  /** The small picture of a weather type, beside its name on the battle field. */
  weatherIcon: (id: string) => `weather/${id}`,
  item: (id: string) => `items/${id}`,
  /** A character standing on the map, `down`, `up` and `right` (left is right, mirrored). */
  npc: (id: string) => `characters/${id}`,
  /** A character's face beside their lines: `neutral`, and a frame per mood it has. */
  portrait: (id: string) => `portraits/${id}`,
  /** The picture of a story cue. */
  cue: (id: string) => `effects/${id}`,
  /** A gathering spot on the map, by its `look`: `ready`, and `resting` while it rests for you. */
  spot: (look: string) => `spots/${look}`,
  /** A station on the map (a cooking pot, the job board), by its `look`. */
  station: (look: string) => `stations/${look}`,
  /** What a courier doing a skill shows beside them, by skill id: an animation `play`. */
  action: (skill: string) => `actions/${skill}`,
  /** A skill's icon, by skill id. */
  skill: (skill: string) => `skills/${skill}`,
  /** A picture of the picture kit. */
  picture: (id: PictureId) => `pictures/${id}`,
} as const;

/** The pictures of each tiny game, and the frames each needs beyond its kind's own. */
export const GAME_SPRITES: Readonly<Record<'dip' | 'sparkle' | 'marker', readonly { readonly id: string; readonly frames: readonly string[] }[]>> = {
  dip: [{ id: 'games/float', frames: ['still', 'dip'] }],
  sparkle: [{ id: 'games/sparkle', frames: [] }],
  marker: [{ id: 'games/marker', frames: [] }],
};

type KindRule = { readonly sizes: readonly (readonly [number, number])[]; readonly frames: readonly string[]; readonly animations: readonly string[] };

/** The sizes each kind may be, and the frames and animations the game asks every sprite of it for. */
export const SPRITE_RULES: Readonly<Record<SpriteKind, KindRule>> = {
  tiles: { sizes: [[16, 16]], frames: [], animations: [] },
  couriers: {
    sizes: [[16, 16]],
    frames: COURIER_FACINGS.flatMap((facing) => COURIER_POSES.map((pose) => courierFrame(facing, pose))),
    animations: COURIER_FACINGS.map(courierWalk),
  },
  creatures: { sizes: [[32, 32], [48, 48]], frames: ['front', 'back'], animations: [] },
  icons: { sizes: [[16, 16]], frames: [], animations: [] },
  backgrounds: { sizes: [[64, 36]], frames: [], animations: [] },
  items: { sizes: [[16, 16]], frames: [], animations: [] },
  weather: { sizes: [[16, 16]], frames: [], animations: [] },
  characters: { sizes: [[16, 16]], frames: [...COURIER_FACINGS], animations: [] },
  portraits: { sizes: [[32, 32]], frames: ['neutral'], animations: [] },
  effects: { sizes: [[64, 32]], frames: [], animations: [] },
  spots: { sizes: [[16, 16]], frames: ['ready', 'resting'], animations: [] },
  stations: { sizes: [[16, 16]], frames: [], animations: [] },
  actions: { sizes: [[16, 16]], frames: [], animations: ['play'] },
  games: { sizes: [[32, 32]], frames: [], animations: [] },
  skills: { sizes: [[16, 16]], frames: [], animations: [] },
  pictures: { sizes: [[16, 16]], frames: [], animations: [] },
};

const NAME = '[a-z][a-z0-9-]{0,31}';
export const SpriteId = z.string().regex(new RegExp(`^[a-z]+/${NAME}$`), 'sprite ids look like "tiles/grass"');
export const SPRITE_FILE = new RegExp(`^art/([a-z]+)/(${NAME})\\.json$`);
export const TILESET_FILE = new RegExp(`^art/tilesets/(${NAME})\\.json$`);
/** Real art: PNGs in `content/art/png/`, named by the sprites that use them. */
export const ART_PNG = /^art\/png\/([a-z0-9-]+(?:\/[a-z0-9-]+)*\.png)$/;

const FRAME_NAME = /^[a-z][a-z0-9-]{0,23}$/;
const FRAME_NAME_RULE = 'frame and animation names are short lowercase words, such as "step-a"';
const FrameName = z.string().regex(FRAME_NAME, FRAME_NAME_RULE);
/** One printable ASCII character other than ".", which is transparent. */
const PALETTE_KEY = /^[!-\-/-~]$/;

/** A record whose keys follow `pattern`, with `min` to `max` entries; zod's own key errors name no rule. */
function namedRecord<T extends z.ZodType>(values: T, pattern: RegExp, rule: (key: string) => string, [min, max]: readonly [number, number], noun: string) {
  return z.record(z.string(), values).superRefine((record, ctx) => {
    const keys = Object.keys(record);
    if (keys.length < min || keys.length > max) ctx.addIssue({ code: 'custom', message: `has ${min} to ${max} ${noun}, not ${keys.length}` });
    for (const key of keys) if (!pattern.test(key)) ctx.addIssue({ code: 'custom', message: rule(key), path: [key] });
  });
}

const Colour = z.string().regex(/^#[0-9a-f]{6}$/, 'colours look like #3a7bd5');

/** A weather type's light, main and dark colour, which tint the pictures of its moves. */
export const Tint = z.strictObject({ light: Colour, main: Colour, dark: Colour });
export type Tint = z.infer<typeof Tint>;
const Palette = namedRecord(Colour, PALETTE_KEY, (key) => `palette key "${key}" must be one character other than "."`, [1, MAX_COLOURS], 'colours');
const Side = z.number().int().min(1).max(MAX_SIDE);
const PngPath = z.string().regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*\.png$/, 'png names a file in content/art/png/, such as "tiles/grass.png"');

/** An animation plays its frames in order, each for its `ms`, and loops. */
const Animation = z
  .strictObject({ frames: z.array(FrameName).min(1).max(32), ms: z.array(z.number().int().min(16).max(10_000)).min(1).max(32) })
  .refine((animation) => animation.frames.length === animation.ms.length, 'an animation has one "ms" for each frame');
export type SpriteAnimation = z.infer<typeof Animation>;
const Animations = namedRecord(Animation, FRAME_NAME, (key) => `"${key}": ${FRAME_NAME_RULE}`, [0, MAX_ANIMATIONS], 'animations');

type Issue = { readonly path: (string | number)[]; readonly message: string };

function animationIssues(animations: Readonly<Record<string, SpriteAnimation>> | undefined, frames: readonly string[]): Issue[] {
  return Object.entries(animations ?? {}).flatMap(([name, animation]) =>
    animation.frames.flatMap((frame, at) => (frames.includes(frame) ? [] : [{ path: ['animations', name, 'frames', at], message: `animation "${name}" plays frame "${frame}", which this sprite does not have` }])),
  );
}

function addIssues(ctx: z.RefinementCtx, issues: readonly Issue[]): void {
  for (const { path, message } of issues) ctx.addIssue({ code: 'custom', message, path });
}

function pixelIssues(sprite: { width: number; height: number; palette: Record<string, string>; frames: Record<string, string[]> }): Issue[] {
  const issues: Issue[] = [];
  for (const [name, rows] of Object.entries(sprite.frames)) {
    if (rows.length !== sprite.height) issues.push({ path: ['frames', name], message: `frame "${name}" has ${rows.length} rows, not ${sprite.height}` });
    rows.forEach((row, y) => {
      if (row.length !== sprite.width) issues.push({ path: ['frames', name, y], message: `frame "${name}" row ${y} is ${row.length} wide, not ${sprite.width}` });
      const unknown = [...new Set(row)].filter((pixel) => pixel !== TRANSPARENT && !Object.hasOwn(sprite.palette, pixel));
      if (unknown.length) issues.push({ path: ['frames', name, y], message: `frame "${name}" row ${y} uses ${unknown.map((pixel) => `"${pixel}"`).join(', ')}, not in the palette` });
    });
  }
  return issues;
}

/** A sprite drawn in its file: every frame is `height` rows of `width` palette characters. */
export const PixelSprite = z
  .strictObject({
    width: Side,
    height: Side,
    palette: Palette,
    frames: namedRecord(z.array(z.string().max(MAX_SIDE)).min(1).max(MAX_SIDE), FRAME_NAME, (key) => `"${key}": ${FRAME_NAME_RULE}`, [1, MAX_FRAMES], 'frames'),
    animations: Animations.optional(),
  })
  .superRefine((sprite, ctx) => addIssues(ctx, [...pixelIssues(sprite), ...animationIssues(sprite.animations, Object.keys(sprite.frames))]));
export type PixelSprite = z.infer<typeof PixelSprite>;

/** Real art: a PNG of `frames.length` frames side by side, each `width` by `height`. */
export const PngSprite = z
  .strictObject({
    width: Side,
    height: Side,
    png: PngPath,
    frames: z.array(FrameName).min(1).max(MAX_FRAMES),
    animations: Animations.optional(),
  })
  .superRefine((sprite, ctx) => {
    sprite.frames.forEach((frame, at) => {
      if (sprite.frames.indexOf(frame) !== at) ctx.addIssue({ code: 'custom', message: `frame "${frame}" appears twice`, path: ['frames', at] });
    });
    addIssues(ctx, animationIssues(sprite.animations, sprite.frames));
  });
export type PngSprite = z.infer<typeof PngSprite>;

/** Another drawn sprite with some of its palette colours changed. */
export const RecolourSprite = z.strictObject({ recolour: SpriteId, palette: Palette });
export type RecolourSprite = z.infer<typeof RecolourSprite>;

/** A sprite as the game draws it: recolours already applied. */
export type Sprite = PixelSprite | PngSprite;
export type SpriteFile = Sprite | RecolourSprite;

export const isPngSprite = (sprite: Sprite): sprite is PngSprite => 'png' in sprite;
export const frameNames = (sprite: Sprite): readonly string[] => (isPngSprite(sprite) ? sprite.frames : Object.keys(sprite.frames));

function spriteSchemaOf(raw: unknown): z.ZodType<SpriteFile> {
  if (raw && typeof raw === 'object' && 'recolour' in raw) return RecolourSprite;
  if (raw && typeof raw === 'object' && 'png' in raw) return PngSprite;
  return PixelSprite;
}

export function parseSpriteFile(raw: unknown): SpriteFile {
  return spriteSchemaOf(raw).parse(raw);
}

const isKind = (kind: string): kind is SpriteKind => (SPRITE_KINDS as readonly string[]).includes(kind);

/** What a sprite of this id lacks for its kind: a size it may not be, or a frame the game asks for. */
export function spriteKindProblems(id: string, sprite: Sprite): string[] {
  const kind = id.split('/')[0] ?? '';
  if (!isKind(kind)) return [`"${kind}" is not a kind of sprite; use one of ${SPRITE_KINDS.join(', ')}`];
  const rule = SPRITE_RULES[kind];
  const problems: string[] = [];
  if (!rule.sizes.some(([width, height]) => sprite.width === width && sprite.height === height)) {
    problems.push(`${kind} sprites are ${rule.sizes.map(([width, height]) => `${width}×${height}`).join(' or ')}, not ${sprite.width}×${sprite.height}`);
  }
  const frames = frameNames(sprite);
  for (const frame of rule.frames) if (!frames.includes(frame)) problems.push(`${kind} sprites need a frame "${frame}"`);
  for (const animation of rule.animations) if (!sprite.animations?.[animation]) problems.push(`${kind} sprites need an animation "${animation}"`);
  return problems;
}

/** One sprite file. Recolours are checked against their base by `loadArt`. */
export function spriteFile(id: string): z.ZodType {
  return z.unknown().superRefine((raw, ctx) => {
    const kind = id.split('/')[0] ?? '';
    if (!isKind(kind)) {
      ctx.addIssue({ code: 'custom', message: `"${kind}" is not a kind of sprite; use one of ${SPRITE_KINDS.join(', ')}` });
      return;
    }
    const result = spriteSchemaOf(raw).safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path.map((key) => (typeof key === 'number' ? key : String(key))) });
      return;
    }
    if (!('recolour' in result.data)) for (const message of spriteKindProblems(id, result.data)) ctx.addIssue({ code: 'custom', message });
  });
}

/** The tiles of one map tileset, in tile id order, `columns` to a row. A tile id is its position here. */
export const Tileset = z.strictObject({
  columns: z.number().int().min(1).max(16),
  tiles: z.array(SpriteId).min(1).max(256),
});
export type Tileset = z.infer<typeof Tileset>;

export function artSchemaFor(fileName: string): z.ZodType | undefined {
  if (TILESET_FILE.test(fileName)) return Tileset;
  const sprite = SPRITE_FILE.exec(fileName);
  return sprite?.[1] && sprite[2] ? spriteFile(`${sprite[1]}/${sprite[2]}`) : undefined;
}

export type Art = {
  readonly sprites: ReadonlyMap<string, Sprite>;
  readonly tilesets: ReadonlyMap<string, Tileset>;
};
export type ArtResult = Art & { readonly problems: readonly string[] };

function resolveRecolour(id: string, recolour: RecolourSprite, files: ReadonlyMap<string, SpriteFile>): Sprite | string {
  const base = files.get(recolour.recolour);
  if (!base) return `${id} recolours ${recolour.recolour}, which does not exist`;
  if ('recolour' in base || isPngSprite(base)) return `${id} recolours ${recolour.recolour}, which is not drawn in its file`;
  const unknown = Object.keys(recolour.palette).filter((key) => !Object.hasOwn(base.palette, key));
  if (unknown.length) return `${id} recolours ${unknown.map((key) => `"${key}"`).join(', ')}, not in the palette of ${recolour.recolour}`;
  return { ...base, palette: { ...base.palette, ...recolour.palette } };
}

/**
 * Reads every art file, keyed by its name under `content/` (such as `art/tiles/grass.json`), into
 * the sprites the game draws and the tilesets maps use. Problems name the file they are in.
 */
export function loadArt(entries: Readonly<Record<string, unknown>>): ArtResult {
  const problems: string[] = [];
  const files = new Map<string, SpriteFile>();
  const tilesets = new Map<string, Tileset>();
  for (const [file, raw] of Object.entries(entries).toSorted(([a], [b]) => (a < b ? -1 : 1))) {
    const tileset = TILESET_FILE.exec(file);
    const sprite = SPRITE_FILE.exec(file);
    const schema = artSchemaFor(file);
    const checked = schema?.safeParse(raw);
    if (!schema || !checked) problems.push(`content/${file}: not an art file`);
    else if (!checked.success) problems.push(...checked.error.issues.map((issue) => `content/${file}: ${issue.message}`));
    else if (tileset?.[1]) tilesets.set(tileset[1], Tileset.parse(raw));
    else if (sprite?.[1] && sprite[2]) files.set(`${sprite[1]}/${sprite[2]}`, parseSpriteFile(raw));
  }
  const sprites = new Map<string, Sprite>();
  for (const [id, file] of files) {
    if (!('recolour' in file)) {
      sprites.set(id, file);
      continue;
    }
    const resolved = resolveRecolour(id, file, files);
    if (typeof resolved === 'string') {
      problems.push(`content/art/${id}.json: ${resolved}`);
      continue;
    }
    const kindProblems = spriteKindProblems(id, resolved);
    if (kindProblems.length) problems.push(...kindProblems.map((problem) => `content/art/${id}.json: ${problem}`));
    else sprites.set(id, resolved);
  }
  for (const [name, tileset] of tilesets) {
    tileset.tiles.forEach((id, at) => {
      if (!id.startsWith('tiles/')) problems.push(`content/art/tilesets/${name}.json: tile ${at} is ${id}, which is not a tiles/ sprite`);
      else if (!files.has(id)) problems.push(`content/art/tilesets/${name}.json: tile ${at} is ${id}, which does not exist`);
    });
  }
  return { sprites, tilesets, problems };
}

/** Everything in `content/` that names art, by id. */
export type ArtUsers = {
  readonly avatars: readonly string[];
  readonly species: readonly string[];
  readonly weather: readonly string[];
  readonly items: readonly string[];
  readonly npcs: readonly string[];
  readonly cues: readonly string[];
  /** Tileset names, the map tileset image without `.png`. */
  readonly tilesets: readonly string[];
  /** Every `look` of the spots, once each. */
  readonly spots: readonly string[];
  /** Every `look` of the stations, once each. */
  readonly stations: readonly string[];
  /** Every skill id, and the tiny game each plays. */
  readonly skills: readonly { readonly id: string; readonly game: keyof typeof GAME_SPRITES }[];
};

/** Every sprite or tileset that some content needs and the art lacks. */
export function missingArt(art: Art, users: ArtUsers): string[] {
  const needs: [string, string][] = [
    ['the game, for avatars without a courier of their own,', DEFAULT_COURIER],
    ...PICTURES.map((id): [string, string] => ['the picture kit', spriteFor.picture(id)]),
    ...users.avatars.map((id): [string, string] => [`avatar "${id}"`, spriteFor.avatar(id)]),
    ...users.species.flatMap((id): [string, string][] => [
      [`species "${id}"`, spriteFor.species(id)],
      [`species "${id}"`, spriteFor.speciesIcon(id)],
    ]),
    ...users.weather.flatMap((id): [string, string][] => [
      [`weather "${id}"`, spriteFor.weather(id)],
      [`weather "${id}"`, spriteFor.weatherIcon(id)],
    ]),
    ...users.items.map((id): [string, string] => [`item "${id}"`, spriteFor.item(id)]),
    ...users.npcs.flatMap((id): [string, string][] => [
      [`npc "${id}"`, spriteFor.npc(id)],
      [`npc "${id}"`, spriteFor.portrait(id)],
    ]),
    ...users.cues.map((id): [string, string] => [`story cue "${id}"`, spriteFor.cue(id)]),
    ...users.spots.map((look): [string, string] => [`spot look "${look}"`, spriteFor.spot(look)]),
    ...users.stations.map((look): [string, string] => [`station look "${look}"`, spriteFor.station(look)]),
    ...users.skills.flatMap(({ id }): [string, string][] => [
      [`skill "${id}"`, spriteFor.action(id)],
      [`skill "${id}"`, spriteFor.skill(id)],
    ]),
  ];
  const games = [...new Set(users.skills.map((skill) => skill.game))].flatMap((game) => GAME_SPRITES[game].map(({ id, frames }) => ({ game, id, frames })));
  const digits = art.sprites.get(spriteFor.picture('digits'));
  return [
    ...(digits ? DIGIT_FRAMES.filter((frame) => !frameNames(digits).includes(frame)).map((frame) => `locked buttons need a frame "${frame}" in ${spriteFor.picture('digits')}`) : []),
    ...needs.flatMap(([who, id]) => (art.sprites.has(id) ? [] : [`${who} needs the sprite ${id} (content/art/${id}.json)`])),
    ...games.flatMap(({ game, id, frames }) => {
      const sprite = art.sprites.get(id);
      if (!sprite) return [`the ${game} game needs the sprite ${id} (content/art/${id}.json)`];
      return frames.filter((frame) => !frameNames(sprite).includes(frame)).map((frame) => `the ${game} game needs a frame "${frame}" in ${id}`);
    }),
    ...users.tilesets.flatMap((name) => (art.tilesets.has(name) ? [] : [`tileset "${name}" needs content/art/tilesets/${name}.json`])),
  ];
}

/** A shape picture in a type's colours: the tint keys of its palette swapped for the tint. */
export function tintSprite(sprite: PixelSprite, tint: Tint): PixelSprite {
  const palette = { ...sprite.palette };
  if (Object.hasOwn(palette, TINT_KEYS.light)) palette[TINT_KEYS.light] = tint.light;
  if (Object.hasOwn(palette, TINT_KEYS.main)) palette[TINT_KEYS.main] = tint.main;
  if (Object.hasOwn(palette, TINT_KEYS.dark)) palette[TINT_KEYS.dark] = tint.dark;
  return { ...sprite, palette };
}

/** A drawn frame's pixel as 0xrrggbb, or null where it is transparent. */
export function pixelColour(sprite: PixelSprite, frame: string, x: number, y: number): number | null {
  const key = sprite.frames[frame]?.[y]?.[x];
  const colour = key === undefined ? undefined : sprite.palette[key];
  return colour === undefined ? null : Number.parseInt(colour.slice(1), 16);
}

/** Which frame of an animation shows `ms` after it started; it loops. */
export function animationFrameAt(animation: SpriteAnimation, ms: number): string {
  const total = animation.ms.reduce((sum, each) => sum + each, 0);
  let left = ((ms % total) + total) % total;
  for (const [at, each] of animation.ms.entries()) {
    if (left < each) return animation.frames[at] ?? animation.frames[0] ?? '';
    left -= each;
  }
  return animation.frames[0] ?? '';
}
