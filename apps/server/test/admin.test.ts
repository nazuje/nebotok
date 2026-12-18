import { createSave, defaultSettings, emptyProgress, newCreature, type SaveFile } from '@nebotok/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runAdmin } from '../src/admin.ts';
import { STORM_REQUEST_MAX_AGE_MS } from '../src/storm-requests.ts';
import { TRADES_KEPT } from '../src/trade-store.ts';
import { tempServices } from './helpers.ts';

let temp: ReturnType<typeof tempServices>;
let lines: string[];
let errors: string[];
beforeEach(() => {
  temp = tempServices();
  lines = [];
  errors = [];
});
afterEach(() => temp.dispose());

const admin = (...args: string[]) => runAdmin(args, temp.services, { out: (line) => lines.push(line), error: (line) => errors.push(line) });

async function made(name: string, pin?: string): Promise<number> {
  const result = await temp.services.profiles.create(pin === undefined ? { name, avatar: 'yellow' } : { name, avatar: 'yellow', pin });
  if (!result.ok) throw new Error(result.error);
  return result.value.id;
}

const saveOf = (name: string): SaveFile =>
  createSave({ settings: defaultSettings(), name, language: 'en', createdAt: '2026-05-01T09:00:00.000Z', position: { map: temp.services.world.map.id, x: 1, y: 1, facing: 'down' }, ...emptyProgress() });

/** Records a trade in which `a` gave a level 6 glowbun and `treats` plain treats, and `b` gave nothing. */
function traded(a: number, b: number, at: number, treats = 3) {
  const glowbun = newCreature('glowbun', 6, temp.services.world.battle);
  const gave = [{ creature: { species: glowbun.species, level: glowbun.level, nickname: null, firstFriend: 'Test Asker' } }, { item: 'plain-treat', count: treats }];
  temp.services.trades.commit({ at, players: [a, b], gave: [gave, []] }, [saveOf('Test Asker'), saveOf('Test Answerer')]);
}

const tradeCount = () => (temp.services.db.prepare('SELECT count(*) AS n FROM trades').get() as { n: number }).n;

describe('admin CLI', () => {
  it('lists profiles, or says there are none', async () => {
    expect(await admin('list')).toBe(0);
    expect(lines).toEqual(['no profiles yet']);
    await made('Test Courier', '1234');
    lines = [];
    expect(await admin('list')).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\s+\d+\s+Test Courier\s+yellow\s+PIN$/);
  });

  it('resets a PIN and prints the new one, matching names in any capitals and spacing', async () => {
    const id = await made('Test Courier', '1234');
    expect(await admin('reset-pin', 'test', 'COURIER')).toBe(0);
    const pin = /PIN (\d{4})\./.exec(lines[0] ?? '')?.[1];
    expect(pin).toBeDefined();
    expect((await temp.services.profiles.login({ profileId: id, pin: pin! })).ok).toBe(true);
  });

  it('removes a PIN', async () => {
    const id = await made('Test Courier', '1234');
    expect(await admin('remove-pin', 'Test Courier')).toBe(0);
    expect(temp.services.profiles.get(id)?.hasPin).toBe(false);
  });

  it('deletes a profile', async () => {
    const id = await made('Test Courier');
    expect(await admin('delete', 'Test Courier')).toBe(0);
    expect(temp.services.profiles.get(id)).toBeUndefined();
  });

  it('refuses an unknown name or command with a non-zero exit', async () => {
    expect(await admin('delete', 'Nobody')).toBe(1);
    expect(errors[0]).toMatch(/no profile is called "Nobody"/);
    expect(await admin('delete')).toBe(2);
    expect(await admin('drop', 'tables')).toBe(2);
    expect(await admin()).toBe(2);
    expect(errors.at(-1)).toMatch(/^usage:/);
  });
});

describe('admin trades', () => {
  it('prints the newest trades first: when, who and what each gave, or that there are none', async () => {
    expect(await admin('trades')).toBe(0);
    expect(lines).toEqual(['no trades yet']);
    const a = await made('Test Asker');
    const b = await made('Test Answerer');
    traded(a, b, Date.UTC(2026, 4, 1, 9, 0), 3);
    traded(a, b, Date.UTC(2026, 4, 1, 9, 5), 1);
    lines = [];
    expect(await admin('trades')).toBe(0);
    expect(lines).toEqual([
      '2026-05-01 09:05 UTC  Test Asker gave glowbun (level 6), 1 plain-treat; Test Answerer gave nothing',
      '2026-05-01 09:00 UTC  Test Asker gave glowbun (level 6), 3 plain-treat; Test Answerer gave nothing',
    ]);
    lines = [];
    expect(await admin('trades', '1')).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/09:05 UTC/);
  });

  it('keeps no names in the table, and keeps a deleted profile\'s trades without it', async () => {
    const a = await made('Test Asker');
    const b = await made('Test Answerer');
    traded(a, b, Date.UTC(2026, 4, 1, 9, 0));
    const row = temp.services.db.prepare('SELECT * FROM trades').get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toMatch(/Test/);
    expect(await admin('delete', 'Test Asker')).toBe(0);
    lines = [];
    expect(await admin('trades')).toBe(0);
    expect(lines).toEqual(['2026-05-01 09:00 UTC  (deleted profile) gave glowbun (level 6), 3 plain-treat; Test Answerer gave nothing']);
  });

  it(`keeps only the newest ${TRADES_KEPT}`, async () => {
    const a = await made('Test Asker');
    const b = await made('Test Answerer');
    for (let at = 1; at <= TRADES_KEPT + 2; at += 1) traded(a, b, Date.UTC(2026, 4, 1) + at * 60_000, at);
    expect(tradeCount()).toBe(TRADES_KEPT);
    expect(await admin('trades', String(TRADES_KEPT))).toBe(0);
    expect(lines[0]).toMatch(new RegExp(`${TRADES_KEPT + 2} plain-treat`));
    expect(lines.at(-1)).toMatch(/ 3 plain-treat/);
  });

  it('refuses a count that is not a whole number from 1 to the trades kept', async () => {
    const codes = await Promise.all([['0'], [String(TRADES_KEPT + 1)], ['x'], ['-1'], ['1', '2']].map((bad) => admin('trades', ...bad)));
    expect(codes).toEqual([2, 2, 2, 2, 2]);
    expect(errors.at(-1)).toMatch(/^usage:/);
    expect(lines).toEqual([]);
  });
});

describe('admin storm', () => {
  it('asks the running server for a storm over an island, which takes the newest fresh request once', async () => {
    const now = temp.services.now();
    expect(await admin('storm', 'vetrnica')).toBe(0);
    expect(lines[0]).toMatch(/storm is on its way to vetrnica/);
    expect(await admin('storm', 'kapljica')).toBe(0);
    expect(temp.services.stormRequests.take(now)).toEqual({ island: 'kapljica', kind: 'storm' });
    expect(temp.services.stormRequests.take(now)).toBeNull();
  });

  it('drops a request left too long, and refuses an unknown island or a missing one', async () => {
    temp.services.stormRequests.request('vetrnica', 0);
    expect(temp.services.stormRequests.take(STORM_REQUEST_MAX_AGE_MS + 1)).toBeNull();
    expect(temp.services.stormRequests.take(0)).toBeNull();
    expect(await admin('storm', 'nowhere')).toBe(1);
    expect(errors.at(-1)).toMatch(/Islands: post-island, vetrnica/);
    expect(await admin('storm')).toBe(2);
    expect(await admin('storm', 'vetrnica', 'ivje')).toBe(2);
    expect(temp.services.stormRequests.take(temp.services.now())).toBeNull();
  });
});

describe('admin great-storm', () => {
  it('asks the running server for the great storm over its island, and takes no arguments', async () => {
    const now = temp.services.now();
    const island = temp.services.world.greatStorm.island;
    expect(await admin('great-storm')).toBe(0);
    expect(lines[0]).toMatch(new RegExp(`great storm is on its way to ${island}`));
    expect(temp.services.stormRequests.take(now)).toEqual({ island, kind: 'great' });
    expect(await admin('great-storm', 'vetrnica')).toBe(2);
    expect(errors.at(-1)).toMatch(/^usage:/);
    expect(temp.services.stormRequests.take(temp.services.now())).toBeNull();
  });

  it('keeps an ordinary request and the great one apart, the newest winning', async () => {
    const now = temp.services.now();
    expect(await admin('great-storm')).toBe(0);
    expect(await admin('storm', 'ivje')).toBe(0);
    expect(temp.services.stormRequests.take(now)).toEqual({ island: 'ivje', kind: 'storm' });
    const row = () => temp.services.db.prepare('SELECT * FROM storm_requests').all();
    expect(row()).toEqual([]);
    // The table refuses a kind the server does not know.
    expect(() => temp.services.db.prepare("INSERT INTO storm_requests (island, requested_at, kind) VALUES ('ivje', 0, 'huge')").run()).toThrow(/CHECK constraint/);
  });
});
