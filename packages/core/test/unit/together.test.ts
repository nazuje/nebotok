import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUBBLE_GAP_MS, BUBBLE_MS, SayMessage, TogetherFile, bubbleOf, isBubbleId } from '../../src/index.ts';

const live = TogetherFile.parse(JSON.parse(readFileSync(new URL('../../../../content/together.json', import.meta.url), 'utf8')));
const wave = { id: 'wave', picture: 'emote-wave', name: { en: 'Wave', sl: 'Mahanje' }, motion: 'wiggle' };
const hi = { id: 'hi', picture: 'phrase-hi', text: { en: 'Hi!', sl: 'Živjo!' } };

describe('phrases and emotes', () => {
  it('finds each emote and phrase of content/together.json by id, and nothing else', () => {
    expect(bubbleOf(live, 'wave')).toMatchObject({ kind: 'emote', emote: { id: 'wave', motion: 'wiggle' } });
    expect(bubbleOf(live, 'want-to-trade')).toMatchObject({ kind: 'phrase', phrase: { text: { en: 'Want to trade?' } } });
    expect(isBubbleId(live, 'hi')).toBe(true);
    expect(['', 'Hi!', 'nonsense', 'emote-wave'].filter((id) => isBubbleId(live, id))).toEqual([]);
  });

  it('shows a bubble longer than the gap between two, so one can always be read', () => {
    expect(BUBBLE_MS).toBeGreaterThan(BUBBLE_GAP_MS);
  });

  it('refuses an id twice across emotes and phrases, a picture the kit lacks, an unknown motion and a long phrase', () => {
    expect(TogetherFile.safeParse({ emotes: [wave], phrases: [hi] }).success).toBe(true);
    const bad = [
      { emotes: [wave], phrases: [{ ...hi, id: 'wave' }] },
      { emotes: [{ ...wave, picture: 'emote-nope' }], phrases: [hi] },
      { emotes: [{ ...wave, motion: 'spin' }], phrases: [hi] },
      { emotes: [wave], phrases: [{ ...hi, text: { en: 'A phrase far too long for a bubble', sl: 'Živjo!' } }] },
      { emotes: [wave], phrases: [{ ...hi, text: { en: 'Hi!' } }] },
      { emotes: [], phrases: [hi] },
    ];
    expect(bad.filter((file) => TogetherFile.safeParse(file).success)).toEqual([]);
  });

  it('takes a content id in say, and nothing more', () => {
    expect(SayMessage.safeParse({ id: 'hi' }).success).toBe(true);
    for (const message of [{}, { id: '' }, { id: 'Hi there' }, { id: 'hi', text: 'Hi!' }]) expect(SayMessage.safeParse(message).success).toBe(false);
  });
});
