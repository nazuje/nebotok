import { describe, expect, it } from 'vitest';
import { greedyPolicy, type EncounterZone } from '../../src/index.ts';
import { liveStory } from '../support/story-content.ts';
import { liveMaps, liveZones, playAtStoryPace, winPercent, type PaceWorld } from '../support/story-pace.ts';

// A child who plays the story straight, with no extra fights, must be able to win where it sends
// them: the team that arrives at each zone wins at least 70% of its fights there, playing the
// strongest button. Every starter plays it several times, and the worst run counts.
const SEEDS = [1, 2, 3, 4, 5, 6];
const FIGHTS = 200;
const TARGET_PERCENT = 70;

const world: PaceWorld = { rules: liveStory, zones: liveZones, maps: liveMaps };

function zoneOf(id: string): EncounterZone {
  const zone = liveZones.get(id);
  if (!zone) throw new Error(`"${id}" is not in encounters.json`);
  return zone;
}

const runs = () => liveStory.starters.species.flatMap((starter) => SEEDS.map((seed) => ({ starter, seed, paced: playAtStoryPace(starter, world, `story-pace:${starter}:${seed}`) })));

describe('the story at story pace', () => {
  it('meets the grass of every map, at a winBattles step or on its island', () => {
    const placed = [...new Set(liveMaps.flatMap((map) => map.encounterAreas.map((area) => area.zone)))].toSorted();
    for (const { paced } of runs()) expect([...new Set(paced.arrivals.map((arrival) => arrival.zone))].toSorted()).toEqual(placed);
  });

  it('wins at least 70% of the fights in each zone with the team it arrives with', () => {
    const short = runs().flatMap(({ starter, seed, paced }) =>
      paced.arrivals.flatMap((arrival) => {
        const percent = winPercent(arrival.team, zoneOf(arrival.zone), FIGHTS, greedyPolicy, liveStory);
        const team = arrival.team.map((creature) => `${creature.species} L${creature.level}`).join(' + ');
        return percent < TARGET_PERCENT ? [`${arrival.zone} (${arrival.at}), ${starter} run ${seed}, ${team}: ${percent}%`] : [];
      }),
    );
    expect(short).toEqual([]);
  });
});
