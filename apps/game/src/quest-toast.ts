import type { ItemCount, Language, QuestChanged, StoryMessage } from '@nebotok/core';
import { itemName } from './battle-content.ts';
import { el } from './dom.ts';
import { pictureIcon } from './pictures.ts';
import { giverPortrait, goalPictures, itemRow, questGiver, questGoal, questPips, questSteps } from './quest-pictures.ts';
import { questName, STORY } from './story-content.ts';
import { format } from './strings.ts';

/** How long each quest toast stays. Longer than a refusal's, since it has more to read. */
export const QUEST_TOAST_MS = 4_500;

const itemList = (items: readonly ItemCount[], language: Language) => items.map(({ item, count }) => format('quest.rewardItem', language, { item: itemName(item, language), count })).join(', ');

/**
 * What a toast says about a `quest.changed`: a headline, then for a new quest or a new step what to
 * do now, and for a done quest what it gave and what did not fit in the bag.
 */
export function questToastLines(change: QuestChanged, language: Language): string[] {
  const quest = questName(change.quest, language);
  if (change.change !== 'done') {
    const head = format(change.change === 'started' ? 'quest.started' : 'quest.stepDone', language, { quest });
    const hint = questHint(change, language);
    return hint ? [head, hint] : [head];
  }
  const lines = [format('quest.done', language, { quest })];
  const rewards = change.rewards;
  if (!rewards) return lines;
  const given = rewards.items.length > 0 ? [itemList(rewards.items, language)] : [];
  if (rewards.xp > 0) given.push(format('quest.rewardXp', language, { xp: rewards.xp }));
  if (given.length > 0) lines.push(given.join(', '));
  if (rewards.extra.length > 0) lines.push(format('quest.noRoom', language, { items: itemList(rewards.extra, language) }));
  return lines;
}

/** What to do now after a quest started or a step was done, the line read aloud for it; null once the quest is done. */
export function questHint(change: QuestChanged, language: Language): string | null {
  return change.change === 'done' ? null : (STORY.quests.get(change.quest)?.steps[change.step]?.hint[language] ?? null);
}

/**
 * What a quest banner shows without words: who gave the quest, the pictures of what to do now
 * (none once it is done), a dot per step with how many are done, and the items it gives (once done,
 * what it gave, and `extra`, what did not fit in the bag).
 */
export type QuestBanner = {
  readonly giver: string | null;
  readonly goal: readonly string[];
  readonly done: number;
  readonly of: number;
  readonly rewards: readonly ItemCount[];
  readonly extra: readonly ItemCount[];
};

export function questBanner(change: QuestChanged): QuestBanner {
  const of = questSteps(change.quest);
  const giver = questGiver(change.quest);
  if (change.change === 'done') return { giver, goal: [], done: of, of, rewards: change.rewards?.items ?? [], extra: change.rewards?.extra ?? [] };
  const rewards = STORY.quests.get(change.quest)?.rewards.items ?? [];
  return { giver, goal: questGoal(change.quest, change.step), done: change.step, of, rewards, extra: [] };
}

/** The most toasts that wait at once, so news never shows long after it happened. */
export const MAX_WAITING = 3;

/** What the queue rules read of a waiting toast. */
type Queued = { readonly kind: 'quest'; readonly change: QuestChanged } | { readonly kind: 'news' };

/** A done quest that finishes its chapter: the last toast a full queue lets go. */
function endsChapter(entry: Queued): boolean {
  if (entry.kind !== 'quest' || entry.change.change !== 'done') return false;
  const { quest } = entry.change;
  return STORY.chapters.some((chapter) => chapter.quests.at(-1) === quest);
}

/**
 * The waiting toasts with `entry` added last: a quest change replaces any older change of the same
 * quest still waiting, and past MAX_WAITING the oldest goes, one that ends a chapter only when
 * nothing else is left to drop.
 */
export function enqueue<T extends Queued>(waiting: readonly T[], entry: T): T[] {
  const quest = entry.kind === 'quest' ? entry.change.quest : null;
  const kept = waiting.filter((each) => quest === null || each.kind !== 'quest' || each.change.quest !== quest);
  kept.push(entry);
  while (kept.length > MAX_WAITING) {
    const oldest = kept.findIndex((each) => !endsChapter(each));
    kept.splice(Math.max(oldest, 0), 1);
  }
  return kept;
}

/** Which waiting toast shows next, by its place in the queue: the first, or while quest changes are `held` the first other news; -1 for none. */
export function nextToShow(waiting: readonly Queued[], held: boolean): number {
  return waiting.findIndex((entry) => !held || entry.kind !== 'quest');
}

/**
 * A new quest or a new step the player is already past, by the story the client last heard: the
 * quest is done, or is on a later step. A done quest is never stale, nor is a change the story does
 * not know of yet.
 */
export function questStale(change: QuestChanged, story: StoryMessage | null): boolean {
  if (change.change === 'done' || story === null) return false;
  if (story.done.includes(change.quest)) return true;
  const active = story.active.find((entry) => entry.quest === change.quest);
  return active !== undefined && active.step > change.step;
}

/** Other news the toast carries: something gained (`good`) or a start turned down (`refused`). */
export type NewsTone = 'good' | 'refused';

/** A toast's lines, worked out in whatever language is shown when it shows. */
export type NewsLines = (language: Language) => string[];

/** A picture leading a toast's lines, so a player who cannot read gets the news too. */
export type NewsPicture = (language: Language) => HTMLElement | null;

/** The line read aloud as a toast first comes into view, in the language shown then. */
export type NewsSaid = (language: Language) => string;

/**
 * `heard`: the toast has come into view once, so coming back after a screen covered it is not news
 * again. `sound`: the sound it plays as it first comes into view, if any.
 */
type Entry = ({ readonly kind: 'quest'; readonly change: QuestChanged } | { readonly kind: 'news'; readonly tone: NewsTone; readonly lines: NewsLines; readonly picture: NewsPicture | null; readonly said: NewsSaid | null }) & {
  readonly sound: string | null;
  heard: boolean;
};

/**
 * The toast showing: a quest change (with its quest and banner), or other news (`quest` and
 * `banner` null, `change` its tone). `pictures` are the sprites of the picture kit, skills and
 * tiles it shows.
 */
export type QuestToastState = { readonly quest: string | null; readonly change: QuestChanged['change'] | NewsTone; readonly lines: readonly string[]; readonly banner: QuestBanner | null; readonly pictures: readonly string[] };

const entryLines = (entry: Entry, language: Language): string[] => (entry.kind === 'quest' ? questToastLines(entry.change, language) : entry.lines(language));
const entryChange = (entry: Entry): QuestToastState['change'] => (entry.kind === 'quest' ? entry.change.change : entry.tone);

export type QuestToastOptions = {
  /**
   * A button for the banner's speaker slot, at its top right, such as one that reads the quest
   * aloud: called each time a quest banner is laid out, with the change it shows and the language.
   * Without it, or when it returns null, the slot stays empty and takes no room. The banner lets
   * taps through to the world everywhere but this slot.
   */
  readonly speaker?: (change: QuestChanged, language: Language) => HTMLElement | null;
  /** A quest banner came into view for the first time, such as to read its hint aloud. */
  readonly shown?: (change: QuestChanged, language: Language) => void;
  /** Other news with a line to read aloud came into view for the first time: reads `words`. */
  readonly say?: (words: string) => void;
  /** Plays the sound a toast came with, as it first comes into view. */
  readonly play?: (sound: string) => void;
  /** The player's story as the server last sent it, so a quest change already past is skipped (`questStale`). */
  readonly story?: () => StoryMessage | null;
  /**
   * Quest changes wait while this holds, such as while a great storm arrives or is calmed, and
   * other news waiting behind them goes first; one already showing stays.
   */
  readonly held?: () => boolean;
};

export type QuestToast = {
  /**
   * Shows a quest change for QUEST_TOAST_MS of the world being in view, after any shown or waiting
   * before it, with the sound it plays as it shows. The queue keeps to `enqueue`'s rules, and a
   * change already past (`questStale`) is skipped unseen and unheard when its turn comes.
   */
  show(change: QuestChanged, sound?: string): void;
  /** Shows other news the same way, in the same queue: what a skill gave, a level up, a refused start, a job's progress, a storm's reward (with `said`, its line read aloud). */
  news(lines: NewsLines, tone: NewsTone, picture?: NewsPicture, sound?: string, said?: NewsSaid): void;
  clear(): void;
  /** Redraws in the current language when it changed. While `inView` is false (a screen covers the world) the toast waits. */
  render(inView: boolean): void;
  state(): QuestToastState | null;
};

/** The middle of a banner: the goal's pictures, after a tick and an arrow for a step just done, or a stamp for a quest done. */
function bannerMiddle(change: QuestChanged, banner: QuestBanner): HTMLElement {
  if (change.change === 'done') return el('span', { className: 'quest-banner-goal quest-banner-stamp' }, [pictureIcon('star-burst', 64, { className: 'quest-banner-burst' }), pictureIcon('stamp', 64, { className: 'quest-banner-seal' })]);
  const goal = goalPictures(banner.goal, 48, 'quest-banner-goal');
  if (change.change === 'step') goal.prepend(pictureIcon('check', 48, { className: 'quest-banner-check' }), pictureIcon('arrow', 32, { className: 'quest-banner-arrow' }));
  return goal;
}

/**
 * A quest change as a banner a child can read without reading: the giver's portrait, what to do
 * now (or the stamp of a quest done), the steps as dots, the words smaller under them for readers,
 * and the items it gives.
 */
function bannerParts(change: QuestChanged, lines: readonly string[], language: Language, speaker: HTMLElement | null): HTMLElement[] {
  const banner = questBanner(change);
  const top: HTMLElement[] = [];
  if (banner.giver !== null) top.push(giverPortrait(banner.giver, 64, 'quest-banner-giver'));
  top.push(bannerMiddle(change, banner));
  const slot = el('span', { className: 'quest-banner-speaker' }, speaker ? [speaker] : []);
  const fresh = change.change === 'step' ? change.step - 1 : null;
  const [head, ...rest] = lines;
  const parts = [
    el('div', { className: 'quest-banner' }, top),
    slot,
    questPips(banner.of, banner.done, fresh),
    el('strong', { className: 'quest-toast-head', text: head ?? '' }),
    ...rest.map((line) => el('span', { className: 'quest-toast-line', text: line })),
  ];
  if (banner.rewards.length > 0) parts.push(itemRow(banner.rewards, language, 'quest-banner-rewards'));
  if (banner.extra.length > 0) parts.push(itemRow(banner.extra, language, 'quest-banner-rewards quest-banner-extra', true));
  return parts;
}

/**
 * The quest news at the top of the world, one change at a time, so a step that starts the next
 * quest shows both. A quest change shows as a banner of pictures (`bannerParts`); other news as
 * words. News that comes during a battle or over a screen waits for the world, where it would not
 * cover the screen's title, and then stays its full time; a screen that covers it once it showed
 * pauses its time, which goes on from there when the world is back. Skill news shares the queue. A
 * quest change is checked for being stale (`questStale`) each time it comes into view: as it is
 * taken from the queue, and again as it comes back after a screen covered it. While `held`, quest
 * changes wait and other news goes ahead of them.
 */
export function createQuestToast(root: HTMLElement, language: () => Language, options: QuestToastOptions = {}): QuestToast {
  let waiting: Entry[] = [];
  let current: Entry | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let showing = false;
  let shown = '';
  // How long the toast showing has left in view, and since when it has been counting down.
  let left = QUEST_TOAST_MS;
  let since = 0;

  function finish() {
    clearTimeout(timer);
    timer = undefined;
    current = null;
    showing = false;
    left = QUEST_TOAST_MS;
  }

  const stale = (entry: Entry | null): boolean => entry?.kind === 'quest' && questStale(entry.change, options.story?.() ?? null);

  /** Takes the first waiting toast that may show now: past any stale one, which goes unseen, and past quest changes while `held`. */
  function take(held: boolean) {
    waiting = waiting.filter((entry) => !stale(entry));
    const next = nextToShow(waiting, held);
    current = next < 0 ? null : (waiting.splice(next, 1)[0] ?? null);
  }

  function render(inView: boolean) {
    const held = options.held?.() ?? false;
    if (inView && !showing && stale(current)) finish();
    // A quest change a screen covered goes back to wait at the front while quest changes are held.
    if (inView && !showing && held && current?.kind === 'quest') {
      waiting.unshift(current);
      finish();
    }
    if (current === null && inView) take(held);
    const visible = current !== null && inView;
    if (visible && !showing) {
      since = performance.now();
      timer = setTimeout(finish, left);
      if (current && !current.heard) {
        current.heard = true;
        if (current.sound !== null) options.play?.(current.sound);
        if (current.kind === 'quest') options.shown?.(current.change, language());
        else if (current.said !== null) options.say?.(current.said(language()));
      }
    }
    if (!visible && showing) {
      clearTimeout(timer);
      timer = undefined;
      left = Math.max(0, left - (performance.now() - since));
    }
    showing = visible;
    root.hidden = !visible;
    if (!current || !visible) {
      shown = '';
      return;
    }
    const lines = entryLines(current, language());
    const key = JSON.stringify([language(), entryChange(current), current.kind === 'quest' ? current.change : null, lines]);
    if (key === shown) return;
    shown = key;
    root.dataset.change = entryChange(current);
    root.dataset.kind = current.kind;
    if (current.kind === 'quest') {
      root.replaceChildren(...bannerParts(current.change, lines, language(), options.speaker?.(current.change, language()) ?? null));
      return;
    }
    const [head, ...rest] = lines;
    const picture = current.picture?.(language());
    root.replaceChildren(...(picture ? [picture] : []), el('strong', { className: 'quest-toast-head', text: head ?? '' }), ...rest.map((line) => el('span', { className: 'quest-toast-line', text: line })));
  }

  return {
    show: (change, sound) => {
      waiting = enqueue(waiting, { kind: 'quest', change, sound: sound ?? null, heard: false });
    },
    news: (lines, tone, picture, sound, said) => {
      waiting = enqueue(waiting, { kind: 'news', tone, lines, picture: picture ?? null, said: said ?? null, sound: sound ?? null, heard: false });
    },
    clear: () => {
      waiting = [];
      finish();
      root.hidden = true;
      shown = '';
    },
    render,
    state: () =>
      current && showing
        ? { quest: current.kind === 'quest' ? current.change.quest : null, change: entryChange(current), lines: entryLines(current, language()), banner: current.kind === 'quest' ? questBanner(current.change) : null, pictures: [...root.querySelectorAll<HTMLElement>('[data-picture]')].map((drawn) => drawn.dataset.picture ?? '') }
        : null,
  };
}
