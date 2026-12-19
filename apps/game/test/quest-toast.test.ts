import { emptyStory, type QuestChanged, type StoryMessage } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { enqueue, MAX_WAITING, nextToShow, questStale } from '../src/quest-toast.ts';
import { STORY } from '../src/story-content.ts';

const change = (quest: string, kind: QuestChanged['change'], step = 0): { kind: 'quest'; change: QuestChanged } => ({ kind: 'quest', change: { quest, change: kind, step, rewards: null, cue: null } });
const news = (): { kind: 'news' } => ({ kind: 'news' });
const queue = (...entries: ({ kind: 'quest'; change: QuestChanged } | { kind: 'news' })[]) => entries.reduce<typeof entries>((waiting, entry) => enqueue(waiting, entry), []);
const story = (fields: Partial<StoryMessage>): StoryMessage => ({ ...emptyStory(), ...fields });

const chapterEnd = STORY.chapters[0]?.quests.at(-1) ?? '';
const notChapterEnd = STORY.chapters[0]?.quests[0] ?? '';

describe('the quest toast queue', () => {
  it('replaces a waiting new quest with its newer step, and both with the quest done', () => {
    const started = change('first-round', 'started');
    const step = change('first-round', 'step', 1);
    const done = change('first-round', 'done', 2);
    const other = news();
    expect(queue(started, other, step)).toEqual([other, step]);
    expect(queue(started, step, other, done)).toEqual([other, done]);
  });

  it('keeps the changes of other quests, so a quest done and the next one started both show', () => {
    const done = change('first-round', 'done', 2);
    const started = change('restless-grass', 'started');
    expect(queue(done, started)).toEqual([done, started]);
  });

  it(`keeps at most ${MAX_WAITING} waiting, dropping the oldest`, () => {
    const entries = [news(), change('first-round', 'started'), news(), change('restless-grass', 'started'), news()];
    expect(queue(...entries)).toEqual(entries.slice(-MAX_WAITING));
  });

  it("keeps a chapter's last quest done ahead of newer news when the queue is full", () => {
    expect(chapterEnd).not.toBe(notChapterEnd);
    const ending = change(chapterEnd, 'done', 1);
    const notEnding = change(notChapterEnd, 'done', 1);
    const later = [news(), change('wind-readings', 'started'), news()];
    expect(queue(ending, ...later)).toEqual([ending, ...later.slice(1)]);
    expect(queue(notEnding, ...later)).toEqual(later);
  });
});

describe('quest toasts held', () => {
  it('lets other news go first while quest changes are held, and the queue in order once they are not', () => {
    const waiting = queue(change(notChapterEnd, 'step', 1), news(), change(chapterEnd, 'started'));
    expect(nextToShow(waiting, false)).toBe(0);
    expect(nextToShow(waiting, true)).toBe(1);
    expect(nextToShow(queue(change(notChapterEnd, 'step', 1)), true)).toBe(-1);
    expect(nextToShow([], false)).toBe(-1);
  });
});

describe('a stale quest toast', () => {
  it('is a new quest or a new step the player is already past', () => {
    const started = change('first-round', 'started').change;
    const step = change('first-round', 'step', 1).change;
    expect(questStale(started, story({ active: [{ quest: 'first-round', step: 0, count: 0 }] }))).toBe(false);
    expect(questStale(started, story({ active: [{ quest: 'first-round', step: 1, count: 0 }] }))).toBe(true);
    expect(questStale(step, story({ active: [{ quest: 'first-round', step: 1, count: 0 }] }))).toBe(false);
    expect(questStale(step, story({ active: [{ quest: 'first-round', step: 2, count: 0 }] }))).toBe(true);
    expect(questStale(started, story({ done: ['first-round'] }))).toBe(true);
    expect(questStale(step, story({ done: ['first-round'] }))).toBe(true);
  });

  it('is never a quest done, nor a change the story has not heard of yet', () => {
    expect(questStale(change('first-round', 'done', 2).change, story({ done: ['first-round'] }))).toBe(false);
    expect(questStale(change('first-round', 'started').change, story({}))).toBe(false);
    expect(questStale(change('first-round', 'started').change, null)).toBe(false);
  });
});
