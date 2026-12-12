# packages/core

Every game rule lives here, and it must give the same answer anywhere it runs: on the server now,
in the browser later.

- **Determinism contract.** Same seed and same commands, same result, on every machine. Randomness
  comes only from an RNG passed in (`createRng` / `rngFromState` in `src/rng.ts`); the current time
  comes in as an argument. Iterate in a fixed order (sort keys before hashing or looping when order
  matters). `Math.sin`, `Math.exp` and similar may differ between JavaScript engines; keep them out
  of rules, and prefer integer maths.
- **Boundary.** The only package core may import is `zod`; `npm run core:boundary` enforces it. The
  tsconfig has no DOM or Node types, so a stray `window` or `process` fails the type check.
- **Golden replays** (`fixtures/golden/*.json`) record the hash that a seed and a list of commands
  must produce. A changed hash means rule behaviour moved. Before running `npm run golden:update`,
  find which rule changed and why, confirm the change was intended, and say so in the commit
  message. A hash that changes from a refactor is a bug. Battle goldens (`fixtures/golden/battle/`)
  replay against a frozen copy of the creature content in `fixtures/golden/battle/content/` (with
  `items.json` and `befriending.json`), not `content/`, so editing the real creatures never moves them. Change the frozen copy only
  to exercise new rules, and re-record the goldens with it. The property tests in `test/property`
  battle on the live `content/creatures/`, so every new creature is still played.
- **Battles** live in `src/battle/`: `battleStep(state, actions, rng, content)` is a pure step that
  returns the next state and the events the client animates. Bots in `bots.ts` drive the tests, and
  `node scripts/battle-sim.mjs` prints how greedy and random bots fare against each other, and how
  each species and weather type fares one on one (`roundRobin` in `simulate.ts`).
- **Arena fights** live in `src/arena/` (rules in `docs/arena.md`): `arenaStep(state, inputs, content)`
  is a pure 60 Hz step in whole numbers only (`fixed.ts`: a direction table, `isqrt`, division
  that truncates towards zero), so V8 and Safari agree and mirrored fights end mirrored. A unit test
  refuses `Math.random`, `Date.now`, trigonometry and `sqrt` there. Arena goldens
  (`fixtures/golden/arena/`) and fight goldens (`fixtures/golden/arena/fights/`: wild fights and
  best of 3s through `fightStep`) replay against `fixtures/golden/arena/content/` and are recorded
  by `npm run golden:update`, after the same check as battle goldens. The computer's mind is
  `src/arena/mind.ts` (`wildInput`, `mindFight`); `node scripts/arena-sim.mjs` plays its skills
  against each other for every species pair and checks docs/arena.md's balance targets.
- **Wild creatures and progress:** `rollEncounter` (`src/encounter.ts`), `befriendChance`
  (`src/befriend.ts`), team, storage, treat and shrine rules (`src/creatures.ts`, pure functions on a
  `Progress`), experience (`src/growth.ts`), the moves a level up teaches or offers
  (`src/learning.ts`) and arena loadouts (`src/loadout.ts`: the default, the repair and what a
  level up fills). The payloads of the battle and team messages, and
  `battleView`, are in `src/messages.ts`; `docs/protocol.md` explains the flow.
- **Saves** live in `src/save.ts`. Changing their shape follows the `change-save-format` skill.
- **Story:** talks (`src/dialogue.ts`), quests (`src/quests.ts`), the bag (`src/inventory.ts`) and
  the links between the story files (`src/story.ts`), pure functions on a `Progress`; their
  messages are in `src/story-messages.ts`. `playStory` (`src/story-bot.ts`) plays the story by
  `nextGoal`. Story goldens (`fixtures/golden/story/`) replay against their own frozen content in
  `fixtures/golden/story/content/`; `npm run golden:update` does not record them yet, so take the
  new hash from the failing test, after the same check as above.
- **Skills:** levels (`src/skills.ts`), the tiny games and their judging (`src/attempts.ts`),
  gathering and cooking (`src/gathering.ts`) and the job board (`src/jobs.ts`); their messages are
  in `src/skill-messages.ts`. `node scripts/skill-sim.mjs` prints the minutes to each level.
  Skills goldens (`fixtures/golden/skills/`) replay against their own frozen content in
  `fixtures/golden/skills/content/`; like story goldens, take a new hash from the failing test.
- **Together:** trades (`src/trade.ts`: reach, offers and `applyTrade`, the all-or-nothing
  swap) and their messages (`src/trade-messages.ts`), and phrases and emotes
  (`src/together-content.ts`, `src/together-messages.ts`). `test/property/trade.property.test.ts`
  checks that a trade makes and loses nothing.
- **Content schemas** live in `src/content.ts` (battle, arena and world) and `src/story-content.ts`
  (story), registered by file name in `src/content-files.ts`. The arena checks that span
  `arena.json`, `moves.json` and `species.json` are in `src/arena-links.ts`. The arena goldens'
  frozen copy holds `moves.json`, `species.json`, `arena.json`, `weather.json`,
  `battle-rules.json` and, for treats, `items.json`. Adding a kind of content follows the `add-content` skill.
- Tests: `test/unit` (level 0), `test/property` with fast-check and `test/golden` (level 1),
  `test/saves` (level 2).
