# Scenes

A scene is a short script of several players playing at once, for a quick try-and-look loop:
`npm run scene -- scripts/scenes/<name>.json` plays it against this worktree's `npm run dev`
(or `--url http://127.0.0.1:<port>` for a built server, `npm start` after `npm run build`), and
saves what each player sees in `.proof/scenes/<name>/`. Start from one of the examples here.
Scratch scenes can live under `.proof/`, which git ignores. `scripts/lib/scene-file.mjs` is the
schema; the scene is refused, before any browser starts, when it does not fit.

```json
{
  "name": "my-scene",
  "about": "What the scene shows, in a sentence.",
  "players": [{ "id": "lan", "name": "Scena Lan", "browser": "chromium", "device": "iphone-portrait", "language": "en" }],
  "steps": [{ "do": "join", "player": "lan", "shot": "joined" }]
}
```

`name` matches the file name. **Players** are invented test profiles, made the first time a scene
runs and logged in by `name` after that. `avatar` is an id from `content/avatars.json` and `pin`
four digits; both are optional. `browser` is `chromium` or `webkit`, `device` is `iphone-portrait`
or `ipad-landscape`, and `language` is `en` or `sl`; each defaults to the first.
`"reducedMotion": true` makes the player's device ask for reduced motion. `"prepared": { "quest":
"the-grey-letter", "step": "lookout", "at": { "x": 33, "y": 14 } }` starts the player part way
through the story: before they join, their save is replaced by one the story bot played until that
quest's step (`scripts/lib/story-saves.mjs`), standing on that tile. A `"team": [{ "species":
"glowbun", "level": 8 }]` there gives them that team instead, at the quest's step or, without
`quest` and `step`, as a new player who already has it; `"healthPercent": 30` on a creature
starts it hurt, at that share of its health. `"map": "vetrnica"` there (an island's `map` from
`content/world.json`) stands the player on that island's tile instead of the start map's, with the
story flag that opens the island added to their save (`letters-on-vetrnica.json` does). It needs this worktree's
`npm run dev`, not `--url`, because the save is written into the dev server's database.

**Steps** run in order, each finished before the next starts. A player's first step is their `join`.

| Step | What it does |
| --- | --- |
| `{ "do": "join", "player": "lan" }` | Opens the player's page signed in, and waits until their courier stands in the world. A player with no creature yet first walks to the character the page points them to, talks until the starters are offered, and takes the first. |
| `{ "do": "walk", "player": "lan", "to": { "x": 19, "y": 10 } }` | Taps the on-screen tile nearest the target on foot, waits for the courier to stop, and repeats until it stands there. |
| `{ "do": "tap", "player": "lan", "tile": { "x": 19, "y": 17 } }` | One tap on a tile that is on screen, without waiting for the walk. The tile may be one no courier can stand on, to see the refusal. |
| `{ "do": "hold", "player": "lan", "direction": "right", "ms": 600 }` | Holds an arrow key that long. |
| `{ "do": "wait", "ms": 1000 }` | Waits. |
| `{ "do": "waitFor", "player": "lan", "until": { ... }, "ms": 15000 }` | Waits until the player's page shows everything in `until`, and fails after `ms` (15 s when left out). |
| `{ "do": "reload", "player": "lan" }` | Reloads the page and waits until the player is back in the world. |
| `{ "do": "drop", "player": "lan", "ms": 3000 }` | Cuts the page's game connection and refuses new ones for `ms`; then the page reconnects by itself. Returns at once, so the next steps run during the outage. |
| `{ "do": "meet", "player": "lan" }` | Walks to the tall grass nearest the spawn and steps about in it until the server sends a wild creature, then waits until the battle offers a choice, tapping the field to move its lines on. |
| `{ "do": "fight", "player": "lan", "slot": 3 }` | In a battle, taps the move in `slot` (0 to 3, the first when left out) and waits until the turn has played, tapping the field to move its lines on. Slot 3 is each starter's weather call, which does no damage, so the battle goes on. |
| `{ "do": "run", "player": "lan" }` | Runs from the battle (or plays on when running is not allowed), continues past the result and waits until the player is back in the world. |
| `{ "do": "play", "player": "lan" }` | Plays the tiny game open on the player's card the way a quick player wins it: pulls just after the float dips, taps each sparkle, stops the marker in the middle of the zone. With `"miss": true` it taps nothing and waits for the miss. Waits until the server has judged it, and fails when the outcome is not the one asked for. Open a game first with a `tap` on a spot or pot (the page walks up to it). |
| `{ "do": "ask", "player": "lan", "to": "zarja", "even": true }` | Taps the other player's courier, which must be on screen and within 4 tiles, and in the duel menu taps even match (`"even": false`: real levels). Needs a server with `ARENA_BATTLES=on` (`ARENA_BATTLES=on npm run dev`). |
| `{ "do": "answer", "player": "zarja", "yes": false }` | Waits for the duel card asking the player, then taps the tick (`true`) or the cross. |
| `{ "do": "pick", "player": "lan" }` | Waits for the player's duel pick screen and taps the tick, keeping the three creatures it offers first. |
| `{ "do": "watch", "player": "mira", "who": "lan" }` | Taps a courier carrying the duel mark, which must be on screen (any distance away), taps Watch on the card, and waits until the player watches that duel from the stands. |
| `{ "do": "giveUp", "player": "zarja" }` | Waits for the duel's give-up flag and holds it a little longer than the 2 seconds it needs. Giving up loses the duel. |
| `{ "do": "continue", "player": "lan" }` | Waits for the arena's result, taps the tick and waits until the player is back in the world. A watcher's result is the same tick. |
| `{ "do": "talk", "player": "lan", "npc": "bavko" }` | Taps the character (an id from `content/npcs.json`; the page walks up to them, walking closer by taps first when they are off screen) and plays the talk to its end: each line is waited for until it is typed out, then a tap goes on, taking the first choice. With `"open": true` it stops once the first line is typed out and leaves the talk open; a later `talk` to the same character goes on from there. |

`until` takes any of these:

- `"connection": "connected"`, or another status of the page's badge.
- `"settled": true`: the player's own courier stands still.
- `"at": { "x": 19, "y": 10 }`: it stands still there.
- `"sees": ["zarja"]` / `"away": ["zarja"]`: those players are shown connected / dimmed as away.
- `"seesAt": { "zarja": { "x": 20, "y": 10 } }`: those players are shown standing on those tiles.
- `"tagsApart": true`: no name tag on the page covers another.
- `"unmarked": true`: no walk marker is shown.
- `"welcome": ["together", "hidden"]`: the welcome line at the bottom says one of these (`"alone"`,
  `"together"`) or is `"hidden"`.
- `"refused": true`: the red cross flashes on a tapped tile that cannot be reached.
- `"toast": "hidden"`: no short message shows at the bottom, or `"toast": "duel.no"`: that one
  does (a string id from `content/strings.json`).
- `"duel": "asked"`: the duel card up on the player's page is the menu (`"menu"`), the card to
  watch a duelling courier (`"watch"`), their own ask waiting (`"asking"`), an ask to answer
  (`"asked"`), or none (`"none"`).
- `"arena": "rounds"`: the player is in a best-of-3 arena fight, such as a duel, watches a duel
  from the stands (`"watching"`), or is in none (`"none"`).
- `"arenaPhase": "picking"`: the arena fight shown is at that phase (`"picking"`, `"fighting"`,
  `"between"` rounds or `"ended"`).
- `"paused": true`: the arena fight shown waits for a player who dropped, or `false`: it does not.
- `"duelling": ["zarja"]` / `"watching": ["zarja"]` / `"trophy": ["zarja"]`: those players'
  name tags carry the duel mark / the watching mark / the trophy of a duel won in the last minute.
- `"hint": "tap"` / `"joystick"`: the first-visit walking hint shows for those controls, or
  `"hidden"`: it does not. Each scene browser starts with fresh storage, so a player sees it until
  their first walk.
- `"battle": "menu"`: the player's own battle waits for a choice, or `"none"`: no battle shows.
- `"sameBattle": true`: the battle shown is the one their last `meet` started, as after a reconnect.
- `"battling": ["zarja"]` / `"calm": ["zarja"]`: those players' name tags carry the battle mark /
  do not.
- `"talking": ["zarja"]` / `"quiet": ["zarja"]`: those players' name tags carry the speech mark of
  someone talking to a character / do not.
- `"talk": "open"` / `"none"`: the player's own talk box is open / closed.
- `"skilling": ["zarja"]` / `"idle": ["zarja"]`: those players are shown gathering or cooking (the
  action beside them and the skill mark on their name tag) / are not.
- `"game": "open"` / `"none"`: the player's own tiny game card is open / closed.
- `"spots": { "pebble-cove": "resting" }`: those spots (ids from `content/spots.json`) are drawn
  `"ready"` or `"resting"` for this player. A spot rests only for whoever gathered there.
- `"cue": "playing"` / `"none"`: a story cue such as the storm glimpse is playing on the player's
  screen / none is, and the camera follows their courier again.
- `"cues": 1`: how many story cues the page has played since it loaded.
- `"band": "shown"` / `"hidden"`: the storm band is on the player's horizon / is not.
- `"flags": ["storm-seen"]` / `"lacksFlags": ["storm-seen"]`: the player's story has / lacks those
  flags.

A wild battle that starts outside a `meet` is run from and noted, so a scene about walking is not
stopped by the tall grass. A `waitFor` with `battle` or `sameBattle` waits in the battle instead.

Any step may add `"shot": "<label>"`: after it, every joined player's screenshot and
`stateAsText()` are saved as `<step>-<label>-<player>.png` and `.json`. The run ends with each
player signed out, and fails on any console error, page error, failed or outside request.

Gotchas:

- The page reconnects after a drop only once its room has been up for 5 seconds (the SDK's
  `minUptime`), so `wait` 5000 after the last `join` before a `drop`.
- Tiles are map coordinates (`content/maps/<id>.tmj`) of the island the player stands on: the
  start map, or a prepared player's `map`. A `walk` to a tile no courier can stand on is refused.
  No step glides, so a player stays on the island they joined on.
- Test players' positions are saved like anyone's, so a second run starts them where the first
  ended. Begin with a `walk` to put each one where the scene needs them.
- `npm run dev`'s database is `.local-data/`, so test players stay in its profile list. The game
  allows 20 profiles; reuse the example names rather than inventing new ones each run.
