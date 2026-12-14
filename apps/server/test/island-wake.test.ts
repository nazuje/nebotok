import { emptyProgress, isWalkable, newCreature, samePoint, type BattleResult, type BattleUpdate, type BattleView, type CreatureInstance, type Point, type WorldMap } from '@nebotok/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WorldContent } from '../src/world.ts';
import { until } from './helpers.ts';
import { send, storyServer, type Player } from './story-server.ts';

/** The story flag that opens the test cove here: one the real story declares, so the save repair keeps it. */
const OPENED = 'chapter-1-done';
const COVE = 'test-cove';

/** A free tile on `map` away from its spawn, glide spots and landings, for a shrine. */
function freeTile(map: WorldMap): Point {
  const taken = [...Object.values(map.spawns), ...Object.values(map.glides), ...Object.values(map.landings)];
  for (let y = 1; y < map.height; y += 1) {
    for (let x = 1; x < map.width; x += 1) {
      const tile = { x, y };
      if (isWalkable(map, tile) && !taken.some((point) => Math.abs(point.x - x) + Math.abs(point.y - y) < 2)) return tile;
    }
  }
  throw new Error(`no free tile on ${map.id}`);
}

/** The real world with the test cove locked until OPENED and the post shrine also standing on the cove. */
function shrineOnCove(world: WorldContent): WorldContent {
  const cove = world.maps.get(COVE);
  if (!cove) throw new Error('no test cove');
  const shrined = { ...cove, shrines: { 'post-shrine': freeTile(cove) } };
  return {
    ...world,
    islands: world.islands.map((island) => (island.id === COVE ? { ...island, unlockFlag: OPENED } : island)),
    maps: new Map([...world.maps, [COVE, shrined]]),
  };
}

let server: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  server = await storyServer({ change: shrineOnCove });
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  await server.reset();
});

const post = () => server.world.map;
function coveShrine(): Point {
  const tile = server.world.maps.get(COVE)?.shrines['post-shrine'];
  if (!tile) throw new Error('no shrine on the cove');
  return tile;
}
function meadow() {
  const area = post().encounterAreas.find((each) => each.zone === 'post-meadow');
  if (!area) throw new Error('no post-meadow grass');
  return area;
}
/** A tile just right of the post-meadow grass, and the grass tile next to it. */
const besideGrass = (): Point => ({ x: meadow().x + meadow().width, y: meadow().y + 1 });
const intoGrass = (): Point => ({ x: meadow().x + meadow().width - 1, y: meadow().y + 1 });
const weak = (): CreatureInstance => ({ ...newCreature('glowbun', 1, server.world.battle), hp: 1 });
const shown = (who: Player) => who.room.state.players.get(who.room.sessionId);

/** Attacks every turn until the battle is over. */
async function fight(who: Player, view: BattleView, turns = 0): Promise<BattleResult> {
  if (view.phase === 'over') return who.box.take<BattleResult>('battle.result');
  if (turns > 30) throw new Error('the battle did not end');
  await send(who, 'battle.move', { slot: 0 });
  return fight(who, (await who.box.take<BattleUpdate>('battle.turn')).battle, turns + 1);
}

/** Steps into the grass and loses the battle there, with a team that faints at once. */
async function faint(who: Player): Promise<BattleResult> {
  await send(who, 'walk.to', intoGrass());
  return fight(who, (await who.box.take<BattleUpdate>('battle.started')).battle);
}

describe('waking after the team faints', () => {
  it('wakes at the last shrine on another island, once that island is open', async () => {
    const lastShrine = { map: COVE, shrine: 'post-shrine' };
    const who = await server.player('Test Sleeper', besideGrass(), { team: [weak()], lastShrine, story: { ...emptyProgress().story, flags: [OPENED] } });
    const result = await faint(who);
    expect(result.woke).toEqual(lastShrine);
    await until(() => shown(who)?.map === COVE && shown(who)?.inBattle === false, 'the courier to wake on the cove');
    expect(samePoint({ x: shown(who)?.x ?? -1, y: shown(who)?.y ?? -1 }, coveShrine())).toBe(true);
    await until(() => server.temp.services.progress.load(who.id)?.data.position?.map === COVE, 'the wake to be saved on the cove');
  });

  it('wakes on the island it fainted on when the last shrine is on a locked island', async () => {
    const who = await server.player('Test Locked Sleeper', besideGrass(), { team: [weak()], lastShrine: { map: COVE, shrine: 'post-shrine' } });
    const result = await faint(who);
    expect(result.woke).toEqual({ map: post().id, shrine: null });
    await until(() => shown(who)?.inBattle === false, 'the courier to wake');
    expect(shown(who)?.map).toBe(post().id);
  });
});
