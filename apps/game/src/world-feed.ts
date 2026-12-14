import { Callbacks } from '@colyseus/sdk';
import { SERVER_MESSAGES } from '@nebotok/core';
import type { Player } from '../../server/src/world-state.ts';
import type { WorldRoom } from './connection.ts';
import type { PlayerFacts, WorldView } from './world-view.ts';

const factsOf = (player: Player): PlayerFacts => ({
  name: player.name,
  avatar: player.avatar,
  map: player.map,
  x: player.x,
  y: player.y,
  facing: player.facing,
  moving: player.moving,
  connected: player.connected,
  gliding: player.gliding,
  inBattle: player.inBattle,
  duelling: player.duelling,
  watching: player.watching,
  trophy: player.trophy,
  talking: player.talking,
  trading: player.trading,
  skill: player.skill,
  bubble: player.bubble,
  bubbleCount: player.bubbleCount,
});

export type FeedEvents = {
  /** The island map your own courier is on, whenever it is first known or changes, as after a glide. */
  map(id: string): void;
  /** The server could not plan a walk the player asked for. */
  refused(): void;
};

/**
 * Keeps the view model in step with a room's state, stamped with the page's clock when each
 * change arrives. Returns a function that stops listening.
 */
export function feedWorldView(room: WorldRoom, view: WorldView, events: FeedEvents): () => void {
  view.reset();
  view.setSelf(room.sessionId);
  const callbacks = Callbacks.get(room);
  let shownMap = '';
  const seen = (player: Player, id: string) => {
    view.update(id, factsOf(player), performance.now());
    if (id !== room.sessionId || !player.map || player.map === shownMap) return;
    shownMap = player.map;
    events.map(player.map);
  };
  const stops: (() => void)[] = [
    callbacks.listen('stepMs', (stepMs) => view.setStepMs(stepMs)),
    callbacks.onAdd('players', (player, id) => {
      seen(player, id);
      stops.push(callbacks.onChange(player, () => seen(player, id)));
    }),
    callbacks.onRemove('players', (_player, id) => view.remove(id)),
    room.onMessage(SERVER_MESSAGES.walkRefused, () => {
      view.refused();
      events.refused();
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
