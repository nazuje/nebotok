import { describe, expect, it } from 'vitest';
import { goalTile, mapFromRows, type Goal, type WorldMap } from '../../src/index.ts';
import { storyContent } from '../support/story-content.ts';

const gather = (item: string): Goal => ({ kind: 'step', quest: 'q', step: { id: 'pick', kind: 'gather', item, count: 3, hint: { en: 'Pick', sl: 'Naberi' } }, left: 1 });
const map: WorldMap = {
  ...mapFromRows('test', ['..........', '..........', '..........', '..........']),
  spots: { 'cloudberry-bush-a': { x: 1, y: 0 }, 'cloudberry-bush-b': { x: 8, y: 3 }, 'skymint-patch-a': { x: 2, y: 3 }, 'skymint-patch-b': { x: 0, y: 2 } },
};
const from = { x: 0, y: 0 };
const all = () => true;
const none = () => false;
const only = (id: string) => (spot: string) => spot === id;
const allBut = (id: string) => (spot: string) => spot !== id;

describe('the spot a gather goal goes to', () => {
  it('is the nearest one when none rests', () => {
    expect(goalTile(gather('cloudberry'), map, storyContent, { from, usable: all })).toEqual({ x: 1, y: 0 });
    expect(goalTile(gather('cloudberry'), map, storyContent, { from, usable: all, resting: none })).toEqual({ x: 1, y: 0 });
  });

  it('is a ready one over a nearer one that rests', () => {
    expect(goalTile(gather('cloudberry'), map, storyContent, { from, usable: all, resting: only('cloudberry-bush-a') })).toEqual({ x: 8, y: 3 });
  });

  it('is the nearest one when every one rests', () => {
    expect(goalTile(gather('cloudberry'), map, storyContent, { from, usable: all, resting: all })).toEqual({ x: 1, y: 0 });
    expect(goalTile(gather('cloudberry'), map, storyContent, { from: { x: 9, y: 3 }, usable: all, resting: all })).toEqual({ x: 8, y: 3 });
  });

  it('is a usable one that rests over a ready one the level is too low for', () => {
    expect(goalTile(gather('skymint'), map, storyContent, { from, usable: allBut('skymint-patch-b'), resting: only('skymint-patch-a') })).toEqual({ x: 2, y: 3 });
    expect(goalTile(gather('skymint'), map, storyContent, { from, usable: none, resting: only('skymint-patch-a') })).toEqual({ x: 0, y: 2 });
  });
});
