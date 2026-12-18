import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CHOICE_PICTURES,
  DialogueNode,
  answerStormCall,
  advanceConversation,
  callStormAt,
  choiceKind,
  chooseStarter,
  conversationView,
  emptyProgress,
  goalTile,
  loadStoryContent,
  nextGoal,
  openConversation,
  playStory,
  questEvent,
  readTiledMap,
  stormBellFlags,
  storyContentProblems,
  type Progress,
} from '../../src/index.ts';
import { battleContent } from '../support/battle-content.ts';
import { liveStory, liveStoryFiles, storyContent } from '../support/story-content.ts';

type Json = Record<string, unknown>;
type Files = typeof liveStoryFiles & { quests: { quests: Json[] } };
type Dialogue = { entries: Json[]; nodes: Record<string, Json> };

const QUEST = 'oblakojed-arrives';
const STEP = 'calm-it';
const AT_STEP = { quest: QUEST, at: STEP };
const FRIENDS = { flag: 'cloud-friends-done', set: true };
const line = (en: string, sl: string) => ({ say: { en, sl }, mood: 'calm' });

/** The real story, with the `if` and picture of the choice in Vetrinka's "bell-ask" that rings her storm bell replaced by `choice`'s. */
function withBell(choice: Json = { if: [AT_STEP], picture: 'bell' }, change: (files: Files, vetrinka: Dialogue) => void = () => {}): Files {
  const files = structuredClone(liveStoryFiles) as Files;
  const vetrinka = files.dialogue['vetrinka'] as Dialogue;
  const choices = vetrinka.nodes['bell-ask']!['choices'] as Json[];
  const { if: _if, picture: _picture, ...ring } = choices[0]!;
  choices[0] = { ...ring, ...choice };
  change(files, vetrinka);
  return files;
}

/** A player with a starter, through Dark Clouds, at the bell step of Oblakojed Arrives. */
function atBell(): Progress {
  const chosen = chooseStarter(emptyProgress(), liveStory.starters.species[0]!, liveStory.starters, battleContent)!;
  const done = [...storyContent.quests.keys()].filter((id) => id !== QUEST && id !== 'letter-from-the-mist');
  return { ...chosen, story: { active: [{ quest: QUEST, step: 0, count: 0 }], done, flags: ['chapter-1-done', 'island-letters-done', 'oblakojed-seen'] } };
}

const post = (() => {
  const read = readTiledMap('post-island', JSON.parse(readFileSync(new URL('../../../../content/maps/post-island.tmj', import.meta.url), 'utf8')));
  if (!read.ok) throw new Error(read.problems.join('\n'));
  return read.map;
})();

const FRIEND_BELL = { label: 'dialogue/vetrinka.json node "bell" node "friend-ask" choice 0', flags: ['cloud-friends-done'] };

describe('the storm bell and the helpStorm step', () => {
  it('accepts a bell rung by a choice with a picture that checks the step or the friend flag', () => {
    expect(storyContentProblems(liveStoryFiles, battleContent)).toEqual([]);
    expect(stormBellFlags(storyContent)).toEqual([FRIEND_BELL]);
    const friends = withBell({ if: [FRIENDS], picture: 'bell' });
    expect(storyContentProblems(friends, battleContent)).toEqual([]);
    expect(stormBellFlags(loadStoryContent(friends, battleContent))).toEqual([{ label: 'dialogue/vetrinka.json node "bell" node "bell-ask" choice 0', flags: ['cloud-friends-done'] }, FRIEND_BELL]);
  });

  it('refuses a bell reached without the step or a flag, without a picture, by an entry or by a next', () => {
    expect(storyContentProblems(withBell({ picture: 'bell' }), battleContent)).toEqual([
      'dialogue/vetrinka.json node "bell": rings the storm bell, so node "bell-ask" choice 0 must lead here only with { "quest": "oblakojed-arrives", "at": "calm-it" }, or with the friend flag set after the chapter',
    ]);
    expect(storyContentProblems(withBell({ if: [{ quest: QUEST, is: 'active' }], picture: 'bell' }), battleContent)).toHaveLength(1);
    expect(storyContentProblems(withBell({ if: [AT_STEP] }), battleContent)).toEqual(['dialogue/vetrinka.json node "bell": node "bell-ask" choice 0 rings the storm bell, so it needs a "picture" (the bell)']);
    const byEntry = withBell(undefined, (_, vetrinka) => vetrinka.entries.unshift({ if: [AT_STEP], node: 'bell', reminder: true }));
    expect(storyContentProblems(byEntry, battleContent)).toEqual(['dialogue/vetrinka.json node "bell": rings the storm bell, so only a choice may lead here, not entry 0']);
    const byNext = withBell(undefined, (_, vetrinka) => {
      vetrinka.nodes['bell-ask'] = { ...line('Ready?', 'Pripravljen?'), next: 'bell' };
    });
    expect(storyContentProblems(byNext, battleContent)).toContain('dialogue/vetrinka.json node "bell": rings the storm bell, so only a choice may lead here, not node "bell-ask"');
  });

  it('refuses a bell with no helpStorm step for its character, and a step whose caller has no bell', () => {
    const noStep = withBell(undefined, (files) => {
      const quest = files.quests.quests.find((each) => each['id'] === QUEST)!;
      (quest['steps'] as Json[]).shift();
    });
    expect(storyContentProblems(noStep, battleContent)).toContain('dialogue/vetrinka.json node "bell": rings the storm bell, but no quest\'s helpStorm step has "vetrinka" as its caller');
    const noBell = withBell(undefined, (files) => {
      const quest = files.quests.quests.find((each) => each['id'] === QUEST)!;
      (quest['steps'] as Json[])[0]!['caller'] = 'bavko';
    });
    expect(storyContentProblems(noBell, battleContent)).toEqual(
      expect.arrayContaining([
        'quests.json "oblakojed-arrives" step "calm-it": no node of dialogue/bavko.json rings the storm bell ({ "callStorm": { "started", "busy", "resting" } })',
      ]),
    );
    const bad = { say: { en: 'x', sl: 'x' }, callStorm: { started: 'a', busy: 'b', resting: 'c' }, next: 'a' };
    expect(DialogueNode.safeParse(bad).success).toBe(false);
  });

  it('stops a talk at the bell until the room answers, and shows the choice as a call', () => {
    const content = storyContent;
    const progress = atBell();
    const opened = openConversation('vetrinka', progress, content)!;
    expect(opened.conversation?.node).toBe('bell-ask');
    const nodes = content.dialogue.get('vetrinka')!.nodes;
    const choice = nodes['bell-ask']!.choices![0]!;
    expect(choiceKind(nodes, choice)).toBe('calls');
    expect(CHOICE_PICTURES.calls).toBe('storm-cloud');
    expect(choice.picture).toBe('bell');
    const bell = advanceConversation(opened.conversation!, 0, progress, content)!.conversation!;
    expect(bell.node).toBe('bell');
    expect(conversationView(bell, progress, content)?.ends).toBe(false);
    expect(advanceConversation(bell, null, progress, content)).toBeNull();
    expect(callStormAt(bell, content)).toEqual({ started: 'bell-started', busy: 'bell-busy', resting: 'bell-resting' });
    expect(answerStormCall(bell, 'resting', progress, content)?.conversation?.node).toBe('bell-resting');
    expect(callStormAt(opened.conversation!, content)).toBeNull();
    expect(answerStormCall(opened.conversation!, 'started', progress, content)).toBeNull();
  });

  it('starts the quest and offers the bell in one choice, with a clock to wait', () => {
    const before = atBell();
    const progress = { ...before, story: { ...before.story, active: [] } };
    const opened = openConversation('vetrinka', progress, storyContent)!;
    expect(opened.conversation?.node).toBe('storm-offer');
    expect(opened.progress.story.active).toEqual([{ quest: QUEST, step: 0, count: 0 }]);
    const view = conversationView(opened.conversation!, opened.progress, storyContent)!;
    expect(view.choices).toHaveLength(2);
    const nodes = storyContent.dialogue.get('vetrinka')!.nodes;
    const [ring, wait] = nodes['storm-offer']!.choices!;
    expect([ring!.picture, wait!.picture]).toEqual(['bell', 'clock']);
    const bell = advanceConversation(opened.conversation!, view.choices[0]!, opened.progress, storyContent)!.conversation!;
    expect(callStormAt(bell, storyContent)).not.toBeNull();
  });

  it('offers the bell again after the chapter, with the friend flag', () => {
    const friend = { ...atBell(), story: { active: [], done: [...storyContent.quests.keys()], flags: ['chapter-1-done', 'island-letters-done', 'oblakojed-seen', 'cloud-friends-done'] } };
    const opened = openConversation('vetrinka', friend, storyContent)!;
    expect(opened.conversation?.node).toBe('friend-ask');
    const bell = advanceConversation(opened.conversation!, 0, friend, storyContent)!.conversation!;
    expect(callStormAt(bell, storyContent)).not.toBeNull();
    const before = openConversation('vetrinka', { ...friend, story: { ...friend.story, flags: ['chapter-1-done', 'island-letters-done'] } }, storyContent)!;
    expect(before.conversation?.node).not.toBe('friend-ask');
  });

  it('points the goal at the caller, counts a helped storm, and lets playStory pass the step', () => {
    const progress = atBell();
    const goal = nextGoal(progress, storyContent);
    expect(goal).toMatchObject({ kind: 'step', step: { kind: 'helpStorm', caller: 'vetrinka' } });
    expect(goalTile(goal!, post, storyContent)).toEqual(post.npcs['vetrinka']);
    expect(questEvent(progress, { kind: 'stormHelped', storm: 'storm' }, storyContent).changes).toEqual([]);
    expect(questEvent(progress, { kind: 'stormHelped', storm: 'great' }, storyContent).changes).toEqual([expect.objectContaining({ quest: QUEST, change: 'step' })]);
    const played = playStory(progress, liveStory, 10);
    expect(played.stuck).toBe(false);
    expect(played.commands[0]).toEqual({ event: { kind: 'stormHelped', storm: 'great' } });
    expect(played.progress.story.done).toContain(QUEST);
    expect(played.progress.story.flags).toContain('oblakojed-calmed');
  });
});
