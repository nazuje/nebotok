import { describe, expect, it } from 'vitest';
import { STORM_LINES, stormHeard, stormRewardLines, stormSaid, stormShown, stormWay, wispToPop, type StormFacts } from '../src/storm-event-model.ts';
import { ISLANDS } from '../src/islands.ts';
import { stormSound } from '../src/sounds-world.ts';
import { text } from '../src/strings.ts';
import { voiceClip } from '../src/voice-clips.ts';
import { LANGUAGES, type WorldMap } from '@nebotok/core';

const storm = (over: Partial<StormFacts> = {}): StormFacts => ({ island: 'ivje', map: 'ivje', phase: 'active', calm: 2, target: 10, secondsLeft: 90, helpers: 1, wisps: [], ...over });
const wisp = (id: number, x: number, y: number, gust = false) => ({ id, x, y, gust });

describe('what a page shows of the storm', () => {
  it('shows the meter on the storm island, a banner elsewhere only to those who may go, and how it ended only there', () => {
    expect(stormShown(storm(), 'ivje', false)).toBe('here');
    expect(stormShown(storm(), 'post-island', true)).toBe('elsewhere');
    expect(stormShown(storm(), 'post-island', false)).toBe('none');
    expect(stormShown(storm({ phase: 'calmed' }), 'ivje', true)).toBe('calmed');
    expect(stormShown(storm({ phase: 'drifted' }), 'ivje', true)).toBe('drifted');
    expect(stormShown(storm({ phase: 'calmed' }), 'post-island', true)).toBe('none');
    expect(stormShown(storm({ phase: '' }), 'ivje', true)).toBe('none');
    expect(stormShown(null, 'ivje', true)).toBe('none');
    expect(stormShown(storm(), null, true)).toBe('none');
  });

  it('pops a tapped wisp within reach, diagonals too, and leaves a farther one to walk to', () => {
    const wisps = [wisp(1, 5, 5), wisp(2, 8, 5)];
    expect(wispToPop(wisps, { x: 5, y: 5 }, { x: 4, y: 4 })).toBe(1);
    expect(wispToPop(wisps, { x: 5, y: 5 }, { x: 5, y: 5 })).toBe(1);
    expect(wispToPop(wisps, { x: 8, y: 5 }, { x: 5, y: 5 })).toBeNull();
    expect(wispToPop(wisps, { x: 6, y: 5 }, { x: 5, y: 5 })).toBeNull();
    expect(wispToPop(wisps, { x: 5, y: 5 }, null)).toBeNull();
  });

  it('hears one thing at a time: an arrival, a gust over a wisp, and the end', () => {
    const none = { shown: 'none' as const, wisps: [] };
    expect(stormHeard(none, { shown: 'here', wisps: [wisp(1, 1, 1)] })).toBe('arrive');
    expect(stormHeard(none, { shown: 'elsewhere', wisps: [] })).toBe('far');
    const before = { shown: 'here' as const, wisps: [wisp(1, 1, 1), wisp(2, 2, 2, true)] };
    expect(stormHeard(before, { shown: 'here', wisps: [wisp(2, 2, 2, true)] })).toBe('pop');
    expect(stormHeard(before, { shown: 'here', wisps: [] })).toBe('gust');
    expect(stormHeard(before, { shown: 'here', wisps: [wisp(1, 1, 2), wisp(2, 3, 2, true), wisp(3, 4, 4)] })).toBeNull();
    expect(stormHeard(before, { shown: 'calmed', wisps: [] })).toBe('calmed');
    expect(stormHeard(before, { shown: 'drifted', wisps: [] })).toBe('drifted');
    expect(stormHeard({ shown: 'calmed', wisps: [] }, none)).toBeNull();
    for (const heard of ['arrive', 'far', 'pop', 'gust', 'calmed', 'drifted'] as const) expect(stormSound(heard)).toBe(`world.storm.${heard}`);
  });

  it('reads the arrival with the gust rule once, the banner, and the end, with the thanks instead of the calmed line for a helper', () => {
    const none = { shown: 'none' as const, wisps: [] };
    const plain = { shown: 'here' as const, wisps: [wisp(1, 1, 1)] };
    const gusty = { shown: 'here' as const, wisps: [wisp(1, 1, 1), wisp(2, 2, 2, true)] };
    expect(stormSaid(none, plain, false, false)).toEqual(['here']);
    expect(stormSaid(none, gusty, false, false)).toEqual(['here', 'gust']);
    expect(stormSaid(plain, gusty, false, false)).toEqual(['gust']);
    expect(stormSaid(gusty, gusty, true, false)).toEqual([]);
    expect(stormSaid(plain, plain, false, false)).toEqual([]);
    expect(stormSaid({ shown: 'elsewhere', wisps: [] }, gusty, true, false)).toEqual(['here']);
    expect(stormSaid(none, { shown: 'elsewhere', wisps: [] }, false, false)).toEqual(['far']);
    expect(stormSaid({ shown: 'elsewhere', wisps: [] }, { shown: 'elsewhere', wisps: [] }, false, false)).toEqual([]);
    expect(stormSaid(gusty, { shown: 'calmed', wisps: [] }, true, false)).toEqual(['calmed']);
    expect(stormSaid(gusty, { shown: 'calmed', wisps: [] }, true, true)).toEqual([]);
    expect(stormSaid(gusty, { shown: 'drifted', wisps: [] }, true, true)).toEqual(['drifted']);
    expect(stormSaid({ shown: 'calmed', wisps: [] }, none, false, false)).toEqual([]);
  });

  it('has a committed clip for every storm line it reads, the needs-two toast, the thanks and every island name, in both languages', () => {
    for (const language of LANGUAGES) {
      for (const id of [...Object.values(STORM_LINES), 'stormEvent.needTwo', 'stormEvent.thanks'] as const) expect(voiceClip(language, null, text(id, language)), `${language} ${id}`).not.toBeNull();
      for (const island of ISLANDS) expect(voiceClip(language, null, island.name[language]), `${language} ${island.id}`).not.toBeNull();
    }
  });

  it('shows the way to the nearest glide spot that reaches the storm island', () => {
    const here = { id: 'post-island', glides: { a: { x: 2, y: 2, reaches: ['ivje'] }, b: { x: 9, y: 9, reaches: ['ivje', 'kapljica'] }, c: { x: 5, y: 5, reaches: ['kapljica'] } } } as unknown as WorldMap;
    expect(stormWay(here, 'ivje', { x: 8, y: 8 })).toEqual({ x: 9, y: 9 });
    expect(stormWay(here, 'ivje', { x: 1, y: 1 })).toEqual({ x: 2, y: 2 });
    expect(stormWay(here, 'vetrnica', { x: 1, y: 1 })).toBeNull();
  });

  it('thanks a helper and lists what the storm gave and what did not fit', () => {
    const reward = { island: 'ivje', items: [{ item: 'storm-treat', count: 2 }], extra: [{ item: 'cloudberry', count: 1 }], xp: 25, creatures: [] };
    const lines = stormRewardLines(reward, 'en');
    expect(lines[0]).toBe('Thanks for helping with the storm!');
    expect(lines[1]).toContain('×2');
    expect(lines[1]).toContain('25 XP');
    expect(lines).toHaveLength(3);
    expect(stormRewardLines({ ...reward, extra: [], xp: 0 }, 'sl')).toHaveLength(2);
  });
});
