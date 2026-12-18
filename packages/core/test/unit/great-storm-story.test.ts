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

const QUEST = 'treats-from-scratch';
const STEP = 'calm-the-storm';
const AT_STEP = { quest: QUEST, at: STEP };
const FRIENDS = { flag: 'cloud-friends-done', set: true };
const line = (en: string, sl: string) => ({ say: { en, sl }, mood: 'calm' });

/**
 * The real story with a last `helpStorm` step on Treats from Scratch whose bell is Vetrinka's: an
 * entry at that step leads to a question whose choice (with `choice`'s `if` and picture) rings it.
 */
function withBell(choice: Json = { if: [AT_STEP], picture: 'storm-cloud' }, change: (files: Files, vetrinka: Dialogue) => void = () => {}): Files {
  const files = structuredClone(liveStoryFiles) as Files;
  const quest = files.quests.quests.find((each) => each['id'] === QUEST)!;
  (quest['steps'] as Json[]).push({ id: STEP, kind: 'helpStorm', storm: 'great', caller: 'vetrinka', count: 1, hint: { en: 'Ring Vetrinka’s bell and calm the great storm.', sl: 'Pozvoni z Vetrinkinim zvoncem in pomiri veliko nevihto.' } });
  const vetrinka = files.dialogue['vetrinka'] as Dialogue;
  vetrinka.entries.unshift({ if: [AT_STEP], node: 'bell-ask', reminder: true });
  vetrinka.nodes['bell-ask'] = { ...line('Shall we call it?', 'Jo pokličeva?'), choices: [{ say: { en: 'Ring the bell!', sl: 'Pozvoni!' }, next: 'bell', ...choice }] };
  vetrinka.nodes['bell'] = { ...line('Ding!', 'Cing!'), callStorm: { started: 'bell-started', busy: 'bell-busy', resting: 'bell-resting' } };
  vetrinka.nodes['bell-started'] = line('Here it comes.', 'Že prihaja.');
  vetrinka.nodes['bell-busy'] = line('The sky is busy.', 'Nebo je zasedeno.');
  vetrinka.nodes['bell-resting'] = line('It is resting.', 'Počiva.');
  change(files, vetrinka);
  return files;
}

/** A player with a starter, past the main story, at the last step of Treats from Scratch in `content`. */
function atBell(files: Files): Progress {
  const chosen = chooseStarter(emptyProgress(), liveStory.starters.species[0]!, liveStory.starters, battleContent)!;
  const steps = files.quests.quests.find((each) => each['id'] === QUEST)!['steps'] as Json[];
  const done = [...storyContent.quests.keys()].filter((id) => id !== QUEST);
  return { ...chosen, story: { active: [{ quest: QUEST, step: steps.length - 1, count: 0 }], done, flags: ['chapter-1-done', 'island-letters-done'] } };
}

const post = (() => {
  const read = readTiledMap('post-island', JSON.parse(readFileSync(new URL('../../../../content/maps/post-island.tmj', import.meta.url), 'utf8')));
  if (!read.ok) throw new Error(read.problems.join('\n'));
  return read.map;
})();

describe('the storm bell and the helpStorm step', () => {
  it('accepts a bell rung by a choice with a picture that checks the step or the friend flag', () => {
    expect(storyContentProblems(withBell(), battleContent)).toEqual([]);
    const friends = withBell({ if: [FRIENDS], picture: 'storm-cloud' });
    expect(storyContentProblems(friends, battleContent)).toEqual([]);
    expect(stormBellFlags(loadStoryContent(friends, battleContent))).toEqual([{ label: 'dialogue/vetrinka.json node "bell" node "bell-ask" choice 0', flags: ['cloud-friends-done'] }]);
    expect(stormBellFlags(loadStoryContent(withBell(), battleContent))).toEqual([]);
  });

  it('refuses a bell reached without the step or a flag, without a picture, by an entry or by a next', () => {
    expect(storyContentProblems(withBell({ picture: 'storm-cloud' }), battleContent)).toEqual([
      'dialogue/vetrinka.json node "bell": rings the storm bell, so node "bell-ask" choice 0 must lead here only with { "quest": "treats-from-scratch", "at": "calm-the-storm" }, or with the friend flag set after the chapter',
    ]);
    expect(storyContentProblems(withBell({ if: [{ quest: QUEST, is: 'active' }], picture: 'storm-cloud' }), battleContent)).toHaveLength(1);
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
      (quest['steps'] as Json[]).pop();
    });
    expect(storyContentProblems(noStep, battleContent)).toContain('dialogue/vetrinka.json node "bell": rings the storm bell, but no quest\'s helpStorm step has "vetrinka" as its caller');
    const noBell = withBell(undefined, (files) => {
      const quest = files.quests.quests.find((each) => each['id'] === QUEST)!;
      (quest['steps'] as Json[]).at(-1)!['caller'] = 'bavko';
    });
    expect(storyContentProblems(noBell, battleContent)).toEqual(
      expect.arrayContaining([
        'quests.json "treats-from-scratch" step "calm-the-storm": no node of dialogue/bavko.json rings the storm bell ({ "callStorm": { "started", "busy", "resting" } })',
      ]),
    );
    const bad = { say: { en: 'x', sl: 'x' }, callStorm: { started: 'a', busy: 'b', resting: 'c' }, next: 'a' };
    expect(DialogueNode.safeParse(bad).success).toBe(false);
  });

  it('stops a talk at the bell until the room answers, and shows the choice as a call', () => {
    const files = withBell();
    const content = loadStoryContent(files, battleContent);
    const progress = atBell(files);
    const opened = openConversation('vetrinka', progress, content)!;
    expect(opened.conversation?.node).toBe('bell-ask');
    const nodes = content.dialogue.get('vetrinka')!.nodes;
    const choice = nodes['bell-ask']!.choices![0]!;
    expect(choiceKind(nodes, choice)).toBe('calls');
    expect(CHOICE_PICTURES.calls).toBe('storm-cloud');
    const bell = advanceConversation(opened.conversation!, 0, progress, content)!.conversation!;
    expect(bell.node).toBe('bell');
    expect(conversationView(bell, progress, content)?.ends).toBe(false);
    expect(advanceConversation(bell, null, progress, content)).toBeNull();
    expect(callStormAt(bell, content)).toEqual({ started: 'bell-started', busy: 'bell-busy', resting: 'bell-resting' });
    expect(answerStormCall(bell, 'resting', progress, content)?.conversation?.node).toBe('bell-resting');
    expect(callStormAt(opened.conversation!, content)).toBeNull();
    expect(answerStormCall(opened.conversation!, 'started', progress, content)).toBeNull();
  });

  it('points the goal at the caller, counts a helped storm, and lets playStory pass the step', () => {
    const files = withBell();
    const content = loadStoryContent(files, battleContent);
    const progress = atBell(files);
    const goal = nextGoal(progress, content);
    expect(goal).toMatchObject({ kind: 'step', step: { kind: 'helpStorm', caller: 'vetrinka' } });
    expect(goalTile(goal!, post, content)).toEqual(post.npcs['vetrinka']);
    expect(questEvent(progress, { kind: 'stormHelped', storm: 'storm' }, content).changes).toEqual([]);
    expect(questEvent(progress, { kind: 'stormHelped', storm: 'great' }, content).changes).toEqual([expect.objectContaining({ quest: QUEST, change: 'done' })]);
    const played = playStory(progress, { ...liveStory, content }, 10);
    expect(played.stuck).toBe(false);
    expect(played.commands[0]).toEqual({ event: { kind: 'stormHelped', storm: 'great' } });
    expect(played.progress.story.done).toContain(QUEST);
  });
});
