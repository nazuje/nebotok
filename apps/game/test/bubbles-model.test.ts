import { BUBBLE_GAP_MS, BUBBLE_MS } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { SEND_GAP_MS, TOGETHER, bubbleMotion, bubblePicture, bubbleSounds, bubbleWords, courierMotion, type BubbleHeard } from '../src/bubbles-model.ts';

const heard = (extra: Partial<BubbleHeard> = {}): BubbleHeard => ({ self: false, words: 'Hi!', hasClip: true, soundsOn: true, readToMe: false, speaking: false, ...extra });

describe('phrases and emotes', () => {
  it('shows a phrase in the player own language and an emote as its picture alone', () => {
    const phrase = TOGETHER.phrases[0];
    const emote = TOGETHER.emotes[0];
    if (!phrase || !emote) throw new Error('together.json has no phrases or emotes');
    expect(bubbleWords(phrase.id, 'en')).toBe(phrase.text.en);
    expect(bubbleWords(phrase.id, 'sl')).toBe(phrase.text.sl);
    expect(bubbleWords(emote.id, 'en')).toBeNull();
    expect(bubblePicture(emote.id)).toBe(emote.picture);
    expect(bubblePicture(phrase.id)).toBe(phrase.picture);
    expect(bubblePicture('nope')).toBeNull();
  });

  it('moves the courier only for an emote with a motion', () => {
    for (const emote of TOGETHER.emotes) expect(bubbleMotion(emote.id)).toBe(emote.motion);
    expect(bubbleMotion(TOGETHER.phrases[0]?.id ?? '')).toBe('none');
    expect(bubbleMotion('nope')).toBe('none');
  });

  it('hops up and wiggles in whole steps, and stands still again well before the bubble goes', () => {
    const lifts = Array.from({ length: 60 }, (_, at) => courierMotion('hop', at * 10).lift);
    expect(Math.max(...lifts)).toBeGreaterThan(0);
    expect(lifts.every((lift) => Number.isInteger(lift) && lift >= 0 && lift <= 3)).toBe(true);
    const angles = Array.from({ length: 80 }, (_, at) => courierMotion('wiggle', at * 10).angle);
    expect(Math.min(...angles)).toBeLessThan(0);
    expect(Math.max(...angles)).toBeGreaterThan(0);
    for (const motion of ['hop', 'wiggle', 'none'] as const) {
      expect(courierMotion(motion, BUBBLE_MS / 2)).toEqual({ lift: 0, angle: 0 });
      expect(courierMotion(motion, -5)).toEqual({ lift: 0, angle: 0 });
    }
  });

  it('keeps the page sending no faster than the server takes bubbles', () => {
    expect(SEND_GAP_MS).toBeGreaterThan(BUBBLE_GAP_MS);
  });

  it('reads your own phrase to you while sounds are on, and chirps for an emote or with sounds off', () => {
    expect(bubbleSounds(heard({ self: true }))).toEqual({ chirp: false, read: 'Hi!' });
    expect(bubbleSounds(heard({ self: true, soundsOn: false }))).toEqual({ chirp: true, read: null });
    expect(bubbleSounds(heard({ self: true, words: null }))).toEqual({ chirp: true, read: null });
    expect(bubbleSounds(heard({ self: true, hasClip: false }))).toEqual({ chirp: true, read: null });
  });

  it("chirps for another courier's bubble, and reads their phrase only with Read to me on and nothing else being read", () => {
    expect(bubbleSounds(heard())).toEqual({ chirp: true, read: null });
    expect(bubbleSounds(heard({ readToMe: true }))).toEqual({ chirp: true, read: 'Hi!' });
    expect(bubbleSounds(heard({ readToMe: true, speaking: true }))).toEqual({ chirp: true, read: null });
    expect(bubbleSounds(heard({ readToMe: true, words: null }))).toEqual({ chirp: true, read: null });
  });
});
