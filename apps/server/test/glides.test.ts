import { GLIDE_MS } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { openMap, planGlide } from '../src/glides.ts';
import { loadWorld } from '../src/world.ts';

const world = loadWorld();
const post = world.map;
const glideSpot = post.glides['post-glide'];
if (!glideSpot) throw new Error('the post island has no post-glide');
const beside = { x: glideSpot.x, y: glideSpot.y - 1 };
const AWAY = 'vetrnica';
const OPENED = 'vetrnica-open';
const unlocked = { ...world, islands: world.islands.map((island) => (island.id === AWAY ? { ...island, unlockFlag: null } : island)) };
const ask = { map: post, at: beside, flags: [], busy: null, now: 1_000 };

describe('planning a glide', () => {
  it('glides from the spot beside the player to the island it reaches, landing GLIDE_MS later', () => {
    expect(planGlide(world, AWAY, { ...ask, flags: [OPENED] })).toEqual({ island: AWAY, map: world.maps.get(AWAY), from: 'post-glide', landsAt: 1_000 + GLIDE_MS });
  });

  it('refuses no such island or the own one first, then a busy player, then out of reach, then locked', () => {
    expect(planGlide(world, 'nowhere', { ...ask, busy: 'inBattle' })).toBe('invalid');
    expect(planGlide(world, post.id, ask)).toBe('invalid');
    expect(planGlide(world, AWAY, { ...ask, at: post.spawns['player'] ?? beside, busy: 'notNow' })).toBe('notNow');
    expect(planGlide(world, AWAY, { ...ask, at: post.spawns['player'] ?? beside })).toBe('tooFar');
    expect(planGlide(world, AWAY, ask)).toBe('locked');
    expect(planGlide(world, AWAY, { ...ask, flags: [OPENED] })).toMatchObject({ island: AWAY });
  });
});

describe('the maps a player may stand on', () => {
  it('opens an island map only once its flag is set, and never a map no island has', () => {
    expect(openMap(unlocked, AWAY, [])?.id).toBe(AWAY);
    expect(openMap(world, AWAY, [])).toBeNull();
    expect(openMap(world, AWAY, [OPENED])?.id).toBe(AWAY);
    expect(openMap(world, 'gone-island', [])).toBeNull();
  });
});
