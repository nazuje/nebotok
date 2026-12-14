import type { Point, WorldMap } from '@nebotok/core';
import { advance, applyCommand, canReach, drawnAt, isDirection, reconcile, startPrediction, type Command, type Prediction, type ServerSelf } from './self-walker.ts';
import { extendTrack, sampleTrack, startTrack, type Track } from './track.ts';

/** What the server's state says about one player. */
export type PlayerFacts = {
  readonly name: string;
  readonly avatar: string;
  /** The island map they are on; during a glide, the one they took off from. */
  readonly map: string;
  readonly x: number;
  readonly y: number;
  readonly facing: string;
  readonly moving: boolean;
  readonly connected: boolean;
  /** Gliding to another island: hidden from both islands until they land. */
  readonly gliding: boolean;
  readonly inBattle: boolean;
  /** Fighting a duel, which others may watch. */
  readonly duelling: boolean;
  /** Watching someone's duel. */
  readonly watching: boolean;
  /** Won a duel a short while ago. */
  readonly trophy: boolean;
  readonly talking: boolean;
  /** In an open trade with someone. */
  readonly trading: boolean;
  /** The skill they are doing (`fishing`, `foraging`, `cooking`), or `''`. */
  readonly skill: string;
  /** The emote or phrase shown over their courier (content/together.json), or `''`. */
  readonly bubble: string;
  /** Counts their bubbles, so the same one twice shows again. */
  readonly bubbleCount: number;
};

/** One player as the world should draw them right now. */
export type ShownPlayer = {
  readonly id: string;
  readonly name: string;
  readonly avatar: string;
  readonly self: boolean;
  readonly connected: boolean;
  readonly inBattle: boolean;
  readonly duelling: boolean;
  readonly watching: boolean;
  readonly trophy: boolean;
  readonly talking: boolean;
  readonly trading: boolean;
  readonly skill: string;
  readonly bubble: string;
  readonly bubbleCount: number;
  /** When this page first saw the bubble, in page ms, or null with none. */
  readonly bubbleAt: number | null;
  /** The tile the server last gave, and whether it said the player is moving. */
  readonly tile: Point;
  readonly moving: boolean;
  /** Where to draw them, in tiles, and how. */
  readonly at: Point;
  readonly facing: ServerSelf['facing'];
  readonly walking: boolean;
};

/** Others are drawn this far in the past, so there is always a next update to walk towards. */
export const OTHERS_DELAY_MS = 100;
const DEFAULT_STEP_MS = 200;

type Entry = { facts: PlayerFacts; track: Track; bubbleAt: number | null };

export type WorldView = {
  /** Forgets everyone, as when a new room is joined or the world is left. */
  reset(): void;
  setSelf(id: string | null): void;
  self(): string | null;
  /** Drops the prediction, so your courier starts again from the server's tile with nothing to do. */
  restart(): void;
  setMap(map: WorldMap | null): void;
  setStepMs(stepMs: number): void;
  stepMs(): number;
  update(id: string, facts: PlayerFacts, now: number): void;
  remove(id: string): void;
  /** How many other players the server has told this page about, away ones included. */
  others(): number;
  /** Moves the prediction on to `now` and lines it up with the server. Called once a frame. */
  tick(now: number): void;
  /** Applies a command to your own courier at once. The tile it was planned from, for the server; null when a walk target cannot be reached. */
  command(command: Command): Point | null;
  /** Whether a walk to this tile would be accepted from where your courier is now. */
  canReach(target: Point): boolean;
  /** The server refused a walk: stop predicting it. */
  refused(): void;
  /** The map shown and your own courier's tile on it as the server last gave it, once both are known and the map shown is the one your courier is on. */
  standing(): { map: WorldMap; tile: Point } | null;
  /** Your own courier's predicted tile, plan and facing, once it is known. */
  predicted(): { tile: Point; intent: 'idle' | 'hold' | 'path'; moving: boolean; facing: ServerSelf['facing'] } | null;
  /** The couriers on your island as they should be drawn now, yours among them; none of those gliding, and none at all until the map shown is your island's. */
  shown(now: number): ShownPlayer[];
  /** Whether your own courier is gliding to another island, as the server last said. */
  gliding(): boolean;
};

const asDirection = (facing: string) => (isDirection(facing) ? facing : 'down');
const serverSelf = (facts: PlayerFacts): ServerSelf => ({ x: facts.x, y: facts.y, facing: asDirection(facts.facing), moving: facts.moving });

/**
 * The client's picture of the world: fed by the server's state, read by the scene every frame.
 * Others follow their tracks a little in the past; your own courier is predicted.
 */
export function createWorldView(): WorldView {
  const players = new Map<string, Entry>();
  let selfId: string | null = null;
  let map: WorldMap | null = null;
  let stepMs = DEFAULT_STEP_MS;
  let prediction: Prediction | null = null;
  let tickedAt: number | null = null;

  type Motion = Pick<ShownPlayer, 'at' | 'facing' | 'walking'>;
  const predictedMotion = (predicted: Prediction, now: number): Motion => ({ at: drawnAt(predicted, stepMs, now), facing: predicted.walker.facing, walking: predicted.walker.moving });
  const trackedMotion = (track: Track, facts: PlayerFacts, now: number): Motion => {
    const sample = sampleTrack(track, now - OTHERS_DELAY_MS, stepMs);
    return { at: { x: sample.x, y: sample.y }, facing: sample.facing, walking: sample.walking && facts.connected };
  };

  const selfFacts = () => (selfId === null ? undefined : players.get(selfId)?.facts);
  /** Your own facts while your courier stands on the map shown, not gliding: only then is it predicted and drawn. */
  const placedFacts = () => {
    const facts = selfFacts();
    return facts && map && facts.map === map.id && !facts.gliding ? facts : undefined;
  };

  const view: WorldView = {
    reset: () => {
      players.clear();
      selfId = null;
      prediction = null;
      tickedAt = null;
    },
    setSelf: (id) => {
      selfId = id;
      prediction = null;
    },
    self: () => selfId,
    restart: () => {
      prediction = null;
    },
    setMap: (next) => {
      map = next;
      prediction = null;
    },
    setStepMs: (next) => {
      if (Number.isInteger(next) && next > 0) stepMs = next;
    },
    stepMs: () => stepMs,
    update: (id, facts, now) => {
      const tile = { x: facts.x, y: facts.y };
      const facing = asDirection(facts.facing);
      const known = players.get(id);
      const track = known ? extendTrack(known.track, tile, facing, now, stepMs) : startTrack(tile, facing);
      const sameBubble = known !== undefined && known.facts.bubble === facts.bubble && known.facts.bubbleCount === facts.bubbleCount;
      const bubbleAt = facts.bubble === '' ? null : sameBubble ? known.bubbleAt : now;
      players.set(id, { facts: { ...facts }, track, bubbleAt });
    },
    remove: (id) => {
      players.delete(id);
      if (id === selfId) prediction = null;
    },
    others: () => players.size - (selfId !== null && players.has(selfId) ? 1 : 0),
    tick: (now) => {
      const facts = placedFacts();
      const dt = tickedAt === null ? 0 : now - tickedAt;
      tickedAt = now;
      if (!facts || !map) {
        prediction = null;
        return;
      }
      const server = serverSelf(facts);
      prediction = reconcile(advance(prediction ?? startPrediction(server), map, dt, stepMs), map, server, stepMs, now);
    },
    command: (command) => {
      if (!prediction || !map) return null;
      const next = applyCommand(prediction, map, command, stepMs);
      if (next) prediction = next.prediction;
      return next?.from ?? null;
    },
    canReach: (target) => prediction !== null && map !== null && canReach(prediction, map, target),
    refused: () => {
      if (map && prediction) prediction = applyCommand(prediction, map, { kind: 'stop' }, stepMs)?.prediction ?? prediction;
    },
    standing: () => {
      const facts = placedFacts();
      return map && facts ? { map, tile: { x: facts.x, y: facts.y } } : null;
    },
    predicted: () =>
      prediction && { tile: { x: prediction.walker.x, y: prediction.walker.y }, intent: prediction.walker.intent.kind, moving: prediction.walker.moving, facing: prediction.walker.facing },
    gliding: () => selfFacts()?.gliding === true,
    shown: (now) => {
      const here = placedFacts()?.map;
      const onIsland = [...players].filter(([, { facts }]) => here !== undefined && facts.map === here && !facts.gliding);
      return onIsland.map(([id, { facts, track, bubbleAt }]) => {
        const self = id === selfId;
        const motion = self && prediction ? predictedMotion(prediction, now) : trackedMotion(track, facts, now);
        const { at, facing, walking } = motion;
        return { id, name: facts.name, avatar: facts.avatar, self, connected: facts.connected, inBattle: facts.inBattle, duelling: facts.duelling, watching: facts.watching, trophy: facts.trophy, talking: facts.talking, trading: facts.trading, skill: facts.skill, bubble: facts.bubble, bubbleCount: facts.bubbleCount, bubbleAt, tile: { x: facts.x, y: facts.y }, moving: facts.moving, at, facing, walking };
      });
    },
  };
  return view;
}
