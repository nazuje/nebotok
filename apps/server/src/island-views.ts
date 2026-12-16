import type { Client } from '@colyseus/core';
import { StateView } from '@colyseus/schema';
import type { WorldState } from './world-state.ts';

/**
 * What each client may read of the world room's state (docs/protocol.md, "Room state"): its own
 * courier always, the other couriers on its island, and the storm's wisps while the storm is over
 * its island. Everything else in the state, the storm's island, phase and meter included, every
 * client reads. A courier in the air stays on the island it took off from until it lands, where
 * the `gliding` mark hides it.
 */
export type IslandViews = {
  /** Gives the client a new view of its island, as on joining or coming back after a drop. */
  open(client: Client): void;
  /** Brings every view up to date after a courier joined or changed islands. */
  sync(): void;
  /** Brings every view up to date when the storm has moved to another island or cleared. */
  tick(): void;
  /** Ends a leaving client's view. */
  close(client: Client): void;
};

/** `clients` are the room's connected clients; a dropped one gets a new view as it comes back. */
export function islandViews(state: WorldState, clients: () => Iterable<Client>): IslandViews {
  const seesWisps = new WeakSet<StateView>();
  let stormMap = state.storm.map;

  function follow(client: Client) {
    const { view } = client;
    const self = state.players.get(client.sessionId);
    if (!view || !self) return;
    for (const [sessionId, player] of state.players) {
      const wanted = sessionId === client.sessionId || player.map === self.map;
      if (wanted === view.has(player)) continue;
      if (wanted) view.add(player);
      else view.remove(player);
    }
    const wisps = stormMap !== '' && stormMap === self.map;
    if (wisps === seesWisps.has(view)) return;
    if (wisps) {
      view.subscribe(state.storm.wisps);
      seesWisps.add(view);
    } else {
      view.unsubscribe(state.storm.wisps);
      seesWisps.delete(view);
    }
  }

  const sync = () => {
    stormMap = state.storm.map;
    for (const client of clients()) follow(client);
  };

  return {
    open: (client) => {
      // A view held over from before a drop has changes queued for a page that has thrown them away.
      client.view?.dispose();
      client.view = new StateView();
      // Colyseus counts a joining or returning client among the room's clients before onJoin and onReconnect.
      sync();
    },
    sync,
    tick: () => {
      if (state.storm.map !== stormMap) sync();
    },
    close: (client) => {
      client.view?.dispose();
    },
  };
}
