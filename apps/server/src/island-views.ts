import type { Client } from '@colyseus/core';
import { StateView } from '@colyseus/schema';
import type { Island } from '@nebotok/core';
import type { StormBeacon, WorldState } from './world-state.ts';

/**
 * What each client may read of the world room's state (docs/protocol.md, "Room state"): its own
 * courier always, the other couriers on its island, the storm's wisps and the great storm's lit
 * spots while the storm is over its island, and the great storm's beacon of its own island's
 * shrine. Everything else in the state, the storm's island, phase, meter and beam count included,
 * every client reads. A courier in the air stays on the island it took off from until it lands,
 * where the `gliding` mark hides it.
 */
export type IslandViews = {
  /** Gives the client a new view of its island, as on joining or coming back after a drop. */
  open(client: Client): void;
  /** Brings every view up to date after a courier joined or changed islands. */
  sync(): void;
  /** Brings every view up to date when the storm has moved to another island or cleared, or the great storm's beacons came or went, or another great storm began. */
  tick(): void;
  /** Ends a leaving client's view. */
  close(client: Client): void;
};

/**
 * `clients` are the room's connected clients; a dropped one gets a new view as it comes back. `islands` say which island each map is.
 * `greatStorms` counts the great storms begun: one can clear and the next start between two ticks, with new beacons on the same island.
 */
export function islandViews(state: WorldState, clients: () => Iterable<Client>, islands: readonly Island[], greatStorms: () => number): IslandViews {
  const islandOf = new Map(islands.map((island) => [island.map, island.id]));
  const seesStorm = new WeakSet<StateView>();
  /** The beacon entry each view was given, if any. */
  const beaconOf = new WeakMap<StateView, StormBeacon>();
  const skyOf = () => `${state.storm.map}|${state.storm.beacons.size}|${greatStorms()}`;
  let sky = skyOf();
  let stormMap = state.storm.map;

  function followStorm(view: StateView, map: string) {
    const wanted = stormMap !== '' && stormMap === map;
    if (wanted === seesStorm.has(view)) return;
    if (wanted) {
      view.subscribe(state.storm.wisps);
      view.subscribe(state.storm.spots);
      seesStorm.add(view);
    } else {
      view.unsubscribe(state.storm.wisps);
      view.unsubscribe(state.storm.spots);
      seesStorm.delete(view);
    }
  }

  function followBeacon(view: StateView, map: string) {
    const island = islandOf.get(map);
    const wanted = island === undefined ? undefined : state.storm.beacons.get(island);
    const held = beaconOf.get(view);
    if (held === wanted) return;
    // A beacon the great storm has already taken off the state is gone from every view with it.
    if (held && state.storm.beacons.get(held.island) === held) view.remove(held);
    if (wanted) {
      view.add(wanted);
      beaconOf.set(view, wanted);
    } else {
      beaconOf.delete(view);
    }
  }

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
    followStorm(view, self.map);
    followBeacon(view, self.map);
  }

  const sync = () => {
    stormMap = state.storm.map;
    sky = skyOf();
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
      if (skyOf() !== sky) sync();
    },
    close: (client) => {
      client.view?.dispose();
    },
  };
}
