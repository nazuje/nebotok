import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { DATABASE_FILE, openDatabase } from './db.ts';
import { createLog, type Log } from './log.ts';
import { createProfileStore, type ProfileStore } from './profiles.ts';
import { createProgressStore, type ProgressStore } from './progress.ts';
import { loadSaveRepair } from './renamed.ts';
import { createStormRequestStore, type StormRequestStore } from './storm-requests.ts';
import { createTradeStore, type TradeStore } from './trade-store.ts';
import { loadWorld, type WorldContent } from './world.ts';

/** Everything the server keeps besides Colyseus itself: content, the database and the stores on it. */
export type Services = {
  readonly db: DatabaseSync;
  readonly world: WorldContent;
  readonly profiles: ProfileStore;
  readonly progress: ProgressStore;
  readonly trades: TradeStore;
  /** Storms admin.ts asked for, which the world room starts. */
  readonly stormRequests: StormRequestStore;
  readonly now: () => number;
  close(): void;
};

export function createServices(config: Config, now: () => number = Date.now, log: Log = createLog(config.logLevel)): Services {
  const world = loadWorld();
  const db = openDatabase(join(config.dataDir, DATABASE_FILE));
  const progress = createProgressStore({ db, now, repair: loadSaveRepair(log), content: world.battle });
  return {
    db,
    world,
    profiles: createProfileStore({ db, now, avatars: world.avatars, log }),
    progress,
    trades: createTradeStore({ db, progress }),
    stormRequests: createStormRequestStore({ db }),
    now,
    close: () => {
      if (db.isOpen) db.close();
    },
  };
}
