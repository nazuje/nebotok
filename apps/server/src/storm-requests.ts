import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from './db.ts';

/** A request older than this when the room looks is dropped, so one left while the server was down never surprises anyone later. */
export const STORM_REQUEST_MAX_AGE_MS = 10 * 60_000;

/** Storms admin.ts asks for, for the world room to start (docs/deploy.md, "A storm on demand"). */
export type StormRequestStore = {
  /** Asks for a storm over `island`, by world.json's island id. */
  request(island: string, at: number): void;
  /** The island of the newest request still fresh at `at`, or null; every request is gone after a non-null answer. */
  take(at: number): string | null;
};

export function createStormRequestStore({ db }: { db: DatabaseSync }): StormRequestStore {
  const insert = db.prepare('INSERT INTO storm_requests (island, requested_at) VALUES (?, ?)');
  const any = db.prepare('SELECT count(*) AS n FROM storm_requests');
  const newest = db.prepare('SELECT island FROM storm_requests WHERE requested_at >= ? ORDER BY id DESC LIMIT 1');
  const clear = db.prepare('DELETE FROM storm_requests');
  return {
    request(island, at) {
      insert.run(island, at);
    },
    take(at) {
      // Read first and write only when there is something, so the room's frequent look takes no write lock.
      if ((any.get() as { n: number }).n === 0) return null;
      return inTransaction(db, () => {
        const row = newest.get(at - STORM_REQUEST_MAX_AGE_MS) as { island: string } | undefined;
        clear.run();
        return row?.island ?? null;
      });
    },
  };
}
