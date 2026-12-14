import { GLIDE_MS } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { openMap, planGlide } from '../src/glides.ts';
import { loadWorld } from '../src/world.ts';

const world = loadWorld();
const post = world.map;
const glideSpot = post.glides['post-glide'];
if (!glideSpot) throw new Error('the post island has no post-glide');
const beside = { x: glideSpot.x, y: glideSpot.y - 1 };
const locked = { ...world, islands: world.islands.map((island) => (island.id === 'test-cove' ? { ...island, unlockFlag: 'chapter-1-done' } : island)) };
const ask = { map: post, at: beside, flags: [], busy: null, now: 1_000 };

describe('planning a glide', () => {
  it('glides from the spot beside the player to the island it reaches, landing GLIDE_MS later', () => {
    expect(planGlide(world, 'test-cove', ask)).toEqual({ island: 'test-cove', map: world.maps.get('test-cove'), from: 'post-glide', landsAt: 1_000 + GLIDE_MS });
  });

  it('refuses no such island or the own one first, then a busy player, then out of reach, then locked', () => {
    expect(planGlide(world, 'nowhere', { ...ask, busy: 'inBattle' })).toBe('invalid');
    expect(planGlide(world, post.id, ask)).toBe('invalid');
    expect(planGlide(locked, 'test-cove', { ...ask, at: post.spawns['player'] ?? beside, busy: 'notNow' })).toBe('notNow');
    expect(planGlide(locked, 'test-cove', { ...ask, at: post.spawns['player'] ?? beside })).toBe('tooFar');
    expect(planGlide(locked, 'test-cove', ask)).toBe('locked');
    expect(planGlide(locked, 'test-cove', { ...ask, flags: ['chapter-1-done'] })).toMatchObject({ island: 'test-cove' });
  });
});

describe('the maps a player may stand on', () => {
  it('opens an island map only once its flag is set, and never a map no island has', () => {
    expect(openMap(world, 'test-cove', [])?.id).toBe('test-cove');
    expect(openMap(locked, 'test-cove', [])).toBeNull();
    expect(openMap(locked, 'test-cove', ['chapter-1-done'])?.id).toBe('test-cove');
    expect(openMap(world, 'gone-island', [])).toBeNull();
  });
});
