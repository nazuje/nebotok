import type { DatabaseSync } from 'node:sqlite';
import type { SaveFile, TradeSlotView } from '@nebotok/core';
import { inTransaction } from './db.ts';
import type { ProgressStore } from './progress.ts';

/** The trades table keeps this many, the newest. */
export const TRADES_KEPT = 500;

/** What the trades table keeps of a slot: a creature's species and level, or an item and its count. No names. */
export type TradedSlot = { readonly creature: { readonly species: string; readonly level: number } } | { readonly item: string; readonly count: number };

/** A swap to record: when, the two players' profile ids (the asker first) and what each gave. */
export type TradeRecord = { readonly at: number; readonly players: readonly [number, number]; readonly gave: readonly [readonly TradeSlotView[], readonly TradeSlotView[]] };

/** A recorded trade as admin.ts prints it; a name is null once its profile was deleted. */
export type TradeRow = { readonly at: number; readonly names: readonly [string | null, string | null]; readonly gave: readonly [readonly TradedSlot[], readonly TradedSlot[]] };

export type TradeStore = {
  /**
   * Writes both players' saves (in `record.players` order) and the trade's row in one transaction,
   * and prunes the table to `TRADES_KEPT`. When any write fails it throws, and nothing was written.
   */
  commit(record: TradeRecord, saves: readonly [SaveFile, SaveFile]): void;
  /** The newest `limit` trades, newest first. */
  recent(limit: number): TradeRow[];
};

const kept = (slots: readonly TradeSlotView[]): TradedSlot[] =>
  slots.map((slot) => ('creature' in slot ? { creature: { species: slot.creature.species, level: slot.creature.level } } : { item: slot.item, count: slot.count }));

/** The trades table, on the database the progress store writes saves to, so a trade and its saves share one transaction. */
export function createTradeStore({ db, progress }: { db: DatabaseSync; progress: ProgressStore }): TradeStore {
  const insert = db.prepare('INSERT INTO trades (at, player_a, player_b, gave_a, gave_b) VALUES (?, ?, ?, ?, ?)');
  const prune = db.prepare('DELETE FROM trades WHERE id <= (SELECT id FROM trades ORDER BY id DESC LIMIT 1 OFFSET ?)');
  const select = db.prepare(`
    SELECT trades.at, a.name AS name_a, b.name AS name_b, trades.gave_a, trades.gave_b FROM trades
    LEFT JOIN players a ON a.id = trades.player_a
    LEFT JOIN players b ON b.id = trades.player_b
    ORDER BY trades.id DESC LIMIT ?
  `);
  return {
    commit({ at, players, gave }, saves) {
      inTransaction(db, () => {
        progress.save(players[0], saves[0]);
        progress.save(players[1], saves[1]);
        insert.run(at, players[0], players[1], JSON.stringify(kept(gave[0])), JSON.stringify(kept(gave[1])));
        prune.run(TRADES_KEPT);
      });
    },
    recent(limit) {
      const rows = select.all(limit) as { at: number; name_a: string | null; name_b: string | null; gave_a: string; gave_b: string }[];
      return rows.map((row) => ({ at: row.at, names: [row.name_a, row.name_b], gave: [JSON.parse(row.gave_a) as TradedSlot[], JSON.parse(row.gave_b) as TradedSlot[]] }));
    },
  };
}
