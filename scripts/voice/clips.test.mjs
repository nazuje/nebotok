import { describe, expect, it } from 'vitest';
import { buildManifest } from './lib.mjs';
import { checkClips, clipProblems, plannedClips } from './clips.mjs';
import { SPOKEN_STRINGS, voiceLines } from './lines.mjs';

const say = (en, sl) => ({ en, sl });
/** A job sentence in every form a count takes, starting with `verb` in English. */
const sentences = (verb) => ({ en: { one: `${verb} {count} fish.`, other: `${verb} {count} fish.` }, sl: { one: 'Ena.', two: 'Dve.', few: '{count} ribe.', other: '{count} rib.' } });
const STORY = {
  npcs: { npcs: [{ id: 'oli', voice: { pitch: 4, pace: 1 } }] },
  dialogue: {
    oli: {
      nodes: {
        hello: { say: say('Hello!', 'Živjo!'), choices: [{ say: say('Hi.', 'Živjo.'), next: 'bye' }] },
        bye: { say: say('Bye, {name}.', 'Adijo, {name}.') },
        told: { say: say('Hello!', 'Živjo!'), speaker: 'narrator' },
      },
    },
  },
  quests: { quests: [{ id: 'walk', name: say('A walk', 'Sprehod'), summary: say('Go for a walk.', 'Pojdi na sprehod.'), steps: [{ id: 'go', hint: say('Hi.', 'Živjo.') }] }] },
};

describe('voiceLines', () => {
  it('voices talk lines as their speaker, and choices and quest text as the narrator', () => {
    const { lines } = voiceLines(STORY);
    const en = lines.filter((line) => line.language === 'en');
    expect(en.map(({ voice, text }) => [voice, text])).toEqual([
      [{ pitch: 4, pace: 1 }, 'Hello!'],
      [null, 'Hi.'],
      [null, 'Hello!'],
      [null, 'A walk'],
      [null, 'Go for a walk.'],
      [null, 'Hi.'],
    ]);
  });

  it('skips lines with a placeholder and says where they are', () => {
    expect(voiceLines(STORY).skipped).toEqual([
      { language: 'en', voice: { pitch: 4, pace: 1 }, text: 'Bye, {name}.', from: 'dialogue/oli.json bye' },
      { language: 'sl', voice: { pitch: 4, pace: 1 }, text: 'Adijo, {name}.', from: 'dialogue/oli.json bye' },
    ]);
  });

  it('voices each move name as the narrator, for the loadout picker', () => {
    const moves = { moves: [{ id: 'sun-tap', name: say('Sun Tap', 'Sončni dotik') }] };
    expect(voiceLines({ ...STORY, moves }).lines.filter(({ from }) => from.startsWith('creatures/'))).toEqual([
      { language: 'en', voice: null, text: 'Sun Tap', from: 'creatures/moves.json sun-tap name' },
      { language: 'sl', voice: null, text: 'Sončni dotik', from: 'creatures/moves.json sun-tap name' },
    ]);
  });

  it('voices the spoken strings.json lines as the narrator, and refuses a missing one', () => {
    const strings = Object.fromEntries(SPOKEN_STRINGS.map((id) => [id, say(`${id} en`, `${id} sl`)]));
    const spoken = voiceLines({ ...STORY, strings }).lines.filter(({ from }) => from.startsWith('strings.json'));
    expect(spoken).toContainEqual({ language: 'sl', voice: null, text: 'duel.asked sl', from: 'strings.json duel.asked' });
    expect(spoken).toHaveLength(SPOKEN_STRINGS.length * 2);
    const { 'duel.asked': _gone, ...without } = strings;
    expect(() => voiceLines({ ...STORY, strings: without })).toThrow(/duel\.asked/);
  });

  it('voices each job sentence as the narrator, at every count the board can ask for and for every character', () => {
    const jobs = {
      countGrowth: { afterLevel: 1, percentPerLevel: 50 },
      outgrownAfter: 2,
      templates: [
        { id: 'fish', kind: 'gather', count: [1, 2], needs: { skill: 'fishing', level: 1 }, say: sentences('Catch') },
        { id: 'post', kind: 'deliver', count: [3, 3], to: ['oli'], needs: { skill: 'fishing', level: 1 }, say: { oli: sentences('Take') } },
        { id: 'quiet', kind: 'cook', count: [1, 1], needs: { skill: 'cooking', level: 1 } },
      ],
    };
    const spoken = voiceLines({ ...STORY, skills: { skills: { maxLevel: 20 }, jobs } }).lines.filter(({ from }) => from.startsWith('jobs.json'));
    expect(spoken.filter(({ language }) => language === 'sl').map(({ text, from }) => [from, text])).toEqual([
      ['jobs.json fish × 1', 'Ena.'],
      ['jobs.json fish × 2', 'Dve.'],
      ['jobs.json fish × 3', '3 ribe.'],
      ['jobs.json post to oli × 3', '3 ribe.'],
      ['jobs.json post to oli × 4', '4 ribe.'],
    ]);
    expect(spoken.every(({ voice }) => voice === null)).toBe(true);
    expect(spoken.filter(({ language }) => language === 'en').map(({ text }) => text)).toContain('Take 4 fish.');
  });

  it("voices each island's name, and its hint and wake line when it has them, as the narrator", () => {
    const world = { islands: [{ id: 'home', name: say('Home', 'Dom') }, { id: 'far', name: say('Far', 'Daleč'), hint: say('Ask Oli.', 'Vprašaj Olija.'), wake: say('You wake up far.', 'Zbudiš se daleč.') }] };
    const spoken = voiceLines({ ...STORY, world }).lines.filter(({ from }) => from.startsWith('world.json'));
    expect(spoken.filter(({ language }) => language === 'en').map(({ voice, text, from }) => [voice, text, from])).toEqual([
      [null, 'Home', 'world.json home name'],
      [null, 'Far', 'world.json far name'],
      [null, 'Ask Oli.', 'world.json far hint'],
      [null, 'You wake up far.', 'world.json far wake'],
    ]);
  });

  it('voices each form of a Slovenian line written for boys and girls apart', () => {
    const story = { ...STORY, quests: { quests: [{ ...STORY.quests.quests[0], name: say('Done', { m: 'Prišel si', f: 'Prišla si' }) }] } };
    const sl = voiceLines(story).lines.filter((line) => line.language === 'sl').map(({ text }) => text);
    expect(sl).toEqual(expect.arrayContaining(['Prišel si', 'Prišla si']));
  });
});

describe('plannedClips', () => {
  const fixes = { en: {}, sl: { živjo: 'ʒˈiːʋjɔ' } };

  it('makes one clip per language, voice and line', () => {
    const clips = plannedClips(voiceLines(STORY).lines, fixes);
    expect(clips.filter((clip) => clip.language === 'en').map(({ voiceKey, text }) => `${voiceKey} ${text}`)).toEqual([
      'pitch4-pace1 Hello!',
      'narrator Hi.',
      'narrator Hello!',
      'narrator A walk',
      'narrator Go for a walk.',
    ]);
    const hello = clips.filter((clip) => clip.text === 'Hello!');
    expect(hello[0].file).not.toBe(hello[1].file);
  });

  it('renames only the clips whose words got a new fix', () => {
    const before = plannedClips(voiceLines(STORY).lines, fixes);
    const after = plannedClips(voiceLines(STORY).lines, { ...fixes, sl: { ...fixes.sl, sprehod: 'sprˈɛːxɔt' } });
    const changed = after.filter((clip, index) => clip.file !== before[index].file).map(({ text }) => text);
    expect(changed).toEqual(['Sprehod', 'Pojdi na sprehod.']);
  });
});

describe('clipProblems', () => {
  const clips = plannedClips(voiceLines(STORY).lines, { en: {}, sl: {} });
  const manifest = buildManifest(clips, ['en', 'sl']);
  const files = (language) => clips.filter((clip) => clip.language === language).map(({ file }) => file);
  const plan = { clips, manifest };

  it('finds nothing when every clip and the manifest are in place', () => {
    expect(clipProblems(plan, manifest, { en: files('en'), sl: files('sl') })).toEqual([]);
  });

  it('finds a missing clip, a stale clip and an old manifest', () => {
    const problems = clipProblems(plan, { en: {}, sl: {} }, { en: files('en').slice(1), sl: [...files('sl'), 'old.mp3'] });
    expect(problems[0]).toMatch(/voice-clips\.json is out of date/);
    expect(problems).toContain('1 line(s) have no clip:');
    expect(problems).toContain('1 clip(s) in apps/game/public/voice/sl/ that no line uses:');
    expect(problems.at(-1)).toMatch(/npm run voice/);
  });
});

describe('the committed clips', () => {
  it('match content/ exactly', () => {
    expect(checkClips().problems).toEqual([]);
  });
});
