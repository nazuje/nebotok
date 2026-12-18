import type { Island } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { ISLANDS, wokeAway } from '../src/islands.ts';

const island = (id: string, extra: Partial<Island> = {}): Island => ({ id, map: `${id}-map`, unlockFlag: null, picture: 'island-post', name: { en: id, sl: id }, ...extra });

describe('the island a lost fight woke the team on', () => {
  const islands = [island('home', { wake: { en: 'You wake up at home.', sl: 'Zbudiš se doma.' } }), island('far', { picture: 'island-vetrnica', wake: { en: 'You wake up far away.', sl: 'Zbudiš se daleč.' } }), island('bare')];

  it('is the island woken on when the fight was on another', () => {
    expect(wokeAway({ map: 'far-map', shrine: 'far-shrine' }, 'home-map', islands)).toEqual({ id: 'far', picture: 'island-vetrnica', wake: { en: 'You wake up far away.', sl: 'Zbudiš se daleč.' } });
  });

  it('is none when the team woke on the island it fought on, did not wake, the fight\'s island is not known or the island has no line', () => {
    expect(wokeAway({ map: 'home-map', shrine: null }, 'home-map', islands)).toBeNull();
    expect(wokeAway(null, 'home-map', islands)).toBeNull();
    expect(wokeAway({ map: 'far-map', shrine: null }, null, islands)).toBeNull();
    expect(wokeAway({ map: 'bare-map', shrine: null }, 'home-map', islands)).toBeNull();
  });

  it('has a line naming it for every island of world.json', () => {
    expect(ISLANDS.filter((each) => each.wake === undefined).map((each) => each.id)).toEqual([]);
    for (const each of ISLANDS) expect(each.wake?.en).toContain(each.name.en);
  });
});
