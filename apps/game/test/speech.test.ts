import { LANGUAGES, type Language, type QuestChanged } from '@nebotok/core';
import { describe, expect, it } from 'vitest';
import { questHint } from '../src/quest-toast.ts';
import { createSpeech, type ClipPlayer, type Voice } from '../src/speech.ts';
import { STORY } from '../src/talk-content.ts';
import { talkLine, type TalkLine } from '../src/talk.ts';
import type { VoiceClips } from '../src/voice-clips.ts';

const CLIPS: VoiceClips = {
  en: { narrator: { 'Find the shrine.': 'aaaa.mp3', 'Yes!': 'yyyy.mp3', 'Later.': 'llll.mp3' }, 'pitch2-pace3': { 'Hello!': 'bbbb.mp3' } },
  sl: { narrator: { 'Poišči svetišče.': 'cccc.mp3' } },
};
const PIP: Voice = { pitch: 2, pace: 3 };

/** A player that keeps what it was told instead of making sound; `end()` plays the current clip through. */
function recorder() {
  const heard: (string | 'stop')[] = [];
  let ended: (() => void) | undefined;
  const player: ClipPlayer = {
    play: (url, whenEnded) => {
      heard.push(url);
      ended = whenEnded;
    },
    stop: () => {
      heard.push('stop');
      ended = undefined;
    },
  };
  const end = () => {
    const was = ended;
    ended = undefined;
    was?.();
  };
  return { heard, player, end };
}

/** Speech over the test clips, or with `committed` over the clips the game ships. */
function speechWith(readToMe: boolean, language: Language = 'en', committed = false) {
  const { heard, player, end } = recorder();
  const setting = { readToMe, language };
  const speech = createSpeech({ language: () => setting.language, readToMe: () => setting.readToMe, player, ...(committed ? {} : { clips: CLIPS }) });
  return { heard, speech, setting, end };
}

describe('speech', () => {
  it('reads each line in its speaker voice, and the narrator\'s lines in the narrator\'s, while "Read to me" is on', () => {
    const { heard, speech, setting } = speechWith(true);
    speech.onLine(PIP, 'Hello!', 'happy');
    speech.onLine(null, 'Find the shrine.', null);
    setting.language = 'sl';
    speech.onLine(null, 'Poišči svetišče.', null);
    expect(heard).toEqual(['/voice/en/bbbb.mp3', '/voice/en/aaaa.mp3', '/voice/sl/cccc.mp3']);
  });

  it('never takes another voice\'s or language\'s clip, and a line with no clip stops the last one and stays silent', () => {
    const { heard, speech } = speechWith(true);
    speech.onLine(PIP, 'Hello!', null);
    speech.onLine({ pitch: 4, pace: 1 }, 'Hello!', null);
    speech.onLine(null, 'Hello!', null);
    speech.onLine(null, 'Poišči svetišče.', null);
    expect(heard).toEqual(['/voice/en/bbbb.mp3', 'stop', 'stop', 'stop']);
  });

  it('plays nothing with "Read to me" off: no line, no hint, only a stop for any clip a button started', () => {
    const { heard, speech } = speechWith(false);
    speech.onLine(PIP, 'Hello!', 'happy');
    speech.onLine(null, 'Find the shrine.', null);
    speech.onHint('Find the shrine.');
    expect(heard.filter((each) => each !== 'stop')).toEqual([]);
  });

  it('reads a new quest hint in the narrator\'s voice only while "Read to me" is on', () => {
    const on = speechWith(true);
    on.speech.onHint('Find the shrine.');
    on.speech.onHint('No clip for this.');
    expect(on.heard).toEqual(['/voice/en/aaaa.mp3', 'stop']);
  });

  it('reads a hint\'s following lines after it, one once the one before ends, and none with "Read to me" off', () => {
    const on = speechWith(true);
    on.speech.onHint('Find the shrine.', ['No clip.', 'Yes!']);
    expect(on.heard).toEqual(['/voice/en/aaaa.mp3']);
    on.end();
    expect(on.heard).toEqual(['/voice/en/aaaa.mp3', '/voice/en/yyyy.mp3']);
    const off = speechWith(false);
    off.speech.onHint('Find the shrine.', ['Yes!']);
    expect(off.heard).toEqual([]);
  });

  it('plays a speaker button\'s line whatever the setting, and says which lines have a clip', () => {
    const { heard, speech } = speechWith(false);
    speech.say(PIP, 'Hello!');
    speech.say(null, 'Not voiced.');
    expect(heard).toEqual(['/voice/en/bbbb.mp3', 'stop']);
    expect(speech.has(PIP, 'Hello!')).toBe(true);
    expect(speech.has(null, 'Hello!')).toBe(false);
    speech.stop();
    expect(heard.at(-1)).toBe('stop');
  });

  it('reads the choices after the line, each in the narrator\'s voice once the one before ends, skipping any without a clip', () => {
    const { heard, speech, end } = speechWith(true);
    speech.onLine(PIP, 'Hello!', 'happy', ['No clip.', 'Yes!', 'Later.']);
    expect(heard).toEqual(['/voice/en/bbbb.mp3']);
    expect(speech.speaking()).toEqual({ voice: PIP, text: 'Hello!' });
    end();
    expect(heard).toEqual(['/voice/en/bbbb.mp3', '/voice/en/yyyy.mp3']);
    expect(speech.speaking()).toEqual({ voice: null, text: 'Yes!' });
    end();
    expect(speech.speaking()).toEqual({ voice: null, text: 'Later.' });
    end();
    expect(heard).toEqual(['/voice/en/bbbb.mp3', '/voice/en/yyyy.mp3', '/voice/en/llll.mp3']);
    expect(speech.speaking()).toBeNull();
  });

  it('reads a line without a clip straight to its choices, and nothing with "Read to me" off', () => {
    const on = speechWith(true);
    on.speech.onLine(PIP, 'Not voiced.', null, ['Yes!']);
    expect(on.heard).toEqual(['/voice/en/yyyy.mp3']);
    const off = speechWith(false);
    off.speech.onLine(PIP, 'Hello!', null, ['Yes!', 'Later.']);
    off.end();
    expect(off.heard.filter((each) => each !== 'stop')).toEqual([]);
  });

  it('stops reading the choices once stopped, or once another line or a speaker button cuts in', () => {
    const { heard, speech, end } = speechWith(true);
    speech.onLine(PIP, 'Hello!', null, ['Yes!', 'Later.']);
    speech.stop();
    end();
    expect(heard).toEqual(['/voice/en/bbbb.mp3', 'stop']);
    expect(speech.speaking()).toBeNull();
    const cut = speechWith(false);
    cut.speech.say(PIP, 'Hello!', ['Yes!', 'Later.']);
    cut.end();
    expect(cut.heard).toEqual(['/voice/en/bbbb.mp3', '/voice/en/yyyy.mp3']);
    cut.speech.say(null, 'Find the shrine.');
    cut.end();
    expect(cut.heard).toEqual(['/voice/en/bbbb.mp3', '/voice/en/yyyy.mp3', '/voice/en/aaaa.mp3']);
  });
});

/** The voice the talk box gives Speech.onLine (src/talks.ts). */
const voiceOf = (line: TalkLine) => (line.speaker ? (STORY.npcs.get(line.speaker)?.voice ?? null) : null);
const lines = (language: Language) =>
  [...STORY.dialogue].flatMap(([npc, dialogue]) => Object.entries(dialogue.nodes).map(([node, said]) => talkLine({ npc, node, choices: (said.choices ?? []).map((_, index) => index) }, STORY, language)!));

describe('speech with the committed clips', () => {
  it('finds a clip for a character\'s line and for a narrator\'s line in both languages, in a different voice', () => {
    for (const language of LANGUAGES) {
      const all = lines(language);
      const character = all.find((line) => line.speaker !== null && voiceOf(line) !== null && !line.say.includes('{'))!;
      const narrator = all.find((line) => line.speaker === null && !line.say.includes('{'))!;
      const { heard, speech } = speechWith(true, language, true);
      speech.onLine(voiceOf(character), character.say, character.mood);
      speech.onLine(null, narrator.say, narrator.mood);
      expect(heard).toHaveLength(2);
      for (const url of heard) expect(url).toMatch(new RegExp(`^/voice/${language}/[0-9a-f]{16}\\.mp3$`));
      expect(heard[0]).not.toBe(heard[1]);
    }
  });

  it('has a clip in the narrator\'s voice for every choice, in both languages', () => {
    for (const language of LANGUAGES) {
      const { speech } = speechWith(true, language, true);
      const choices = lines(language).flatMap((line) => line.choices);
      expect(choices.length).toBeGreaterThan(0);
      for (const choice of choices) expect(speech.has(null, choice.say), `${language} "${choice.say}"`).toBe(true);
    }
  });

  it('reads the hint of a quest just started and of a step just done, and nothing for a quest done', () => {
    const quest = [...STORY.quests.values()].find((each) => each.steps.length > 1);
    expect(quest).toBeDefined();
    const started: QuestChanged = { quest: quest!.id, change: 'started', step: 0, rewards: null, cue: null };
    const stepped: QuestChanged = { quest: quest!.id, change: 'step', step: 1, rewards: null, cue: null };
    const done: QuestChanged = { quest: quest!.id, change: 'done', step: quest!.steps.length, rewards: null, cue: null };
    for (const language of LANGUAGES) {
      expect(questHint(started, language)).toBe(quest!.steps[0]!.hint[language]);
      expect(questHint(stepped, language)).toBe(quest!.steps[1]!.hint[language]);
      expect(questHint(done, language)).toBeNull();
      const { heard, speech } = speechWith(true, language, true);
      speech.onHint(questHint(started, language)!);
      expect(heard).toEqual([expect.stringMatching(new RegExp(`^/voice/${language}/[0-9a-f]{16}\\.mp3$`))]);
    }
  });
});
