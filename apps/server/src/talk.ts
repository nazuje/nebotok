import {
  PLAYER_SIDE,
  SERVER_MESSAGES,
  advanceConversation,
  callStormAt,
  canFightTrainer,
  conversationView,
  jobsView,
  learnTeamMoves,
  needsStarter,
  npcInReach,
  offersStarter,
  openConversation,
  questEvent,
  skillsView,
  trainerFightAt,
  type BattleContent,
  type BattleOutcome,
  type CallStorm,
  type Conversation,
  type JobChanged,
  type JobsMessage,
  type PendingMove,
  type Point,
  type Progress,
  type QuestChange,
  type QuestEvent,
  type RefusalReason,
  type RoundsOutcome,
  type SkillsMessage,
  type SpotRest,
  type StoryContent,
  type TalkStep,
  type Trainer,
  type WildOutcome,
  type WorldMap,
} from '@nebotok/core';

/** A talk with no request from its player for this long ends, connected or not, like an idle battle. */
export const TALK_IDLE_MS = 120_000;

/**
 * Whether `starter.choose` is allowed only while talking at a node that offers the starter. The
 * client opens its starter screen only from that talk, so a starter chosen any other way is refused.
 */
export const STARTER_NEEDS_TALK = true;

/**
 * A talk in progress. Like a move offer it lives only in the seat's memory and is never saved:
 * effects are saved as each node is entered, so a talk lost with its seat loses nothing.
 */
export type LiveTalk = {
  /** Counted across the room, so an answer to an old talk never matches a new one. */
  readonly id: number;
  conversation: Conversation;
  /** When the player last sent a talk request, by the room's clock. */
  lastInputAt: number;
};

/**
 * What the player is doing that a new talk must wait for. A move offer waiting is not among them:
 * it keeps its own timeout, and the page asks it once the talk closes.
 */
export type Busy = { readonly battle: boolean; readonly talking: boolean };

/** Why `talk.start` with `npc` from `at` is refused, or null when it may open. */
export function talkStartRefusal(npc: string, at: Point, busy: Busy, map: WorldMap, content: StoryContent): RefusalReason | null {
  if (busy.battle) return 'inBattle';
  if (busy.talking) return 'notNow';
  if (!content.npcs.has(npc)) return 'invalid';
  return npcInReach(map, at, npc) ? null : 'tooFar';
}

/**
 * Why `starter.choose` is refused before its species is looked at, or null: a player who has a
 * creature never gets another (`notNow`), and with `needsTalk` one who is not at a node that
 * offers the starter must talk to its character first (`notTalking`).
 */
export function starterRefusal(progress: Progress, talk: Conversation | null, content: StoryContent, needsTalk: boolean = STARTER_NEEDS_TALK): RefusalReason | null {
  if (!needsStarter(progress)) return 'notNow';
  if (needsTalk && (talk === null || !offersStarter(talk, content))) return 'notTalking';
  return null;
}

/**
 * Where a talk request leads: `refused` when the answer does not fit the node (or the character
 * has no dialogue), `failed` when the node it leads to has an effect that cannot happen (a content
 * bug: nothing is done and the talk ends), `stays` at a node, `ended` by the player continuing
 * from a last node, `fight` against `trainer` by continuing from a node with a fight, or
 * `callStorm` by continuing from a node that rings the storm bell: the room answers it
 * (`stormCallAnswer`) and goes on with core `answerStormCall`.
 */
export type TalkOutcome =
  | { readonly kind: 'refused' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'stays'; readonly conversation: Conversation; readonly step: TalkStep }
  | { readonly kind: 'ended'; readonly step: TalkStep }
  | { readonly kind: 'fight'; readonly trainer: Trainer }
  | { readonly kind: 'callStorm'; readonly call: CallStorm };

/** Opens a talk with `npc` at its first entry that holds, doing that node's effects. */
export function openTalk(npc: string, progress: Progress, content: StoryContent): TalkOutcome {
  const step = openConversation(npc, progress, content);
  if (!step) return { kind: 'refused' };
  return step.conversation ? { kind: 'stays', conversation: step.conversation, step } : { kind: 'failed' };
}

/**
 * Goes on from the node the player is at, with one of its shown choices or null. At a node with a
 * fight, null starts it while the trainer would fight now (`canFightTrainer`); else the talk fails.
 * At a storm bell, null rings it.
 */
export function continueTalk(conversation: Conversation, choice: number | null, progress: Progress, content: StoryContent): TalkOutcome {
  const call = callStormAt(conversation, content);
  if (call) return choice === null ? { kind: 'callStorm', call } : { kind: 'refused' };
  const fight = trainerFightAt(conversation, content);
  if (fight) {
    if (choice !== null) return { kind: 'refused' };
    return canFightTrainer(progress, fight.trainer.id, content) ? { kind: 'fight', trainer: fight.trainer } : { kind: 'failed' };
  }
  const view = conversationView(conversation, progress, content);
  const step = advanceConversation(conversation, choice, progress, content);
  if (!view || !step) return { kind: 'refused' };
  if (step.conversation) return { kind: 'stays', conversation: step.conversation, step };
  // advanceConversation ends a talk both when the player continues from a last node and when the
  // next node's effects cannot happen; only the first is an answer the node expects.
  return choice === null && view.ends ? { kind: 'ended', step } : { kind: 'failed' };
}

/** The quest events a finished battle counts: a won battle in its zone, and a befriending as well. A refused treat after the creature fainted is a win too. */
export function battleEvents(outcome: BattleOutcome | null, zone: string, befriended: string | null): QuestEvent[] {
  if (outcome?.winner !== PLAYER_SIDE) return [];
  const won: QuestEvent = { kind: 'battleWon', zone };
  return befriended === null ? [won] : [won, { kind: 'befriended', species: befriended }];
}

/** The quest events a settled wild fight counts: a win in its zone, by knockout, ring-out or befriending as in a turn battle, and the creature it befriended. */
export function fightEvents(outcome: WildOutcome | RoundsOutcome | null, zone: string | null, befriended: string | null): QuestEvent[] {
  const result = outcome?.result;
  if (result !== 'won' && result !== 'wonByRingOut' && result !== 'befriended') return [];
  const won: QuestEvent = { kind: 'battleWon', zone };
  return befriended === null ? [won] : [won, { kind: 'befriended', species: befriended }];
}

/** What changed the story: the progress after, and the quests that changed, in order. */
export type StoryResult = { readonly progress: Progress; readonly changes: readonly QuestChange[] };

/** Counts events one after another, as `questEvent` does each. */
export function countEvents(progress: Progress, events: readonly QuestEvent[], content: StoryContent): StoryResult {
  let next = progress;
  const changes: QuestChange[] = [];
  for (const event of events) {
    const counted = questEvent(next, event, content);
    next = counted.progress;
    changes.push(...counted.changes);
  }
  return { progress: next, changes };
}

/**
 * A story result made ready to apply: the experience quest rewards gave teaches the moves of the
 * new levels as after a battle (`learnTeamMoves`), at once with room for them, else as moves to
 * offer. `storyChanged` says whether `story` must be sent.
 */
export type StoryChange = { readonly progress: Progress; readonly offers: readonly PendingMove[]; readonly changes: readonly QuestChange[]; readonly storyChanged: boolean };

export function storyChange(before: Progress, result: StoryResult, content: BattleContent): StoryChange {
  const taught = learnTeamMoves(before.team, result.progress.team, content);
  return { progress: { ...result.progress, team: taught.team }, offers: taught.offers, changes: result.changes, storyChanged: result.progress.story !== before.story };
}

/** A message to send, by its type. */
export type Outgoing = { readonly type: string; readonly message: unknown };

/**
 * Messages a story change sends besides `quest.changed`, `progress` and `story`, in protocol order:
 * `first` before any `quest.changed` (`skill.result`, `job.changed`), `beforeStory` after
 * `progress` (`skills`), and `last` after `story` (`jobs`).
 */
export type StoryExtras = { readonly first: readonly Outgoing[]; readonly beforeStory: readonly Outgoing[]; readonly last: readonly Outgoing[] };

export const NO_EXTRAS: StoryExtras = { first: [], beforeStory: [], last: [] };

/** What the seat's skill rules say a delivery needs for the `skills` message: the time and the spots resting for this player. */
export type DeliveryContext = { readonly now: number; readonly rests: readonly SpotRest[] };

/**
 * The `deliverJob` hook: the messages a talk step sends around its story change, before the
 * `talk.node`. Core has already done the delivery (`step.jobs`); this sends a `job.changed` for each
 * job first, `skills` when the rewards moved a skill, and `jobs` last when the board changed.
 */
export function deliveredJobs(step: TalkStep, before: Progress, { now, rests }: DeliveryContext, content: StoryContent): StoryExtras {
  const skills = content.skills;
  if (!skills) return NO_EXTRAS;
  const after = step.progress;
  const first = step.jobs.map((job): Outgoing => ({ type: SERVER_MESSAGES.jobChanged, message: job satisfies JobChanged }));
  const beforeStory: Outgoing[] = after.skills === before.skills ? [] : [{ type: SERVER_MESSAGES.skills, message: skillsView(after, rests, now, skills) satisfies SkillsMessage }];
  const last: Outgoing[] = after.jobs === before.jobs ? [] : [{ type: SERVER_MESSAGES.jobs, message: jobsView(after, content) satisfies JobsMessage }];
  return first.length + beforeStory.length + last.length === 0 ? NO_EXTRAS : { first, beforeStory, last };
}
