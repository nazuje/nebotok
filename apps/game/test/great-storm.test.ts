import { GREAT_VIEWS, LANGUAGES, SoundsFile, type WorldMap } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import sounds from '../../../content/sounds.json' with { type: 'json' };
import {
  ARRIVAL_HOLD_MS,
  CALMING_HOLD_MS,
  edgeArrow,
  GREAT,
  greatCompass,
  greatHeard,
  greatLine,
  greatMeter,
  greatPicture,
  greatSaid,
  greatShown,
  nearestShrine,
  nearestSpot,
  nudgeToward,
  questsHeld,
  shownBeacon,
  shownSpots,
  stormCallers,
  togetherBurst,
  viewOf,
  type GreatFacts,
  type GreatHeard,
  type GreatSaid,
  type GreatSeen,
} from '../src/great-storm-model.ts';
import { greatSound } from '../src/sounds-world.ts';
import { STORY } from '../src/story-content.ts';
import { stormRewardLines } from '../src/storm-event-model.ts';
import { text } from '../src/strings.ts';
import { voiceClip } from '../src/voice-clips.ts';

const IDS = new Set(SoundsFile.parse(sounds).sounds.map((sound) => sound.id));
const great = (over: Partial<GreatFacts> = {}): GreatFacts => ({
  kind: 'great',
  island: 'post-island',
  map: 'post-island',
  phase: 'active',
  calm: 4,
  target: 36,
  secondsLeft: 500,
  helpers: 1,
  wisps: [],
  stage: 'wisps',
  mark: 16,
  spots: [],
  beacon: null,
  beams: 0,
  ...over,
});
const spot = (id: number, x: number, y: number, held = false) => ({ id, x, y, held });
const wisp = (id: number, gust = false) => ({ id, x: id, y: 1, gust });
const seen = (over: Partial<GreatSeen> = {}): GreatSeen => ({ shown: 'here', stage: 'wisps', wisps: [], spots: [], beacon: null, beams: 0, ...over });
const none = seen({ shown: 'none', stage: '' });
const vetrnica = {
  id: 'vetrnica',
  shrines: { 'vetrnica-shrine': { x: 19, y: 14 } },
  glides: { 'vetrnica-glide': { x: 2, y: 13, reaches: ['post-island', 'kapljica'] } },
  marks: {},
} as unknown as WorldMap;

describe('how a page sees the great storm', () => {
  it('shows a nameless swirl before Oblakojed is met, its face after, and Oblakojed hungry again to a friend', () => {
    expect(viewOf([])).toBe('swirl');
    expect(viewOf([GREAT.faceFlag])).toBe('face');
    expect(viewOf([GREAT.faceFlag, GREAT.friendFlag])).toBe('friend');
    expect(viewOf([GREAT.friendFlag])).toBe('friend');
    expect(greatPicture('swirl')).toBe('great-swirl');
    expect(greatPicture('face')).toBe('oblakojed-storm');
    expect(greatPicture('friend')).toBe('oblakojed-storm');
  });

  it('shows only a great storm, here, on another island to those who may go, and its ending only here', () => {
    expect(greatShown(great(), 'post-island', false)).toBe('here');
    expect(greatShown(great(), 'vetrnica', true)).toBe('elsewhere');
    expect(greatShown(great(), 'vetrnica', false)).toBe('none');
    expect(greatShown(great({ phase: 'calmed' }), 'post-island', true)).toBe('calmed');
    expect(greatShown(great({ phase: 'drifted' }), 'vetrnica', true)).toBe('none');
    expect(greatShown(great({ kind: 'storm' }), 'post-island', true)).toBe('none');
    expect(greatShown(null, 'post-island', true)).toBe('none');
  });

  it('copies the lit spots and your own beacon the room sends, and none where it sends no map', () => {
    expect(shownSpots(undefined)).toEqual([]);
    expect(shownSpots(new Map([['2', spot(2, 5, 5, true)], ['1', spot(1, 3, 3)]]))).toEqual([spot(1, 3, 3), spot(2, 5, 5, true)]);
    expect(shownBeacon(undefined)).toBeNull();
    expect(shownBeacon(new Map())).toBeNull();
    expect(shownBeacon(new Map([['vetrnica', { lit: true }]]))).toBe(true);
  });

  it('fills the bar from empty in each stage: the wisps up to the mark, then the eye from the mark to the target', () => {
    expect(greatMeter({ calm: 8, mark: 16, target: 36, stage: 'wisps' })).toBe(50);
    expect(greatMeter({ calm: 16, mark: 16, target: 36, stage: 'wisps' })).toBe(100);
    expect(greatMeter({ calm: 16, mark: 16, target: 36, stage: 'eye' })).toBe(0);
    expect(greatMeter({ calm: 26, mark: 16, target: 36, stage: 'eye' })).toBe(50);
    expect(greatMeter({ calm: 40, mark: 16, target: 36, stage: 'eye' })).toBe(100);
    expect(greatMeter({ calm: 0, mark: 0, target: 0, stage: '' })).toBe(0);
  });

  it('points at the lit spot you stand on, else the nearest one nobody holds, else the nearest held one', () => {
    const spots = [spot(1, 16, 18, true), spot(2, 22, 18), spot(3, 19, 15)];
    expect(nearestSpot(spots, { x: 16, y: 18 })).toEqual(spots[0]);
    expect(nearestSpot(spots, { x: 18, y: 17 })).toEqual(spots[2]);
    expect(nearestSpot(spots, { x: 21, y: 18 })).toEqual(spots[1]);
    expect(nearestSpot([spot(4, 10, 10), spot(3, 12, 12)], { x: 11, y: 11 })?.id).toBe(3);
    expect(nearestSpot([spot(1, 16, 18, true)], { x: 0, y: 0 })?.id).toBe(1);
    expect(nearestSpot(spots, null)).toBeNull();
    expect(nearestSpot([], { x: 1, y: 1 })).toBeNull();
    expect(nearestShrine(vetrnica, { x: 1, y: 1 })).toEqual({ x: 19, y: 14 });
  });

  it('keeps a shared lit spot for the courier with the lower id and sends the other to the nearest free one', () => {
    const shared = spot(1, 16, 18, true);
    const spots = [shared, spot(2, 22, 18), spot(3, 18, 15)];
    const on = { x: 16, y: 18 };
    // Two on one spot: the lower id stays, on either page, and the higher id is sent on.
    expect(nearestSpot(spots, on, { self: 'aaa', others: [{ id: 'bbb', tile: on }] })).toEqual(shared);
    expect(nearestSpot(spots, on, { self: 'bbb', others: [{ id: 'aaa', tile: on }] })).toEqual(spots[2]);
    // Alone on a spot, you keep it.
    expect(nearestSpot(spots, on, { self: 'bbb', others: [] })).toEqual(shared);
    // A spot another courier stands on is not the one to walk to, held yet or not.
    const unheld = [spot(1, 16, 18), spot(2, 22, 18)];
    expect(nearestSpot(unheld, { x: 17, y: 18 }, { self: 'aaa', others: [{ id: 'bbb', tile: on }] })).toEqual(unheld[1]);
    // Moved on, the higher id still goes to the free spot, not back: the lower id is still there.
    expect(nearestSpot(spots, { x: 17, y: 17 }, { self: 'bbb', others: [{ id: 'aaa', tile: on }] })).toEqual(spots[2]);
  });

  it('points at the nearest lit spot when every one is taken, your own shared one first', () => {
    const spots = [spot(1, 16, 18, true), spot(2, 22, 18, true)];
    const others = [
      { id: 'aaa', tile: { x: 16, y: 18 } },
      { id: 'ccc', tile: { x: 22, y: 18 } },
    ];
    expect(nearestSpot(spots, { x: 16, y: 18 }, { self: 'bbb', others })).toEqual(spots[0]);
    expect(nearestSpot(spots, { x: 21, y: 17 }, { self: 'bbb', others })).toEqual(spots[1]);
    expect(nearestSpot(spots, { x: 21, y: 17 }, { self: null, others: [] })).toEqual(spots[1]);
    expect(nearestShrine({ ...vetrnica, shrines: {} }, null)).toBeNull();
  });

  it('turns the compass to the nearest wisp, the lit spot in the eye, to your shrine until its light has gone, then to the glide spot there', () => {
    const post = { ...vetrnica, id: 'post-island', shrines: {}, marks: { [GREAT.eyeMark]: { x: 19, y: 18 } } } as WorldMap;
    const eye = great({ stage: 'eye', spots: [spot(1, 16, 18), spot(2, 22, 18)] });
    expect(greatCompass(eye, 'here', { map: post, tile: { x: 21, y: 17 } })).toEqual({ tile: { x: 22, y: 18 }, island: null });
    expect(greatCompass(great({ stage: 'eye', spots: [spot(1, 16, 18), spot(2, 22, 18, true)] }), 'here', { map: post, tile: { x: 21, y: 17 } })).toEqual({ tile: { x: 16, y: 18 }, island: null });
    const shared = great({ stage: 'eye', spots: [spot(1, 16, 18, true), spot(2, 22, 18)] });
    expect(greatCompass(shared, 'here', { map: post, tile: { x: 16, y: 18 } }, { self: 'bbb', others: [{ id: 'aaa', tile: { x: 16, y: 18 } }] })).toEqual({ tile: { x: 22, y: 18 }, island: null });
    expect(greatCompass(shared, 'here', { map: post, tile: { x: 16, y: 18 } }, { self: 'aaa', others: [{ id: 'bbb', tile: { x: 16, y: 18 } }] })).toEqual({ tile: { x: 16, y: 18 }, island: null });
    expect(greatCompass(great({ wisps: [wisp(3), wisp(9), wisp(12)] }), 'here', { map: post, tile: { x: 10, y: 4 } })).toEqual({ tile: { x: 9, y: 1 }, island: null });
    expect(greatCompass(great(), 'here', { map: post, tile: { x: 21, y: 17 } })).toEqual({ tile: { x: 19, y: 18 }, island: null });
    expect(greatCompass(great(), 'here', { map: vetrnica, tile: { x: 21, y: 17 } })).toBeNull();
    expect(greatCompass(great({ beacon: false }), 'elsewhere', { map: vetrnica, tile: { x: 4, y: 13 } })).toEqual({ tile: { x: 19, y: 14 }, island: null });
    expect(greatCompass(great({ beacon: true }), 'elsewhere', { map: vetrnica, tile: { x: 19, y: 14 } })).toEqual({ tile: { x: 2, y: 13 }, island: 'post-island' });
    expect(greatCompass(great({ beacon: false }), 'elsewhere', { map: { ...vetrnica, shrines: {} } as WorldMap, tile: { x: 4, y: 13 } })).toEqual({ tile: { x: 2, y: 13 }, island: 'post-island' });
    expect(greatCompass(great({ phase: 'calmed' }), 'calmed', { map: post, tile: { x: 1, y: 1 } })).toBeNull();
    expect(greatCompass(great(), 'here', null)).toBeNull();
    expect(greatCompass(null, 'none', { map: post, tile: { x: 1, y: 1 } })).toBeNull();
  });
});

describe('what the great storm takes over on its island', () => {
  it('knows the bell ringers, whose turn-in mark it hides', () => {
    expect([...stormCallers(STORY.quests.values())]).toEqual(['vetrinka']);
  });

  it('holds quest news while the storm arrives and once it is calmed, and not otherwise', () => {
    expect(questsHeld({ here: 1_000, calmed: null }, 1_000 + ARRIVAL_HOLD_MS - 1)).toBe(true);
    expect(questsHeld({ here: 1_000, calmed: null }, 1_000 + ARRIVAL_HOLD_MS)).toBe(false);
    expect(questsHeld({ here: 1_000, calmed: 90_000 }, 90_000 + CALMING_HOLD_MS - 1)).toBe(true);
    expect(questsHeld({ here: 1_000, calmed: 90_000 }, 90_000 + CALMING_HOLD_MS)).toBe(false);
    expect(questsHeld({ here: null, calmed: null }, 5)).toBe(false);
  });

  it('eases the camera toward a lit spot just off the safe area, keeps your courier in it, and leaves a far one to the edge arrow', () => {
    const size = { width: 400, height: 300 };
    const box = { left: 20, top: 100, right: 380, bottom: 280 };
    expect(nudgeToward({ x: 0, y: 32 }, size, box)).toEqual({ x: 0, y: 0 });
    expect(nudgeToward({ x: 0, y: 160 }, size, box)).toEqual({ x: 0, y: 30 });
    expect(nudgeToward({ x: -210, y: 0 }, size, box)).toEqual({ x: -30, y: 0 });
    expect(nudgeToward({ x: 0, y: 400 }, size, box)).toEqual({ x: 0, y: 0 });
    expect(nudgeToward({ x: 600, y: 10 }, size, box)).toEqual({ x: 0, y: 0 });
  });

  it('points an arrow from the edge of the safe area toward a lit spot outside it, and none inside', () => {
    const box = { left: 0, top: 100, right: 200, bottom: 300 };
    expect(edgeArrow({ x: 100, y: 200 }, box)).toBeNull();
    expect(edgeArrow({ x: 100, y: 500 }, box)).toEqual({ x: 100, y: 300, angle: 90 });
    expect(edgeArrow({ x: -300, y: 200 }, box)).toEqual({ x: 0, y: 200, angle: 180 });
    expect(edgeArrow({ x: 400, y: 0 }, box)).toEqual({ x: 200, y: 133, angle: -34 });
    expect(edgeArrow({ x: 400, y: 0 }, { left: 10, top: 10, right: 5, bottom: 50 })).toBeNull();
  });
});

describe('what a page hears and reads of the great storm', () => {
  it('reads the arrival, the eye, the calming and the drift in each view, naming Oblakojed only to those who met it', () => {
    expect(GREAT_VIEWS.map((view) => greatLine('arrive', view))).toEqual(['greatStorm.arrive.swirl', 'greatStorm.arrive.face', 'greatStorm.arrive.friend']);
    expect(GREAT_VIEWS.map((view) => greatLine('calmed', view))).toEqual(['greatStorm.calmed.swirl', 'greatStorm.calmed.face', 'greatStorm.calmed.face']);
    for (const view of GREAT_VIEWS) expect(greatLine('eye', view)).toBe('greatStorm.eye');
    for (const language of LANGUAGES) {
      expect(text(greatLine('arrive', 'swirl'), language)).not.toContain('Oblakojed');
      expect(text(greatLine('calmed', 'swirl'), language)).not.toContain('Oblakojed');
      expect(text(greatLine('arrive', 'face'), language)).toContain('Oblakojed');
    }
  });

  it('reads the arrival with the gust rule once, then the eye, then a together burst', () => {
    const gusty = seen({ wisps: [wisp(1), wisp(2, true)] });
    expect(greatSaid(none, seen({ wisps: [wisp(1)] }), false, false)).toEqual(['arrive']);
    expect(greatSaid(none, gusty, false, false)).toEqual(['arrive', 'gust']);
    expect(greatSaid(seen({ wisps: [wisp(1)] }), gusty, false, false)).toEqual(['gust']);
    expect(greatSaid(gusty, gusty, true, false)).toEqual([]);
    const held = [spot(1, 16, 18, true), spot(2, 22, 18, true)];
    const eye = seen({ stage: 'eye', spots: held });
    expect(greatSaid(gusty, eye, true, false)).toEqual(['eye']);
    expect(greatSaid(none, eye, false, false)).toEqual(['arrive', 'eye']);
    expect(greatSaid(eye, seen({ stage: 'eye', spots: [spot(3, 19, 15), spot(4, 19, 21)] }), true, false)).toEqual(['together']);
    expect(greatSaid(seen({ stage: 'eye', spots: [spot(1, 16, 18, true), spot(2, 22, 18)] }), seen({ stage: 'eye', spots: [spot(3, 19, 15)] }), true, false)).toEqual([]);
  });

  it('sends a courier elsewhere to the shrine, says when the light has gone, and again when the eye lets it light once more', () => {
    const unlit = seen({ shown: 'elsewhere', stage: 'wisps', beacon: false });
    const lit = { ...unlit, beacon: true };
    expect(greatSaid(none, unlit, false, false)).toEqual(['far', 'shrine']);
    expect(greatSaid(none, lit, false, false)).toEqual(['far']);
    expect(greatSaid(unlit, lit, false, false)).toEqual(['lightSent']);
    expect(greatSaid(lit, { ...unlit, stage: 'eye' }, false, false)).toEqual(['shrine']);
    expect(greatSaid(unlit, unlit, false, false)).toEqual([]);
  });

  it('reads the calming to all but a helper, who hears the reward card thank them, and the drift to everyone', () => {
    const calmed = seen({ shown: 'calmed', stage: '' });
    const drifted = seen({ shown: 'drifted', stage: '' });
    expect(greatSaid(seen({ stage: 'eye' }), calmed, true, false)).toEqual(['calmed']);
    expect(greatSaid(seen({ stage: 'eye' }), calmed, true, true)).toEqual([]);
    expect(greatSaid(seen(), drifted, true, true)).toEqual(['drifted']);
    expect(greatSaid(calmed, none, false, false)).toEqual([]);
    const reward = { kind: 'great' as const, island: 'post-island', items: [{ item: 'storm-treat', count: 3 }], extra: [], xp: 60, creatures: [] };
    expect(stormRewardLines(reward, 'en')[0]).toBe(text('greatStorm.thanks', 'en'));
    expect(stormRewardLines({ ...reward, kind: 'storm' }, 'en')[0]).toBe(text('stormEvent.thanks', 'en'));
  });

  it('counts a together burst only when every lit spot of two or more was held as they all moved', () => {
    const held = [spot(1, 16, 18, true), spot(2, 22, 18, true)];
    expect(togetherBurst(held, [spot(3, 19, 15), spot(4, 19, 21)])).toBe(true);
    expect(togetherBurst(held, held)).toBe(false);
    expect(togetherBurst([spot(1, 16, 18, true)], [spot(3, 19, 15)])).toBe(false);
    expect(togetherBurst(held, [])).toBe(false);
  });

  it('hears one thing at a time, each a sound sounds.json has', () => {
    const heard = greatHeard;
    expect(heard(none, seen())).toBe('arrive');
    expect(heard(none, seen({ shown: 'elsewhere', beacon: false }))).toBe('far');
    expect(heard(seen({ shown: 'elsewhere', beacon: false }), seen({ shown: 'elsewhere', beacon: true }))).toBe('beacon');
    expect(heard(seen({ wisps: [wisp(1)] }), seen({ stage: 'eye' }))).toBe('eye');
    expect(heard(seen({ beams: 1 }), seen({ beams: 2 }))).toBe('beacon');
    expect(heard(seen({ wisps: [wisp(1), wisp(2, true)] }), seen({ wisps: [wisp(1)] }))).toBe('gust');
    expect(heard(seen({ wisps: [wisp(1), wisp(2, true)] }), seen({ wisps: [wisp(2, true)] }))).toBe('pop');
    expect(heard(seen({ stage: 'eye', spots: [spot(1, 1, 1)] }), seen({ stage: 'eye', spots: [spot(1, 1, 1, true)] }))).toBe('spot');
    const held = [spot(1, 16, 18, true), spot(2, 22, 18, true)];
    expect(heard(seen({ stage: 'eye', spots: held }), seen({ stage: 'eye', spots: [spot(3, 19, 15), spot(4, 19, 21)] }))).toBe('together');
    expect(heard(seen({ stage: 'eye' }), seen({ shown: 'calmed', stage: '' }))).toBe('calmed');
    expect(heard(seen(), seen({ shown: 'drifted', stage: '' }))).toBe('drifted');
    expect(heard(seen({ wisps: [wisp(1)] }), seen({ wisps: [wisp(1)] }))).toBeNull();
    const all: GreatHeard[] = ['arrive', 'far', 'eye', 'together', 'beacon', 'spot', 'gust', 'pop', 'calmed', 'drifted'];
    expect(all.map(greatSound).filter((id) => !IDS.has(id))).toEqual([]);
    expect(all.filter((each) => !['far', 'gust', 'pop'].includes(each)).map(greatSound)).toEqual(all.filter((each) => !['far', 'gust', 'pop'].includes(each)).map((each) => `world.great.${each}`));
  });

  it('has a committed clip for every great storm line it reads and the thanks, in both languages', () => {
    const said: GreatSaid[] = ['arrive', 'gust', 'eye', 'together', 'far', 'shrine', 'lightSent', 'calmed', 'drifted'];
    for (const language of LANGUAGES) {
      const ids = new Set([...said.flatMap((each) => GREAT_VIEWS.map((view) => greatLine(each, view))), 'greatStorm.thanks' as const, 'stormEvent.needTwo' as const]);
      for (const id of ids) expect(voiceClip(language, null, text(id, language)), `${language} ${id}`).not.toBeNull();
    }
  });
});
