import { schema, t, type SchemaType } from '@colyseus/schema';

/**
 * What every client sees of a player: only what the world shows. No profile id, PIN, token, team or
 * battle. `x`
 * and `y` are the tile the player occupies or is stepping onto (see Walker in packages/core), on
 * the island map `map`. Each client receives only the couriers on its own island, and its own.
 */
export const Player = schema(
  {
    name: t.string(),
    avatar: t.string(),
    /** The island map the player is on, served at /maps/<map>.tmj. During a glide, the one they took off from. */
    map: t.string(),
    x: t.uint16(),
    y: t.uint16(),
    facing: t.string().default('down'),
    moving: t.boolean().default(false),
    connected: t.boolean().default(true),
    /** True while the player glides to another island: hidden from both islands until they land. */
    gliding: t.boolean().default(false),
    /** True while the player is in a battle. Everything about the battle goes only to them, as messages. */
    inBattle: t.boolean().default(false),
    /** True while the player fights a duel (`inBattle` too): others see the duel mark and may tap it to watch. */
    duelling: t.boolean().default(false),
    /** True while the player watches a duel, standing where they were. */
    watching: t.boolean().default(false),
    /** True for `DUEL_TROPHY_MS` after the player won a duel: their courier wears a small trophy. */
    trophy: t.boolean().default(false),
    /** True while the player is talking to a character. What is said goes only to them, as messages. */
    talking: t.boolean().default(false),
    /** `''`, or the skill the player is doing (`foraging`, `fishing`, `cooking`), for the pose others see. Everything else about it goes only to them. */
    skill: t.string().default(''),
    /** True while the player has a trade open. What is in the trays goes only to the two traders, as messages. */
    trading: t.boolean().default(false),
    /** `''`, or the id of the emote or phrase (content/together.json) shown above the player's courier for `BUBBLE_MS`. */
    bubble: t.string().default(''),
    /** Counts every bubble the player shows (wrapping at 65,535), so the same bubble twice shows again. */
    bubbleCount: t.uint16().default(0),
  },
  'Player',
);
export type Player = SchemaType<typeof Player>;

/** A wisp of the storm, on the storm's island map. A gust needs two couriers beside it to pop. */
export const StormWisp = schema(
  {
    id: t.uint16(),
    x: t.uint16(),
    y: t.uint16(),
    gust: t.boolean().default(false),
  },
  'StormWisp',
);
export type StormWisp = SchemaType<typeof StormWisp>;

/** A lit spot of the great storm's eye, on the storm's island map; `held` while a courier stands on it. */
export const StormSpot = schema(
  {
    id: t.uint16(),
    x: t.uint16(),
    y: t.uint16(),
    held: t.boolean().default(false),
  },
  'StormSpot',
);
export type StormSpot = SchemaType<typeof StormSpot>;

/** A shrine on another island that can light for the great storm; `lit` once it has this stage. */
export const StormBeacon = schema(
  {
    island: t.string().default(''),
    lit: t.boolean().default(false),
  },
  'StormBeacon',
);
export type StormBeacon = SchemaType<typeof StormBeacon>;

/**
 * The one storm over an island (docs/protocol.md, "Storms"), for everyone: couriers there see the
 * wisps and the calm meter, couriers elsewhere a banner. No player is named.
 */
export const StormState = schema(
  {
    /** `storm`, `great` (Oblakojed, docs/design.md "The great storm"), or '' for a clear sky. */
    kind: t.string().default(''),
    /** The island and its map, or '' for a clear sky. */
    island: t.string().default(''),
    map: t.string().default(''),
    /** `''`, `active`, or for `STORM_AFTER_MS` after its end `calmed` (the rainbow) or `drifted` (it moved on). */
    phase: t.string().default(''),
    calm: t.uint16().default(0),
    /** The calm that pushes it back, for the couriers on the island now. */
    target: t.uint16().default(0),
    /** A great storm's stage, `wisps` or `eye`; '' for an ordinary storm or a clear sky. */
    stage: t.string().default(''),
    /** A great storm's stage mark: the calm at which the eye opens. 0 otherwise. */
    mark: t.uint16().default(0),
    /** Whole seconds until it drifts away while `active`, else 0. */
    secondsLeft: t.uint16().default(0),
    /** How many couriers have popped a wisp of it. */
    helpers: t.uint8().default(0),
    /** By wisp id, so a pop removes one and a drift moves one. Only the couriers on the storm's island get them (`island-views.ts`). */
    wisps: t.map(StormWisp).view(),
    /** The great storm's lit spots by id, in the eye stage; only the couriers on its island get them. */
    spots: t.map(StormSpot).view(),
    /** The great storm's shrines on other islands by island id, for couriers there; empty otherwise. */
    beacons: t.map(StormBeacon).view(),
    /** How many shrine beams have reached the great storm. */
    beams: t.uint8().default(0),
  },
  'StormState',
);
export type StormState = SchemaType<typeof StormState>;

export const WorldState = schema(
  {
    playerCount: t.uint16().default(0),
    /** How long one step takes, for clients that predict movement with the same rules. */
    stepMs: t.uint16(),
    /** Each client gets its own courier and the others on its island (`island-views.ts`). */
    players: t.map(Player).view(),
    storm: t.ref(StormState),
  },
  'WorldState',
);
export type WorldState = SchemaType<typeof WorldState>;
