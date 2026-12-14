import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import world from '../../../../content/world.json' with { type: 'json' };
import {
  GlideStartMessage,
  WorldSettings,
  checkContentFile,
  glidesTo,
  goalIsland,
  goalTile,
  inGlideReach,
  isWalkable,
  islandOfMap,
  islandOpen,
  islandProblems,
  landingPoint,
  mapFromRows,
  playabilityProblems,
  readTiledMap,
  startIsland,
  type Goal,
  type Island,
  type WorldMap,
} from '../../src/index.ts';

const readMap = (id: string): WorldMap => {
  const raw: unknown = JSON.parse(readFileSync(new URL(`../../../../content/maps/${id}.tmj`, import.meta.url), 'utf8'));
  const result = readTiledMap(id, raw);
  if (!result.ok) throw new Error(result.problems.join('\n'));
  return result.map;
};

/** A 4 by 1 Tiled map, all grass, with these object layers after its spawn on the first tile. */
function lineMap(extra: readonly unknown[]) {
  return {
    type: 'map',
    orientation: 'orthogonal',
    infinite: false,
    width: 4,
    height: 1,
    tilewidth: 16,
    tileheight: 16,
    layers: [
      { type: 'tilelayer', name: 'ground', width: 4, height: 1, data: [1, 1, 1, 1] },
      { type: 'tilelayer', name: 'decor', width: 4, height: 1, data: [0, 0, 0, 0] },
      { type: 'objectgroup', name: 'spawns', objects: [{ id: 1, name: 'player', x: 8, y: 8, point: true }] },
      ...extra,
    ],
    tilesets: [{ firstgid: 1, name: 'tiles', image: 'tiles.png', imagewidth: 16, imageheight: 16, tilewidth: 16, tileheight: 16, tilecount: 1, columns: 1 }],
  };
}

const glides = (objects: readonly unknown[]) => ({ type: 'objectgroup', name: 'glides', objects });
const landing = (name: string, x: number) => ({ type: 'objectgroup', name: 'landing', objects: [{ id: 9, name, x: x * 16 + 8, y: 8, point: true }] });
const reaches = (value: unknown) => [{ name: 'reaches', type: 'string', value }];

describe('glide spots and landings on a map', () => {
  it('reads a glide spot with the islands it reaches, blocks its tile and uses it from the tiles next to it', () => {
    const result = readTiledMap('line', lineMap([glides([{ id: 2, name: 'line-glide', x: 56, y: 8, point: true, properties: reaches('cove, far-isle') }]), landing('cove-glide', 2)]));
    if (!result.ok) throw new Error(result.problems.join('\n'));
    expect(result.map.glides).toEqual({ 'line-glide': { x: 3, y: 0, reaches: ['cove', 'far-isle'] } });
    expect(result.map.landings).toEqual({ 'cove-glide': { x: 2, y: 0 } });
    expect(isWalkable(result.map, { x: 3, y: 0 })).toBe(false);
    expect(playabilityProblems(result.map)).toEqual([]);
    expect([inGlideReach(result.map, { x: 2, y: 0 }, 'line-glide'), inGlideReach(result.map, { x: 1, y: 0 }, 'line-glide'), inGlideReach(result.map, { x: 2, y: 0 }, 'other')]).toEqual([true, false, false]);
    expect([glidesTo(result.map, 'far-isle'), glidesTo(result.map, 'line')]).toEqual([['line-glide'], []]);
  });

  it('lands on the landing that matches the glide spot flown from, else on the spawn', () => {
    const result = readTiledMap('line', lineMap([landing('cove-glide', 2)]));
    if (!result.ok) throw new Error(result.problems.join('\n'));
    expect(landingPoint(result.map, 'cove-glide')).toEqual({ x: 2, y: 0 });
    expect(landingPoint(result.map, 'other-glide')).toEqual({ x: 0, y: 0 });
    expect(landingPoint(result.map, null)).toEqual({ x: 0, y: 0 });
  });

  it.each([
    ['no reaches property', [], /needs a string property "reaches"/],
    ['an empty reaches', reaches(''), /needs a string property "reaches"/],
    ['a reaches that is no list of ids', reaches('Far Isle'), /needs a string property "reaches"/],
    ['a reaches that is not a string', reaches(3), /needs a string property "reaches"/],
    ['an island named twice', reaches('cove,cove'), /names an island twice/],
  ])('refuses a glide spot with %s', (_label, properties, message) => {
    const result = readTiledMap('line', lineMap([glides([{ id: 2, name: 'line-glide', x: 40, y: 8, point: true, properties }])]));
    expect(result.ok ? '' : result.problems.join('\n')).toMatch(message);
  });

  it('refuses a glide spot on a tile nobody walks on, and finds one or a landing nobody can use', () => {
    const blocked = lineMap([glides([{ id: 2, name: 'line-glide', x: 40, y: 8, point: true, properties: reaches('cove') }])]);
    (blocked.layers[1] as { data: number[] }).data = [0, 0, 1, 0];
    blocked.tilesets[0] = { ...blocked.tilesets[0]!, tiles: [{ id: 0, properties: [{ name: 'collides', type: 'bool', value: true }] }] } as (typeof blocked.tilesets)[0];
    expect(readTiledMap('line', blocked)).toMatchObject({ ok: false, problems: ['glide spot "line-glide" at 2,0 stands on a tile nobody can walk to'] });
    const map = { ...mapFromRows('rows', ['..##']), glides: { 'rows-glide': { x: 3, y: 0, reaches: ['cove'] } }, landings: { 'cove-glide': { x: 2, y: 0 } } };
    expect(playabilityProblems(map)).toEqual(['landing "cove-glide" at 2,0 is not walkable', 'glide spot "rows-glide" at 3,0 has no tile next to it that players can reach']);
    expect(mapFromRows('rows', ['..'])).toMatchObject({ glides: {}, landings: {} });
  });

  it('reads the real islands, each playable, with glide spots that reach each other', () => {
    const maps = world.islands.map((each) => readMap(each.map));
    expect(maps.map((map) => [map.id, playabilityProblems(map)])).toEqual(world.islands.map((each) => [each.map, []]));
    const [post, ...away] = maps;
    for (const map of away) {
      // The post island reaches every island directly, so a goal on any of them is one glide away.
      const [there] = glidesTo(post!, map.id);
      expect(isWalkable(map, landingPoint(map, there!))).toBe(true);
      const [back] = glidesTo(map, post!.id);
      expect(isWalkable(post!, landingPoint(post!, back!))).toBe(true);
    }
    expect(checkContentFile('maps/vetrnica.tmj', JSON.parse(readFileSync(new URL('../../../../content/maps/vetrnica.tmj', import.meta.url), 'utf8')))).toEqual({ ok: true });
  });
});

const island = (id: string, unlockFlag: string | null = null): Island => ({ id, map: id, unlockFlag, picture: 'island-post', name: { en: id, sl: id } });

describe('islands', () => {
  it('opens an island with no flag to everyone, and one with a flag to players who have it', () => {
    expect(islandOpen(island('post-island'), [])).toBe(true);
    expect(islandOpen(island('far-isle', 'far-isle-open'), [])).toBe(false);
    expect(islandOpen(island('far-isle', 'far-isle-open'), ['far-isle-open'])).toBe(true);
  });

  it('accepts the real world.json, whose start island is open from the start', () => {
    const settings = WorldSettings.parse(world);
    expect(startIsland(settings).map).toBe(settings.startMap);
    expect(startIsland(settings).unlockFlag).toBeNull();
    expect(islandOfMap(settings.islands, 'vetrnica')?.placeholder).toBe(true);
    expect(islandOfMap(settings.islands, 'nowhere')).toBeUndefined();
  });

  it.each([
    ['a start map that is no island', { ...world, startMap: 'nowhere' }, /no island has the start map/],
    ['a start island that needs a flag', { ...world, islands: [{ ...world.islands[0], unlockFlag: 'opened' }, world.islands[1]] }, /open from the start/],
    ['an island twice', { ...world, islands: [world.islands[0], world.islands[0]] }, /appears twice/],
    ['a map on two islands', { ...world, islands: [world.islands[0], { ...world.islands[1], map: 'post-island' }] }, /has two islands/],
    ['an unknown picture', { ...world, islands: [world.islands[0], { ...world.islands[1], picture: 'moon' }] }, /picture/],
    ['no islands', { ...world, islands: [] }, /islands/],
  ])('refuses world.json with %s', (_label, raw, message) => {
    const checked = checkContentFile('world.json', raw);
    expect(checked.ok).toBe(false);
    expect(checked.ok ? '' : checked.problems.join('\n')).toMatch(message);
  });

  it('finds islands, glide spots and landings that do not fit together', () => {
    const a: WorldMap = { ...mapFromRows('isle-a', ['...']), glides: { 'a-glide': { x: 2, y: 0, reaches: ['isle-b', 'isle-a', 'nowhere'] } }, landings: { 'b-glide': { x: 1, y: 0 }, 'lost-glide': { x: 0, y: 0 } } };
    const b: WorldMap = { ...mapFromRows('isle-b', ['...']), glides: { 'a-glide': { x: 2, y: 0, reaches: ['isle-c'] } } };
    const stray = mapFromRows('stray', ['.']);
    expect(islandProblems([island('isle-a'), island('isle-b', 'b-open'), island('isle-c')], [a, b, stray], new Set())).toEqual([
      'island "isle-b" opens with the flag "b-open", which story.json does not declare',
      'island "isle-c" has no map "isle-c"',
      'glide spot "a-glide" on map "isle-a" reaches its own island',
      'glide spot "a-glide" on map "isle-a" reaches "nowhere", which is no island',
      'glide spot "a-glide" is on map "isle-a" and on map "isle-b"; glide ids are unique across maps',
      'map "stray" is no island\'s map: add it to world.json\'s islands',
      'landing "b-glide" on map "isle-a" matches no glide spot of another map that reaches this island',
      'landing "lost-glide" on map "isle-a" matches no glide spot of another map that reaches this island',
    ]);
    const there: WorldMap = { ...mapFromRows('isle-a', ['...']), glides: { 'a-glide': { x: 2, y: 0, reaches: ['isle-b'] } } };
    const back: WorldMap = { ...mapFromRows('isle-b', ['...']), landings: { 'a-glide': { x: 0, y: 0 } } };
    expect(islandProblems([island('isle-a'), island('isle-b', 'b-open')], [there, back], new Set(['b-open']))).toEqual([]);
  });

  it('takes glide.start with an island id only', () => {
    expect(GlideStartMessage.safeParse({ to: 'vetrnica' }).success).toBe(true);
    expect(GlideStartMessage.safeParse({ to: 'Vetrnica' }).success).toBe(false);
    expect(GlideStartMessage.safeParse({ to: 'vetrnica', glide: 'post-glide' }).success).toBe(false);
  });
});

describe('the island a goal is on', () => {
  const home: WorldMap = { ...mapFromRows('home', ['....']), npcs: { bavko: { x: 1, y: 0 } } };
  const away: WorldMap = { ...mapFromRows('away', ['....']), npcs: { mehurka: { x: 2, y: 0 } }, marks: { lookout: { x: 3, y: 0 } } };
  const content = { skills: null };

  it('is the first map, in order, that has the goal, or none', () => {
    const talk: Goal = { kind: 'starter', npc: 'mehurka' };
    expect(goalTile(talk, home, content)).toBeNull();
    expect(goalTile(talk, away, content)).toEqual({ x: 2, y: 0 });
    expect(goalIsland(talk, [home, away], content)).toBe('away');
    expect(goalIsland({ kind: 'newQuest', quest: 'q', npc: 'bavko' }, [home, away], content)).toBe('home');
    expect(goalIsland({ kind: 'starter', npc: 'nobody' }, [home, away], content)).toBeNull();
    const reach: Goal = { kind: 'step', quest: 'q', step: { id: 'look', kind: 'reach', mark: 'lookout', hint: { en: 'Go', sl: 'Pojdi' } }, left: 1 };
    expect(goalIsland(reach, [home, away], content)).toBe('away');
  });
});
