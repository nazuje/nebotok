// Profile admin for the person who runs the server, and a storm or the great storm on demand. In the container: scripts/admin.sh <command>.
// Outside it: node apps/server/src/admin.ts <command>, against DATA_DIR (default .local-data/).
// It prints names to the terminal it runs in and nowhere else.
import { readConfig } from './config.ts';
import type { Island } from '@nebotok/core';
import type { ProfileStore } from './profiles.ts';
import { createServices } from './services.ts';
import type { StormRequestStore } from './storm-requests.ts';
import { TRADES_KEPT, type TradedSlot, type TradeStore } from './trade-store.ts';

export const ADMIN_USAGE = `usage: admin.ts <command>
  list               every profile: id, name, avatar, PIN, lock
  trades [n]         the newest n trades (default 20, at most ${TRADES_KEPT}): when, who and what each gave
  reset-pin <name>   give the profile a new random PIN, printed once, and sign it out everywhere
  remove-pin <name>  take the PIN off, so the profile opens without one
  delete <name>      delete the profile with its progress (only a backup can bring it back)
  storm <island>     start a storm over the island (its id in content/world.json) within a few seconds
  great-storm        start the great storm (content/great-storm.json) within a few seconds, rest time or not`;

/** How many trades `trades` prints without a number. */
export const TRADES_SHOWN = 20;

type Output = { out(line: string): void; error(line: string): void };

/** What the admin commands read and change, the islands a storm may be asked for, and the great storm's island. */
export type AdminStores = {
  readonly profiles: ProfileStore;
  readonly trades: TradeStore;
  readonly stormRequests: StormRequestStore;
  readonly world: { readonly islands: readonly Island[]; readonly greatStorm: { readonly island: string } };
  readonly now: () => number;
};

/** Asks the running server for a storm over `island`; the world room starts it unless one is under way. */
function askStorm({ stormRequests, world, now }: AdminStores, rest: readonly string[], output: Output): number {
  const ids = world.islands.map((island) => island.id);
  const [island] = rest;
  if (rest.length !== 1 || island === undefined) {
    output.error(ADMIN_USAGE);
    return 2;
  }
  if (!ids.includes(island)) {
    output.error(`no island is called "${island}". Islands: ${ids.join(', ')}`);
    return 1;
  }
  stormRequests.request(island, now());
  output.out(`A storm is on its way to ${island}. The running server starts it within a few seconds, unless a storm is already under way there or anywhere.`);
  return 0;
}

/** Asks the running server for the great storm; the world room starts it unless a storm or its ending shows, whatever its rest time. */
function askGreatStorm({ stormRequests, world, now }: AdminStores, rest: readonly string[], output: Output): number {
  if (rest.length !== 0) {
    output.error(ADMIN_USAGE);
    return 2;
  }
  stormRequests.request(world.greatStorm.island, now(), 'great');
  output.out(`The great storm is on its way to ${world.greatStorm.island}. The running server starts it within a few seconds, unless a storm is already under way anywhere.`);
  return 0;
}

function listLines(profiles: ProfileStore): string[] {
  const rows = profiles.list();
  if (rows.length === 0) return ['no profiles yet'];
  return rows.map((row) => {
    const pin = row.hasPin ? 'PIN' : 'no PIN';
    const lock = row.lockedForSeconds > 0 ? `, locked for ${row.lockedForSeconds} s` : '';
    return `${String(row.id).padStart(3)}  ${row.name.padEnd(16)}  ${row.avatar.padEnd(8)}  ${pin}${lock}`;
  });
}

const given = (slots: readonly TradedSlot[]): string =>
  slots.length === 0 ? 'nothing' : slots.map((slot) => ('creature' in slot ? `${slot.creature.species} (level ${slot.creature.level})` : `${slot.count} ${slot.item}`)).join(', ');

function tradeLines(trades: TradeStore, limit: number): string[] {
  const rows = trades.recent(limit);
  if (rows.length === 0) return ['no trades yet'];
  return rows.map(({ at, names, gave }) => {
    const [a, b] = names.map((name) => name ?? '(deleted profile)');
    const when = `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    return `${when}  ${a} gave ${given(gave[0])}; ${b} gave ${given(gave[1])}`;
  });
}

/** The number of trades `trades [n]` asks for, or null when `n` is not a whole number from 1 to TRADES_KEPT. */
function tradeLimit(rest: readonly string[]): number | null {
  if (rest.length === 0) return TRADES_SHOWN;
  const [n] = rest;
  const limit = rest.length === 1 && n !== undefined && /^\d{1,4}$/.test(n) ? Number(n) : 0;
  return limit >= 1 && limit <= TRADES_KEPT ? limit : null;
}

/** Runs one admin command and returns the process exit code. */
export async function runAdmin(args: readonly string[], stores: AdminStores, output: Output): Promise<number> {
  const { profiles, trades } = stores;
  const [command, ...rest] = args;
  if (command === 'storm') return askStorm(stores, rest, output);
  if (command === 'great-storm') return askGreatStorm(stores, rest, output);
  if (command === 'list' && rest.length === 0) {
    for (const line of listLines(profiles)) output.out(line);
    return 0;
  }
  if (command === 'trades') {
    const limit = tradeLimit(rest);
    if (limit === null) {
      output.error(ADMIN_USAGE);
      return 2;
    }
    for (const line of tradeLines(trades, limit)) output.out(line);
    return 0;
  }
  const name = rest.join(' ');
  if (!['reset-pin', 'remove-pin', 'delete'].includes(command ?? '') || name.trim() === '') {
    output.error(ADMIN_USAGE);
    return 2;
  }
  const profile = profiles.findByName(name);
  if (!profile) {
    output.error(`no profile is called "${name}". See: admin.ts list`);
    return 1;
  }
  if (command === 'reset-pin') {
    const pin = await profiles.resetPin(profile.id);
    output.out(`${profile.name} now has PIN ${pin}. Every device was signed out; any open game asks again when it next joins.`);
  } else if (command === 'remove-pin') {
    profiles.removePin(profile.id);
    output.out(`${profile.name} has no PIN now.`);
  } else {
    profiles.remove(profile.id);
    output.out(`${profile.name} was deleted with its progress.`);
  }
  return 0;
}

if (import.meta.main) {
  const services = createServices(readConfig(process.env));
  try {
    process.exitCode = await runAdmin(process.argv.slice(2), services, {
      out: (line) => process.stdout.write(`${line}\n`),
      error: (line) => process.stderr.write(`${line}\n`),
    });
  } finally {
    services.close();
  }
}
