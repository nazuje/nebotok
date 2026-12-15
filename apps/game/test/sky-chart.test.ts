import type { Island } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { ISLANDS, START_MAP } from '../src/islands.ts';
import { chartIslands, chartNote, chartPlace } from '../src/sky-chart.ts';
import { text } from '../src/strings.ts';

const island = (id: string, unlockFlag: string | null, extra: Partial<Island> = {}): Island => ({ id, map: id, unlockFlag, picture: 'island-post', name: { en: id, sl: id }, ...extra });

describe('the sky chart', () => {
  const islands = [island('home', null), island('east', 'east-open', { hint: { en: 'Ask Oli.', sl: 'Vprašaj Olija.' } }), island('south', 'south-open'), island('west', null)];

  it('shows your own island here, a locked one locked, and an open one open only when this glide spot reaches it', () => {
    const from = { here: 'east', reaches: ['home', 'south', 'west'], flags: ['east-open'] };
    expect(chartIslands(islands, 'home', from).map(({ island: { id }, state }) => [id, state])).toEqual([
      ['home', 'open'],
      ['east', 'here'],
      ['south', 'locked'],
      ['west', 'open'],
    ]);
    expect(chartIslands(islands, 'home', { ...from, reaches: ['home'] }).find((each) => each.island.id === 'west')?.state).toBe('far');
  });

  it('puts an island where world.json says, else the start island in the middle and the others on a ring from the top', () => {
    expect(chartPlace(islands, 'home', island('placed', null, { chart: { x: 10, y: 90 } }))).toEqual({ x: 10, y: 90 });
    expect(chartPlace(islands, 'home', islands[0]!)).toEqual({ x: 50, y: 50 });
    expect(chartPlace(islands, 'home', islands[1]!)).toEqual({ x: 50, y: 16 });
    expect(chartPlace(islands, 'home', islands[2]!)).toEqual({ x: 79, y: 67 });
  });

  it("says a locked island's hint, and why another cannot be flown to from here", () => {
    const [home, east, south, west] = chartIslands(islands, 'home', { here: 'home', reaches: ['east', 'south'], flags: [] });
    expect(chartNote(east!, 'sl')).toBe('Vprašaj Olija.');
    expect(chartNote(south!, 'en')).toBe(text('glide.locked', 'en'));
    expect(chartNote(home!, 'en')).toBe(text('glide.here', 'en'));
    expect(chartNote(west!, 'en')).toBe(text('glide.far', 'en'));
  });

  it("places every island of world.json on the chart apart from the others, with a hint for each one the story opens", () => {
    const places = chartIslands(ISLANDS, START_MAP, { here: START_MAP, reaches: [], flags: [] }).map(({ place }) => place);
    for (const [at, place] of places.entries()) {
      for (const other of places.slice(at + 1)) expect(Math.abs(place.x - other.x) + Math.abs(place.y - other.y)).toBeGreaterThan(25);
    }
    expect(ISLANDS.filter((each) => each.unlockFlag !== null && each.hint === undefined)).toEqual([]);
  });
});
