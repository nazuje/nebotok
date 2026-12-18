import { readFileSync } from 'node:fs';
import encounters from '../../../../content/encounters.json' with { type: 'json' };
import worldFile from '../../../../content/world.json' with { type: 'json' };
import {
  EncountersFile,
  WorldSettings,
  addCreature,
  awardXp,
  befriendPolicy,
  befriendedCreature,
  createRng,
  emptyProgress,
  goalIsland,
  greedyPolicy,
  healTeam,
  learnTeamMoves,
  legalActions,
  markBefriended,
  nextGoal,
  playBattle,
  questEvent,
  readTiledMap,
  rollEncounter,
  runStoryCommand,
  sentOut,
  storyBotCommand,
  teamAfterBattle,
  wildBattleSetup,
  type BattleEvent,
  type BattlePolicy,
  type BattleState,
  type CreatureInstance,
  type EncounterZone,
  type Goal,
  type Progress,
  type QuestEvent,
  type StoryWorldRules,
  type WildEncounter,
  type WorldMap,
} from '../../src/index.ts';

/**
 * The story played at story pace: the story bot does what `nextGoal` asks, and every battle a step
 * asks for is fought for real in its zone, so the team grows only by the quests' rewards and the
 * fights the story itself needs, with no extra training. It notes the team that arrives at each
 * zone, so a test can check that team can win there.
 */

export const liveZones: ReadonlyMap<string, EncounterZone> = new Map(EncountersFile.parse(encounters).zones.map((zone) => [zone.id, zone]));

/** Every island's map, in world.json's order. */
export const liveMaps: readonly WorldMap[] = WorldSettings.parse(worldFile).islands.map(({ map }) => {
  const read = readTiledMap(map, JSON.parse(readFileSync(new URL(`../../../../content/maps/${map}.tmj`, import.meta.url), 'utf8')));
  if (!read.ok) throw new Error(read.problems.join('\n'));
  return read.map;
});

/** A young child's way to play a turn battle: the first button every time, and the first creature offered when one must be sent out. */
export const firstMovePolicy: BattlePolicy = (state, side) => legalActions(state, side)[0] ?? null;

/**
 * The team, at full health as after a shrine, that first meets a zone: at the `winBattles` step
 * that sends the courier there, or for grass no step names, on the courier's first goal on its
 * island. `at` says which.
 */
export type Arrival = { readonly zone: string; readonly at: string; readonly team: readonly CreatureInstance[] };

export type PacedStory = { readonly progress: Progress; readonly arrivals: readonly Arrival[]; readonly fights: number };

export type PaceWorld = { readonly rules: StoryWorldRules; readonly zones: ReadonlyMap<string, EncounterZone>; readonly maps: readonly WorldMap[] };

const MAX_COMMANDS = 300;
const MAX_TRIES = 200;

/** A wild creature of `zone`, rolled until one appears that `fits`. */
function meet(zone: EncounterZone, seed: string, fits: (wild: WildEncounter) => boolean): WildEncounter {
  const rng = createRng(`meet:${seed}`);
  for (let tries = 0; tries < MAX_TRIES * 20; tries += 1) {
    const wild = rollEncounter(zone, rng);
    if (wild && fits(wild)) return wild;
  }
  throw new Error(`no fitting creature in "${zone.id}"`);
}

type Played = { readonly state: BattleState; readonly events: readonly BattleEvent[] };

/** One wild battle of the whole team, at full health, against a creature of `zone`; the wild creature plays the greedy bot. */
function wildFight(team: readonly CreatureInstance[], zone: EncounterZone, seed: string, policy: BattlePolicy, rules: StoryWorldRules, fits: (wild: WildEncounter) => boolean = () => true): Played {
  const wild = meet(zone, seed, fits);
  const healed = healTeam({ ...emptyProgress(), team: [...team] }, rules.content.battle).team;
  return playBattle(wildBattleSetup(healed, wild, zone.weather), [policy, greedyPolicy], createRng(`battle:${seed}`), createRng(`bots:${seed}`), rules.content.battle);
}

/** How often `team` wins a wild battle in `zone` playing `policy`, over `fights` battles, in percent. */
export function winPercent(team: readonly CreatureInstance[], zone: EncounterZone, fights: number, policy: BattlePolicy, rules: StoryWorldRules): number {
  let wins = 0;
  for (let at = 0; at < fights; at += 1) if (wildFight(team, zone, `odds:${zone.id}:${at}`, policy, rules).state.outcome?.winner === 0) wins += 1;
  return (100 * wins) / fights;
}

/** The team after a battle, as the server settles it: health, experience and the moves of new levels, and a befriended creature. */
function settle(progress: Progress, played: Played, rules: StoryWorldRules): Progress {
  const content = rules.content.battle;
  const ended = teamAfterBattle(progress.team, played.state);
  const grown = awardXp(ended, played.state, sentOut(played.events), content);
  const after: Progress = { ...progress, team: learnTeamMoves(ended, grown.team, content).team };
  if (played.state.outcome?.reason !== 'befriended') return after;
  const creature = befriendedCreature(played.state, content);
  const added = addCreature(after, creature);
  return added ? markBefriended(added.progress, creature.species) : after;
}

type Pace = { progress: Progress; fights: number; lastZone: EncounterZone | null; readonly arrivals: Arrival[]; readonly islands: Set<string>; readonly seed: string };

/** Fights in `zone`, healed before each, until one ends the way `done` asks, and returns the quest event it counts. */
function fightUntil(pace: Pace, zone: EncounterZone, policy: BattlePolicy, rules: StoryWorldRules, done: (state: BattleState) => QuestEvent | null, fits?: (wild: WildEncounter) => boolean): QuestEvent {
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const played = wildFight(pace.progress.team, zone, `${pace.seed}:${pace.fights}`, policy, rules, fits);
    pace.fights += 1;
    pace.progress = settle(healTeam(pace.progress, rules.content.battle), played, rules);
    const event = done(played.state);
    if (event) return event;
  }
  throw new Error(`no fight in "${zone.id}" ended as the story needs after ${MAX_TRIES} tries`);
}

/** Notes the team for each zone of an island the courier comes to for the first time, apart from zones a `winBattles` step names. */
function noteIsland(pace: Pace, goal: Goal, world: PaceWorld, stepZones: ReadonlySet<string>): void {
  if (pace.progress.team.length === 0) return;
  const island = goalIsland(goal, world.maps, world.rules.content);
  if (island === null || pace.islands.has(island)) return;
  pace.islands.add(island);
  const zones = new Set(world.maps.find((map) => map.id === island)?.encounterAreas.map((area) => area.zone));
  const team = healTeam(pace.progress, world.rules.content.battle).team;
  for (const zone of zones) if (!stepZones.has(zone)) pace.arrivals.push({ zone, at: `island ${island}`, team });
}

/** The event a fighting step needs, fought for real; null for any other goal. */
function fightFor(pace: Pace, goal: Goal, world: PaceWorld): QuestEvent | null {
  if (goal.kind !== 'step') return null;
  const { step } = goal;
  const { rules } = world;
  if (step.kind === 'winBattles') {
    const zone = step.zone === undefined ? pace.lastZone : (world.zones.get(step.zone) ?? null);
    if (!zone) throw new Error(`step "${step.id}" has no zone to fight in`);
    if (goal.left === step.count) pace.arrivals.push({ zone: zone.id, at: `${goal.quest} ${step.id}`, team: healTeam(pace.progress, rules.content.battle).team });
    pace.lastZone = zone;
    return fightUntil(pace, zone, greedyPolicy, rules, (state) => (state.outcome?.winner === 0 ? { kind: 'battleWon', zone: zone.id } : null));
  }
  if (step.kind !== 'befriend') return null;
  const zone = pace.lastZone;
  if (!zone) throw new Error(`step "${step.id}" comes before any grass`);
  const fits = (wild: WildEncounter) => (step.species === undefined || wild.species === step.species) && (step.type === undefined || rules.content.battle.species.get(wild.species)?.type === step.type);
  return fightUntil(pace, zone, befriendPolicy, rules, (state) => (state.outcome?.reason === 'befriended' ? { kind: 'befriended', species: befriendedCreature(state, rules.content.battle).species } : null), fits);
}

/**
 * Plays the story from a new player choosing `starter` to its end, at story pace. The story's own
 * battles are played by the greedy bot (the strongest button); a `winBattles` step is fought in
 * its zone, a `befriend` step in the zone the story last sent the courier to, offering treats.
 * Every other step is the story bot's. Moves of new levels are learned as the server teaches them.
 */
export function playAtStoryPace(starter: string, world: PaceWorld, seed: string): PacedStory {
  const { rules } = world;
  const stepZones = new Set([...rules.content.quests.values()].flatMap((quest) => quest.steps.flatMap((step) => (step.kind === 'winBattles' && step.zone !== undefined ? [step.zone] : []))));
  const pace: Pace = { progress: emptyProgress(), fights: 0, lastZone: null, arrivals: [], islands: new Set(), seed };
  for (let commands = 0; commands < MAX_COMMANDS; commands += 1) {
    const goal = nextGoal(pace.progress, rules.content);
    if (!goal) return { progress: pace.progress, arrivals: pace.arrivals, fights: pace.fights };
    noteIsland(pace, goal, world, stepZones);
    const before = pace.progress.team;
    const event = fightFor(pace, goal, world);
    if (event) {
      pace.progress = questEvent(pace.progress, event, rules.content).progress;
    } else {
      const command = storyBotCommand(pace.progress, rules);
      if (!command) throw new Error(`the story bot is stuck at ${JSON.stringify(goal)}`);
      pace.progress = runStoryCommand(pace.progress, 'talk' in command && command.starter !== undefined ? { ...command, starter } : command, rules).progress;
    }
    pace.progress = { ...pace.progress, team: learnTeamMoves(before, pace.progress.team, rules.content.battle).team };
  }
  throw new Error(`the story did not end within ${MAX_COMMANDS} commands`);
}
