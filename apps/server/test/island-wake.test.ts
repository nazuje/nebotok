import { emptyProgress, newCreature, samePoint, type BattleResult, type BattleUpdate, type BattleView, type CreatureInstance, type Point } from '@nebotok/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { until } from './helpers.ts';
import { send, storyServer, type Player } from './story-server.ts';

/** An island that opens with a story flag, and its shrine. */
const VETRNICA = 'vetrnica';
const OPENED = 'vetrnica-open';
const SHRINE = 'vetrnica-shrine';

let server: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  server = await storyServer();
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  await server.reset();
});

const post = () => server.world.map;
function vetrnicaShrine(): Point {
  const tile = server.world.maps.get(VETRNICA)?.shrines[SHRINE];
  if (!tile) throw new Error('no shrine on Vetrnica');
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
    const lastShrine = { map: VETRNICA, shrine: SHRINE };
    const who = await server.player('Test Sleeper', besideGrass(), { team: [weak()], lastShrine, story: { ...emptyProgress().story, flags: [OPENED] } });
    const result = await faint(who);
    expect(result.woke).toEqual(lastShrine);
    await until(() => shown(who)?.map === VETRNICA && shown(who)?.inBattle === false, 'the courier to wake on Vetrnica');
    expect(samePoint({ x: shown(who)?.x ?? -1, y: shown(who)?.y ?? -1 }, vetrnicaShrine())).toBe(true);
    await until(() => server.temp.services.progress.load(who.id)?.data.position?.map === VETRNICA, 'the wake to be saved on Vetrnica');
  });

  it('wakes on the island it fainted on when the last shrine is on a locked island', async () => {
    const who = await server.player('Test Locked Sleeper', besideGrass(), { team: [weak()], lastShrine: { map: VETRNICA, shrine: SHRINE } });
    const result = await faint(who);
    expect(result.woke).toEqual({ map: post().id, shrine: null });
    await until(() => shown(who)?.inBattle === false, 'the courier to wake');
    expect(shown(who)?.map).toBe(post().id);
  });
});
