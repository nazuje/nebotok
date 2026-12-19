# Protocol

How the browser talks to the server: an HTTP API for profiles and sessions, then one Colyseus room,
`world`, for every island of the shared sky, and one `arena` room per real-time fight (see "Arena fights"). The shapes live in `packages/core` (`src/protocol.ts`,
`src/profile.ts`, `src/messages.ts` for battles and teams, `src/story-messages.ts` for talks and
`src/skill-messages.ts` for skills and jobs, `src/duel-messages.ts` for duels, `src/trade-messages.ts` for trades and
`src/together-messages.ts` for phrases and emotes, `src/islands.ts` for gliding, `src/storm-messages.ts` for storms), so client and server import the
same zod schemas and constants. A change the client relies on bumps `PROTOCOL_VERSION` (now **22**),
including a change to what the server accepts or requires with the same messages: protocol 7 is
protocol 6 with the starter only through a talk, protocol 8 adds skills and the job board,
protocol 9 judges the tiny games exactly as they are drawn, protocol 10 adds the player's
settings ("Read to me"), protocol 11 adds arena loadouts and the turtle setting
(`loadout.set`, `settings.turtle`; see "Arena fights"), protocol 12 the arena room, its input
and its messages, protocol 13 duels (`duel.*` and `arena` in `welcome`), protocol 14 picking
three for a best of 3 (`arena.pick` and the arena room's `picking` and `between` phases), and
protocol 15 the duel island and watching (`duel.watch`, giving up, the duel marks on players and
`watching` in `arena.started`), and protocol 16 the sounds setting (`settings.sounds` and `sounds` in
`settings`), and protocol 17 trading, phrases and emotes (`trade.*`, `say`, the refusal
`noStanding`, and `trading`, `bubble` and `bubbleCount` on players; see "Trading, phrases and emotes"),
protocol 18 a move offered mid-trade (`move.choose` taken while trading, `trade.ready` refused
while a move offer waits, and a stale offer refused `invalid`), and protocol 19 islands (`map` and
`gliding` on each player instead of the room-wide `map`, `glide.start` with `GLIDE_MS`, the refusal
`locked`, and duels, trades and watching only on the same island; see "Islands and gliding"), and protocol 20 storms
(`storm` in the room state, `storm.pop`, `storm.ended` and `storm.reward`; see "Storms"), and protocol 21 island views (each client gets only
the couriers on its own island, and the storm's wisps only on the storm's island; see "Room state"), and protocol 22
the great storm (`kind`, `stage`, `mark`, `spots`, `beacons` and `beams` on `storm`, `kind` on
`storm.ended` and `storm.reward`, and the storm bell in talks; see "The great storm").
`scripts/lib/protocol-contract.test.mjs` hashes the message names, the client message schemas, the
attempt timing constants, server switches such as `STARTER_NEEDS_TALK` and `SKILLS_NEED_STARTER`,
the duel, trade and bubble rules, `GLIDE_MS`, the storm rules (`STORM_REACH`, the kinds, stages and bell answers, `GREAT_AFTER_MS`, `EYE_SPOT_GAP`, `MAX_EYE_SPOTS`), the room state fields sent only for a client's own island, and the arena room's name, input fields, messages and limits, and fails until the hash is recorded for a new version in `PROTOCOL_CONTRACTS`.

Everything is same-origin: the page, the API, the maps and the WebSocket all come from the server
that served the page. In development Vite proxies `/colyseus/*` to the server and strips the prefix,
so the client prefixes every path below with `/colyseus` there.

## Profiles and sessions (HTTP)

All under `/api`, JSON only, at most 1 KB per body. Responses carry `Cache-Control: no-store` and no
CORS headers. A POST, PUT or DELETE must have an `Origin` header naming this same host (else 403)
and a POST or PUT must be `Content-Type: application/json` (else 415). Each client address may make
120 API requests a minute, 10 logins, 5 profile creations and 5 tries at adding a PIN; past that the
answer is 429 with `Retry-After`.

| Request | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/profiles` | none | 200, `ProfileSummary[]` in creation order | |
| `POST /api/profiles` | `{ name, avatar, pin? }` | 201, the new `ProfileSummary` | 400 `nameInvalid` / `pinInvalid`, 409 `nameTaken` / `full` |
| `POST /api/sessions` | `{ profileId, pin? }` | 200, `LoginResponse` | 400 `pinInvalid` (PIN missing or malformed), 401 `pinWrong`, 404 `unknown`, 423 `locked`, 429 `busy` |
| `PUT /api/profiles/current/pin` | `{ pin }`, `Authorization: Bearer <token>` | 200, the profile's `ProfileSummary` | 400 `pinInvalid` (PIN missing or malformed) / `unknown`, 401 `signedOut`, 409 `hasPin`, 429 `busy` |
| `DELETE /api/sessions/current` | none, `Authorization: Bearer <token>` | 204, always | |

- `ProfileSummary` is `{ id, name, avatar, hasPin, lockedForSeconds }`; it never includes a PIN.
- `LoginResponse` is `{ token, expiresAt, profile }`. The token is 43 base64url characters. Keep it
  in `localStorage` under `nebotok:session` as `{ "token": "…", "profile": { id, name, avatar } }`;
  the client reads it from there, and uses the profile part only to show who is playing.
- Every error body is `ApiError`, `{ error, retryAfterSeconds? }`, where `error` is one of
  `PROFILE_ERRORS`. The client shows the string `profile.error.<error>` from `content/strings.json`.
  Anything unexpected (malformed JSON, too big, server fault) answers `unknown` with a fitting status
  and never a stack trace.
- **Names:** 1 to 16 letters (A to Z plus č, š, ž, ć, đ, either case) and single spaces, trimmed.
  Names are unique ignoring case. At most `MAX_PROFILES` (20) profiles.
- **Avatars:** an `id` from `content/avatars.json`.
- **PINs:** optional, exactly four digits. Five wrong PINs in a row lock the profile (`locked`, with
  `retryAfterSeconds`): for 60 seconds the first time, and twice as long each time it is locked
  again (2 minutes, 4 minutes and so on, at most an hour). A right PIN resets both counts. Only one
  PIN check per profile runs at a time; a second one meanwhile is `busy`.
- **Sessions** last 180 days. Each login starts a new session and ends the profile's previous one,
  so a token is good on one device at a time. Logout ends the session and closes the profile's seat
  in the world (close code `signedOut`). A PIN reset or a deletion with `scripts/admin.sh` closes
  the seat with the same code, at its next reconnection or within 30 seconds.
- **Adding a PIN:** a profile made without a PIN gets one with `PUT /api/profiles/current/pin`,
  signed in as that profile (no session, or one that ended, is 401 `signedOut`). It works only
  while the profile has no PIN (409 `hasPin` otherwise); changing or removing a PIN stays with
  `scripts/admin.sh`. The session that added it goes on, and every other session of the profile
  ends, so a seat in the world held with one of those closes with `signedOut` at once.

## Maps (HTTP)

`GET /maps/<map>.tmj` is the Tiled map of an island, as named by a player's `map` in the room state; `GET /maps/sky-tiles.png` is its
tileset image, for tools (the game draws its tiles from the art bundled in it, `content/art/`). Clients read the map with `readTiledMap` from core, the same function the server uses, so
predicted walking matches the server's.

## Joining the world (Colyseus)

```ts
client.auth.token = token;
const room = await client.joinOrCreate('world', { protocol: PROTOCOL_VERSION, language });
```

The SDK sends the token as `Authorization: Bearer <token>`. `language` (`en` or `sl`) is optional;
it is stored in the save. Like `/api`, the join request (`POST /matchmake/…`) gets no CORS headers;
its body must declare a `Content-Length` (else 411) of at most 1 KB (else 413). A refused join
throws a `ServerError`:

| `error.code` | Meaning | What the client does |
| --- | --- | --- |
| `ErrorCode.AUTH_FAILED` (525) | No token, or one that is expired, logged out or replaced | Forget the token, show the profile screen |
| `ErrorCode.MATCHMAKE_INVALID_CRITERIA` (521) | Missing or different `protocol` | The page is out of date: reload |

One profile has one character. Joining again from another device takes the character over, where it
stands, and the older connection is closed with `CLOSE_CODES.replaced`. The server has exactly one
world room: it holds `MAX_PLAYERS` (twice `MAX_PROFILES`), stays open while nobody plays, and
refuses to open a second one, so every profile meets everyone else and holds one seat at most.

## Room state

```text
WorldState
  playerCount  uint16   players in the room, connected or waiting to reconnect
  stepMs       uint16   how long one step takes (200 at 5 tiles a second)
  players      map<sessionId, Player>   your own and the others on your island only (protocol 21)
  storm        StormState   the one storm over an island, for everyone (protocol 20, see "Storms")

Player
  name, avatar       string
  map                string   the island map the player is on, served at /maps/<map>.tmj; during a
                              glide the one they took off from (protocol 19)
  x, y               uint16   the tile the player stands on, or is stepping onto, on `map`
  facing             'up' | 'down' | 'left' | 'right'
  moving             boolean
  connected          boolean  false while the player's connection is lost
  gliding            boolean  true while the player glides to another island (protocol 19)
  inBattle           boolean  true while the player is in a battle
  talking            boolean  true while the player is talking to a character
  skill              string   '' or the skill the player is doing: foraging, fishing or cooking
  duelling           boolean  true while the player fights a duel (with inBattle); others may watch
  watching           boolean  true while the player watches a duel, standing still
  trophy             boolean  true for 60 s after the player won a duel
  trading            boolean  true while the player has a trade open (protocol 17)
  bubble             string   '' or the emote or phrase id shown over the courier (protocol 17)
  bubbleCount        uint16   one more for every bubble shown, wrapping, so a repeat shows again
```

The key of `players` is the Colyseus `sessionId`; your own is `room.sessionId`. Nothing else about a
profile is in the state: no team, treats or battle. Those go only to their player, as messages (see
"Battles, teams and treats" below).

**Island views** (protocol 21). Every island shares the one room, but each client gets its own
slice of the state through a Colyseus `StateView` (`apps/server/src/island-views.ts`): its own
courier always, the other couriers whose `map` is its own courier's, and `storm.wisps` only while
`storm.map` is its island. A courier on another island is not in `players` at all, so a page
cannot read its name or tile. A gliding courier keeps the `map` it took off from until it lands,
so it stays in that island's views, marked `gliding`, and moves to the views of the island it lands
on in the same patch as its new `map`: it leaves with `onRemove` on the island behind and arrives
with `onAdd` on the new one. Off the storm's island `storm.wisps` is missing from the state, or
empty for a page that stood under the storm before, so a page reads it as optional. Everything else, `playerCount` included, everyone
gets. The view is built afresh on joining, on coming back after a drop and on a take-over. A page
still draws only the couriers whose `map` is its own player's and who are not gliding (see
"Islands and gliding"): the server's views make that true already, and the page's check hides the
gliding ones and stays as a second line.

Views have a price: with them Colyseus encodes each patch once per client instead of once for
everyone. For a family's couriers it is small: with `MAX_PROFILES` (20) walking on one island a
patch took about 1.2 ms instead of 0.8 ms, at 20 patches a second, and split over two islands each
client received about half the bytes. Joining, leaving and landing update the views; a tick only
checks whether the storm moved.

## Messages

Every message is checked by a strict zod schema. A message that does not match closes the
connection with Colyseus's `WITH_ERROR` (4002). More than 30 messages a second also disconnects.
More than 5 `walk.to` a second are not an error: the extra ones are dropped without an answer.

Client to server:

| Type | Payload | Effect |
| --- | --- | --- |
| `ping` | `{ sentAt: number }` | Answered with `pong`, same payload |
| `walk.to` | `{ x, y, from? }`, integers 0 to 1023 | Walk along the cheapest path (core `findPath`: around tall grass unless the tile is grass or the way around is much longer) to that tile. A tile off the map is ignored. |
| `walk.hold` | `{ direction, from? }` | Walk that way tile after tile until `walk.stop` or another intent. At a blocked tile the player turns to face it and waits. |
| `walk.stop` | `{ from? }` | Finish the current step and stand still |
| `settings.set` | `{ readToMe: boolean }` | Change the player's own settings: saved with the player at once and sent back as `settings`. Counts against the request limit of talks, battles and skills. |
| `settings.turtle` | `{ on: boolean }` | Turn the turtle setting on or off, like `settings.set`; refused `inBattle` during a fight (see "Arena fights") |
| `settings.sounds` | `{ on: boolean }` | Turn the player's sounds (effects and haptics) on or off, like `settings.set`, also during a fight (protocol 16) |

A new intent replaces the old one. A step that has started always finishes, so the player ends on a
whole tile.

`from` is `{ x, y }`, the tile the client planned the command from: the tile its prediction had
claimed, or the next one when that step was nearly over. The server runs the same rule, core
`planCommand`: when `from` is one of the next `CATCH_UP_STEPS` (2) tiles of the player's current
intent, the player carries on to it and the command starts there; a walk whose route from `from`
the player has already stepped onto is joined where it stands; otherwise, or without `from`, the
command starts from the player's own tile. `from` never moves a player anywhere its own intent or
a path on the map would not, so a wrong one only costs the client a correction. Without it, a client
and server planning from tiles a step apart often pick different, equally short routes, and the
client's courier would have to jump back to the server's.

Server to client:

| Type | Payload | When |
| --- | --- | --- |
| `welcome` | `Welcome`: `{ protocol, world, playerCount, messageKey, arena }`: `arena` whether arena fights are on (`ARENA_BATTLES`), so the page offers duels (protocol 13) | Right after joining |
| `pong` | `{ sentAt }` | Answer to `ping` |
| `walk.refused` | `{ x, y }` | A `walk.to` target on the map that cannot be reached; drop any predicted path |
| `settings` | `{ readToMe, turtle, sounds }` | On joining, after `skills`, and after each `settings.set`, `settings.turtle` and `settings.sounds`. Only this seat changes them, so a reconnection keeps what the page has. |

**Settings.** The player's own settings live in their save, so they follow the player to any
device: `sounds`, the game's sound effects and haptics (on for every player until they turn it
off; the page plays them from `content/sounds.json` and keeps it on until the server says, see
`apps/game/AGENTS.md` "Sound"), `turtle`, the player's easier arena setting (docs/arena.md, "The turtle setting"; off until
they turn it on, and nothing reads it until arena fights are built), and `readToMe` ("Read to me",
on for every new player until they turn it off; a player who has a save keeps what it holds): while it is on, the page reads each talk line aloud in its speaker's voice and the hint of each new
quest banner in the narrator's, from the clips in `apps/game/public/voice/`. A speaker button on the
talk box, the quest banner and each job card reads its words whatever the setting; a line without
a clip has no button, or is silent.
Language and controls stay settings of the device.

The battle, team and starter messages are in the next section, the talk and quest messages in
"Talking, quests and the bag", and the skill and job messages in "Skills and the job board".

## Battles, teams and treats

Since protocol 4, with learning moves since protocol 5. The payload schemas are in
`packages/core/src/messages.ts`, the type names in `CLIENT_MESSAGES` and `SERVER_MESSAGES`, and
the rules they use in core: `rollEncounter` (`encounter.ts`), the battle engine (`battle/`),
`befriendChance` (`befriend.ts`), the team, treat and shrine rules (`creatures.ts`), experience
(`growth.ts`) and learning moves (`learning.ts`).

### Privacy: battles are messages to one player

Everything about a battle, a team, the treats and storage goes **only to the player it belongs
to**, as Colyseus messages. Other players see one thing: `inBattle` on that player in the room
state, so they can draw a "battling" mark and know not to wait for them.

Why messages, not the room state:

- **Privacy.** Colyseus 0.18 can hide state per client (`StateView`), and the room uses it for
  islands (see "Room state"), but data only one player reads gains nothing from sitting in the
  shared state: a message reaches that player alone.
- **Order.** The room state sends only the latest value of each field per patch. A turn is a list of
  events (a hit, a faint, a swap, weather) that the screen animates in order; in the state, two
  changes within one patch would collapse into the last. A message carries the whole list.
- **Reconnection.** A message sent while a connection is down can be lost (and the SDK holds at
  most 10 of the client's own sends while offline), so a client cannot rely on having seen every
  turn. Each battle message therefore carries the full `BattleView` as well as the events, and
  after a reconnection the server sends `battle.view` once. The client always draws from the view
  and uses the events only to animate.

Duels and arena fights do not use these messages: see "Arena fights" below.

### Client to server

| Type | Payload | When | Effect |
| --- | --- | --- | --- |
| `starter.choose` | `{ species }` | `progress.needsStarter`, while talking at Bavko's starter node (see "The starter") | The starter from `content/starters.json` joins the team, with the starting treats (core `chooseStarter`) |
| `battle.move` | `{ slot }`, 0 to 3 | In a battle | Use the active creature's move in that slot |
| `battle.switch` | `{ index }`, 0 to 5 | In a battle | Send out the team creature at that place; also the answer to `mustSwap` |
| `battle.treat` | `{ itemId }` | `canTreat`, with that treat in the inventory | Offer one; it is used up whether or not it is accepted |
| `battle.run` | `{}` | `canRun` | Leave the battle |
| `team.reorder` | `{ order }`, `order[i]` the current place of the creature going to place i | Not in a battle | New team order (core `reorderTeam`); the first creature that can battle goes out first |
| `storage.swap` | `{ team, storage }`, each a place or null | At a shrine, not in a battle | Swap, store or bring back creatures (core `swapStorage`) |
| `move.choose` | `{ offer, forget }`: `offer` the id from `move.offer`, `forget` a slot 0 to 3 or null | A `move.offer` is waiting | Forget the move in that slot for the offered one, or skip it with null (core `answerMove`) |

A message that does not match its schema closes the connection (4002), as with walking. A message
that matches but is not allowed now (not in a battle, an illegal move, a treat the player has not
got, `storage.swap` away from a shrine, `move.choose` with no offer waiting (`notNow`) or for
another offer (`invalid`)) is answered with `refused`, and nothing changes. An offer remembers the
species it was made to: should its team place hold another creature by the answer (after a
trade), `move.choose` is refused `invalid` and the offer is dropped, as if skipped, with the next
offer and `progress` after it. The client
shows `refused.<reason>` from `content/strings.json`.

### Server to client

| Type | Payload | When |
| --- | --- | --- |
| `progress` | `ProgressMessage`: `{ team, inventory, lastShrine, seen, befriended, needsStarter }`; each team creature also has its `loadout` and `learned`, the ids of every move it has learned (core `learnedMoves`), since protocol 11 | After `welcome` and each reconnection, and after anything that changes them |
| `storage` | `StorageMessage`: `{ shrine, storage }` | On reaching a shrine, and after each `storage.swap` |
| `battle.started` | `BattleUpdate`: `{ battle, events }` | A wild creature appeared; `events` are the start events (who is sent out, the weather) |
| `battle.turn` | `BattleUpdate` | After each step: a turn, a swap, or a treat or run in the befriend phase |
| `battle.view` | `{ battle }` | After a reconnection during a battle |
| `battle.befriend` | `BefriendResult`: `{ battle, species, placedIn }` | The wild creature accepted a treat; `placedIn` is `team` or `storage` |
| `battle.result` | `BattleResult`: `{ battle, outcome, rewards, learned, woke }` | The battle is over; `inBattle` turns false |
| `move.offer` | `MoveOffer`: `{ offer, index, species, move, moves }` | After `battle.result`, one at a time: the creature at team place `index` may learn `move` by forgetting one of `moves` |
| `refused` | `Refused`: `{ request, reason }` | A request from the table above was not done |

`battle` in a `BattleUpdate` is a `BattleView` (core `battleView`): the phase, the turn, the
weather, the player's team with health and moves, the wild creature with its health but not its
moves, and `mustSwap`, `canTreat`, `canRun` and `outcome`. The player is always side 0, creatures
`a1` to `a6` in team order; the wild creature is side 1, `b1`. `events` are core's
`BattleEvent`s, for the screen to animate in order: `turnStarted`, `switched`, `used`, `missed`,
`hit` (damage, health left, weather chart effect), `fainted`, `mustSwap`, `weatherStarted`,
`weatherEnded`, `canBefriend`, `treatOffered` (the chance and whether it was accepted), `ran`
and `ended`.

### How a wild battle goes

1. **Encounter.** When a step ends on a tile inside an `encounters` rectangle of the map
   (`encounterZoneAt`) and the team can battle (`canBattle`), the server rolls `rollEncounter`
   for that zone with its own seeded RNG. On an encounter it stops the player's walk, adds the
   species to `seen`, sets `inBattle`, starts the battle from `wildBattleSetup` (the whole team in
   order, with saved health and moves, and the zone's weather) and sends `battle.started`. Walk
   messages are ignored while `inBattle`.
2. **Turns.** In phase `choose` the player sends `battle.move`, `battle.switch`, `battle.treat` or
   `battle.run`; the server picks the wild creature's action with a core bot, runs `battleStep`
   and sends `battle.turn`. In phase `swap` the player answers `mustSwap` with `battle.switch`.
   A turn has no time limit, but a battle with no request from its player for 2 minutes ends as a
   run, connected or not.
3. **Treats.** `canTreat` turns true once the wild creature is worn down to
   `windowPercent` of its health (`content/creatures/befriending.json`), and stays true after it
   faints: then the battle waits in phase `befriend` for a treat or `battle.run`. Each offer rolls
   `befriendChance` once: more likely the more tired the creature, with its favourite treat (or one
   its weather type likes) and the lower its level. Accepted, the creature joins the team, or storage
   when the team has 6 (`addCreature`), at full health, and `befriended` gains its species. A
   refused treat in phase `befriend` ends the battle as a win, and so does `battle.run` there
   (the game's Done button), which plays no line about running away.
4. **End.** The server sends the last `battle.turn` (ending in `ended`), then `battle.befriend`
   if a treat was accepted, then `battle.result`, then the first `move.offer` if there is one,
   then `progress`. The team keeps the health it ended with (`teamAfterBattle`). A win or a
   befriending gives `xpForWin` of the wild creature's level to every creature that was sent out
   and still stands (`awardXp`, `sentOut`); `rewards` lists them.
5. **Learning moves.** A creature whose level rises past a level in its species' `learnset` learns
   that move (core `learnTeamMoves`, `learning.ts`), in learnset order, one level after another.
   While it knows fewer than four moves the move is added at once, and `battle.result.learned`
   lists it as `{ index, move }`, `index` its team place. A creature that already knows four is
   offered the move instead: after `battle.result` the server sends one `move.offer`, waits for its
   answer, and only then sends the next one, then `progress` after each. The player answers with
   `move.choose`: `forget` is the slot of the move given up, whose place the new move takes, or
   null to skip it (core `answerMove`). The answer is saved at once. While an offer waits, no wild
   creature appears and `team.reorder`, `storage.swap` and `starter.choose` are refused with
   `notNow`, so the team place in the offer stays right. An offer with no answer for 2 minutes is
   skipped, connected or not, like an idle battle. After a reconnection the server sends the
   waiting offer again, after `progress`.
6. **Fainting.** When the whole team faints, the player wakes at `wakePoint`: their last shrine,
   on whichever island it stands as long as the story has opened that island, or else the `player`
   spawn of the island they are on before they have touched one (spread out with `freeTileNear`). The
   rules in `content/shrines.json` `teamFainted` apply (`wakeAfterFainting`): the team is healed
   and nothing is lost. `battle.result.woke` says where.
7. **Shrines.** Stepping onto a shrine's tile or one next to it (`shrineAt`) heals the team
   (`healTeam`), makes it `lastShrine`, and sends `progress` and `storage`.

A battle lives only in the server's memory. While its player is disconnected it waits, up to the
2 minutes above; when the seat expires, another device takes the profile over, or the server stops,
it ends like a run (a win, if the wild creature had already fainted), and the team keeps its health.
Each battle draws from its own RNG, seeded from the server's randomness when it starts.

Move offers live only in the server's memory too, and are never saved: the save format stays as it
was. When the seat ends with offers waiting (the player leaves, the seat expires, another device
takes the profile over or the server stops), they are dropped, and the creature simply does not
learn those moves. The level and experience are saved as usual. Offers have ids counted across the
room, so an answer to an old offer never matches a new one.

The battle, starter, team, storage and move requests together are limited to 5 a second per client;
past that the server drops them without an answer and without closing the connection. The game
sends every battle, talk, skill and board request through one pacer (`apps/game/src/request-pacer.ts`,
5 every 1.25 s) so it stays under the limit however fast it is tapped, and a screen waiting on a
request gives it up after 1.5 s without an answer, so the next tap asks again.

## Arena fights

**Planned** for the milestone "Phase 2: Arena battles" (#141 to #160). Built so far: loadouts and
the turtle setting (`loadout.set`, `settings.turtle`, protocol 11, save v7, #148), and the arena
room with its input, limits, state and messages, the hand-off and `ARENA_BATTLES` (protocol 12,
#149), wild fights from tall grass with the setting on (#150), duels (protocol 13, #157), picking
three and the pause between rounds of a best of 3 (protocol 14, #155), and the duel island,
watching and duel rewards (protocol 15, #158). Tests can also start one with
the world room's `startWildFight(playerId, wild)`. Parts still to come are marked.
The rules are in [arena.md](arena.md), and why the fight runs in its own room in
[decisions/0001-real-time-arena.md](decisions/0001-real-time-arena.md). Until the switch-over
(#160) both kinds of battle exist: the server setting `ARENA_BATTLES` (default `off`, in
`apps/server/src/config.ts` and `.env.example`) turns tall-grass encounters into arena fights.

### Rooms and the hand-off

Each fight runs in its own Colyseus room, `arena`, next to the one `world` room.

- **Private.** The world room plans the fight in the server's fight book (`src/fights.ts`) and
  creates its room with `matchMaker.createRoom('arena', { fightId })`; it is `setPrivate`, never
  listed, and its static `onAuth` refuses every matchmaking join (`joinOrCreate`, `create`,
  `join`, `joinById`). A player joins only with a seat reservation (`matchMaker.reserveSeatFor`,
  which skips that check), sent to that player alone in `arena.join`; the client joins with
  `consumeSeatReservation`. The reservation carries a one-time fight ticket that stays on the
  server; the room's `onAuth` spends it and checks that the session joining (`_authToken`, the
  same token as the world) is the profile it was made for. A refused attempt spends the seat and
  the ticket. Watchers (duels only, up to 6, `DUEL_WATCHERS`, #158, built) join the same way, with
  a watcher's ticket; the room's `onAuth` refuses one past the 6th or for a fight that is not a duel.
- **The world room stays connected** and stays the only writer of saves. While a fight runs, the
  seat's `seat.fight` is set (`seat.battle` for turn battles) and `inBattle` is true, so walking,
  talks, shrines, storage and skills are refused exactly as in a battle. A take-over or a leave of
  the world seat ends the fight as `ran`.
- **The end.** The arena room hands `{ fightId, fight, why }`, the fight as it ended, to the
  world room through the fight book (same process), and closes 2 s later. The world room settles it
  against the seat's progress (`settleFight` in `src/battles.ts`): team health
  (`teamAfterFight`, and full health for the whole team after a lost fight, `teamRested`), then XP and level ups to the creatures still standing (`arenaRewards`), every
  move a level up teaches in `learned` (an arena creature keeps every move it learns, so nothing
  is offered with `move.offer`; a turn battle's four moves take the new ones while there is room),
  the treats left, the befriended creature to the team or storage with `befriended`, and waking
  at a shrine when the whole team fainted. It saves at once and sends `arena.result`, then counts
  the quest events: `battleWon` in the fight's zone on `won`, `wonByRingOut` and `befriended`
  (a befriending is a won battle, as in a turn battle), and `befriended` too on `befriended`, with any
  `quest.changed`, then `progress` and, when quests moved, `story`; `inBattle` turns false. `seen` is
  saved as the fight starts.
- **Starting points.** Tall grass with `ARENA_BATTLES` on (#150, built): a step that meets a
  wild creature (`rollEncounter`, as for turn battles) starts a wild fight instead of
  `battle.started`, set up by `arenaWildSetup` with the zone's weather (on the island from the
  start and for the whole fight, until a move's weather replaces it), the player's loadouts and
  turtle setting, and the wild loadout. The courier stays on the grass tile where it met the
  creature, and `arena.join` follows. The world room's `startWildFight` (#149) does the same
  outside any zone, for tests. A trainer's talk node `fight: <trainerId>` (#156, built, "A trainer's
  fight" below): rounds against the trainer's three creatures and mind, the player picking three.
  An accepted duel (#157, built): rounds with two human sides, the asker on side 0, each with the
  standing creatures of their team (core `duelTeams`) and their own turtle setting, all at core
  `evenLevel` for an even match (`duelSetup`); nothing about the level is saved. Both sides pick
  in the arena room (#158: the plan names both in `pickers`). The world room settles a duel with
  `settleDuel` (`src/battles.ts`): 25% of `xpForWin` to each creature of theirs that fought, win
  or lose, and nothing to a side that gave up during round 1 (core `duelRewards`), health put back as before, no quest events; the winner's
  `trophy` shows for 60 s (`DUEL_TROPHY_MS`). Each duellist's `arena.result` `outcome` is told
  from their own side (`duelOutcomeFor`), so side 1 sees `lost` when side 0 won.
  The `arena.practice` switch (#155, built), the world room's `startPractice(playerId, opponents)`,
  starts a best of 3 against `BOT` with up to three `{ species, level }` opponents. Like
  `startWildFight` it is called in the server's own process by the room tests and the browser
  check, never by a client, so it needs no setting and no message. The player picks from their
  standing team in the arena room, and the fight changes nothing on the team.

### Input

Clients send only a stick direction and button presses, 30 times a second, with Colyseus 0.18's
input stream (`room.input()`, called `arena.input` in these docs), each stamped to a server tick.
It never goes through `outbox.ts` or `request-pacer.ts`; a tap between two sends is latched so
none is lost. The server declares it with
`defineInput(ArenaInputSchema, { bufferMaxSize: 16, sanitize, idle })`:

| Field | Type | Meaning |
| --- | --- | --- |
| `dir` | uint8 | The stick's direction 0 to 15 (the client sends the 8 even ones), 255 for none |
| `press` | uint8 | Ability button 0 to 2, 255 for none |
| `dash` | boolean | Dash |
| `treat` | boolean | Throw a treat |
| `swap` | boolean | Swap to the next creature |
| `leave` | boolean | Leave the fight (wild fights); give up (duels, either side) |

`sanitize` turns anything else (NaN, 9999, a string) into none (core `cleanArenaInput`; the uint8
wire already wraps a big number, so out of range means 16 to 254 for `dir` and 3 to 254 for
`press`). `idle`, used when a tick's input is missing, keeps `dir` and clears every press: a held
stick survives a lost packet and a tap never repeats. A watcher sends no input; anything a
watcher's page sends anyway is thrown away unread each step and counted (`watcherInputs` in
`fight ended`). In a duel the room reads `leave` before stepping: that side gives up (core
`roundsGiveUp`), losing the round under way and the rounds after it until the other side has 2
round wins, and the fight ends. The stream carries no tick: the room takes one buffered
input each fixed step, in order, so an input lands as many ticks ahead of the server as inputs wait
before it. The client's input lead is that count, the inputs sent and not yet acknowledged
(`pendingCount`), which the net meters show. The client keeps it to the network's round trip (a
`room.ping` each second) plus the wait for the next patch, which carries the acknowledgement, in
inputs, plus 2 spare (`leadLimit` in `arena-input.ts`): past that it skips one send, never two in a
row, and the skipped send's presses go with the next. Without it, a page's 33 ms timer, a little
faster than the room's step, fills the room's buffer over a fight and makes every input later.

### The step and the limits

- `setFixedTimestep(step, 30, { subSteps: 2 })`: 30 inputs a second, each running two 60 Hz core
  `fightStep`s; the input applies on the first sub-step only, and the second keeps the stick with
  every button let go. A computer's side (a wild creature, a `BOT`) gets `wildInput` from its
  own brain and `mind:<side>:<seed>` RNG on every core step.
- This room alone allows 45 messages a second (`maxMessagesPerSecond`); more disconnects (the
  input stream counts). New presses beyond 10 in the last 30 inputs are dropped (the buttons let go,
  the stick kept) and counted; a button held down is one press. The world room's limits do not
  change.
- **Load budget** (#149): 6 arena rooms of `BOT` against `BOT` plus 4 bots walking the world, in
  the container's 1 CPU and 512 MB: a mean step under 1 ms, the event loop at most 5 ms late at
  its 99th percentile, and the world room's tick at most 2 ms at its 99th percentile and 15 ms at
  worst. The loop's single worst delay is reported but not budgeted, since an idle Node process on a
  Mac reaches 10 ms now and then (#300). `npm run arena:load` measures it (its header has the
  container command). A core step on its own stays under 0.05 ms in Node (#144).
- **Logs:** `fight started` and `fight ended` with ids, mode, why it ended, outcome, ticks, mean
  and worst step time, inputs, dropped inputs, dropped presses and refused presses, and `fight
  settled` in the world room. No names.

### Arena state

The fight is the arena room's state, which only its players and watchers receive. The world room's
state shows others only `inBattle` (and, for duels, `duelling`, `watching` and `trophy`).

```text
ArenaRoomState (apps/server/src/arena-state.ts)
  mode               'wild' | 'rounds'
  tick, limit        uint32   the step, and the tick the island's time limit falls on
  phase              'picking' | 'fighting' | 'between' | 'ended': 'picking' before round 1 of
                     rounds with a picking side, 'between' for the 3 s after each round but the last
  countdown          uint16   ms left of picking or of the pause, in steps of 100; 0 otherwise
  picked             2 × boolean: each side has sent its picks (while picking)
  radius             int32    the island's radius now, in 1/256 units
  storm              { step, phase, next }: the tick the next shrink starts, -1 at the floor
  weather            string   the weather on the island, or ''
  bodies             2 × ArenaBody, side 0 first
  things             ArraySchema of shots, zones and strikes, at most 24
                     { id, side, move, shape, x, y, radius, armTicks, ticks }
  treat              { item, x, y, landed }: a treat in the air or on the ground; item '' for none
  score              round wins of each side (rounds; 0 and 0 in a wild fight)
  round              uint8    the round now (rounds)
  rounds             uint8 each: the winner's side of every round played, 2 for a level one
                     (a replayed round is left out)
  duel               boolean  a duel between two players, drawn on the duel island
  waiting            boolean  the fight waits for a player who is away or not in yet
  watchers           string each: the courier avatar of each watcher, in the order they came

ArenaBody
  id                 string   the fighter: a<place + 1> for a team creature, b1 for the wild one
  x, y, vx, vy       int32    in 1/256 units
  facing             uint8    0 to 15
  health, max, level, species
  status             bits: 1 slowed, 2 rooted, 4 shielded, 8 tumbling, 16 winding up
  cooldowns          ticks left for buttons 1 to 3, dash and swap (swap: side 0 of a wild fight)
  turtle             boolean  shows the turtle badge
```

Events (hits, faints, ring-outs, the storm) go as one `arena.events` message per fixed step, the
events of both its core steps, for the screen's juice only (see "Events" in arena.md). The state is
the truth.

### Messages

World room, client to server:

| Type | Payload | When | Effect |
| --- | --- | --- | --- |
| `loadout.set` (built) | `{ index, loadout }`: `index` a team place 0 to 5, `loadout` three move ids or null | Not in a fight | Sets that creature's buttons (core `setLoadout`), saved at once and sent back in `progress`; refused `invalid` for an unlearned move, a wrong kind, a locked button or an empty team place, `inBattle` during a fight (today a turn battle) |
| `settings.turtle` (built) | `{ on }` | Not in a fight | Turns the turtle setting on or off; saved at once and sent back in `settings`; refused `inBattle` during a fight |
| `duel.ask` (built) | `{ to, even }`: `to` the other player's key in `players` (1 to 32 characters), `even` the even-match switch | Both free (not in a battle, talk, skill attempt or another ask), within 4 tiles (`DUEL_REACH`, either way and diagonally), both with 3 standing creatures (`DUEL_TEAM`) | Sends `duel.asked` to the other player. Refused `invalid` for yourself or a key nobody has, `inBattle` while you fight, `tooFar`, and `notNow` for anything else: arena fights off, either busy or without 3 standing creatures, an ask of either waiting, or the same pair within 30 s (`DUEL_PAUSE_MS`) of a no, no answer or take-back, either way round |
| `duel.answer` (built) | `{ yes }` | A `duel.asked` waits for you | Yes starts the duel when both can still have it (else refused `notNow` and the ask ends) and still stand within `DUEL_REACH` (else refused `tooFar`, and the ask ends as taken back, so the pair waits 30 s); no declines. No answer in 20 s (`DUEL_ANSWER_MS`) declines by itself. Refused `notNow` when no ask waits for you |
| `duel.cancel` (built) | `{}` | Your ask waits | Takes the ask back, and the same pair then waits 30 s (`DUEL_PAUSE_MS`), as after a no. Refused `notNow` when you have none |
| `duel.watch` (built, #158) | `{ who }`: a duellist's key in `players` | You are free (as for `duel.ask`), at any distance | Sets your `watching` and sends `arena.join` with a watcher seat in that duel's room. Refused `invalid` for yourself or a key nobody has, `inBattle` while you fight, `full` when 6 already watch, and `notNow` when they are not in a duel, you are busy or asking, or no seat can be had. Walking, leaving the world or a closed world seat ends the watching, and the duel's room sends the watcher's seat out; leaving the duel's room (Stop watching) ends it too, with no message |

World room, server to client:

| Type | Payload | When |
| --- | --- | --- |
| `arena.join` (built) | `{ fightId, reservation }`: the seat reservation, for `consumeSeatReservation` | A fight you are in or watch is ready to join, again when your seat in its room is gone while the fight goes on |
| `arena.result` (built) | `{ fightId, outcome, rewards, befriended, learned, rounds, woke }`: `outcome` core's, null for no result; `befriended` `{ species, level, placedIn }` or null; `learned` `[{ index, move }]`; `woke` as in `battle.result` | The fight is settled; leave the arena room, show the result, and a new-move toast for each `learned` |
| `duel.asked` (built) | `{ from, creatures, even }`: `from` the asker's key in `players`, `creatures` their first three standing `[{ species, level }]` at real levels | Someone asks you |
| `duel.answered` (built) | `{ yes }` | To both, once the ask is over: answered, declined by itself, taken back, or ended because one of you left, started something else or could no longer duel. `arena.join` follows a yes |
| `settings` (built) | `{ readToMe, turtle }` | As today, with `turtle` |
| `progress` (built) | As today; each team creature also has `loadout` and `learned` (its learned move ids) | As today |

Arena room:

| Type | Direction | Payload | When |
| --- | --- | --- | --- |
| input (`arena.input`) | client to server | The input above | 30 times a second while fighting |
| `arena.pick` (built) | client to server | `{ order }`: 1 to 3 team places 0 to 5 | Once, in the `picking` phase of rounds: three different standing creatures in round order, or all of them when fewer stand; refused `invalid` otherwise, and `notNow` outside picking, in a wild fight or after a pick. When every picking side has picked, or after 30 s (`ARENA_PICK_MS`) counted only while every player is in, round 1 starts with each side's picks or its first three standing, and `arena.started` goes again |
| `arena.started` (built) | server to client | `{ fightId, mode, side, sides, watching }`: `sides` both line-ups, `[{ id, species, level, place }]` (`place` null for a creature not of your team). While picking, your side's is the defaults and the other side's is empty. `watching` (#158) for a watcher, whose `side` is 0 and who gets both sides empty while picking | On joining and on reconnecting, and to everyone when round 1 starts |
| `refused` (built) | server to client | `{ request, reason }`, as from the world room | A refused `arena.pick` |
| `arena.events` (built) | server to client | `{ tick, events }`: core's fight events of one fixed step's core steps. A `refused` press repeats every tick it is held, so one already sent the step before is left out | Each fixed step with events |

A request that matches its schema but is not allowed now is answered with `refused` and the reasons
the world already uses (`invalid`, `notNow`, `inBattle`, `tooFar`); a payload that does not match
closes the connection (4002), as everywhere.

### Prediction

The client predicts its own creature (`apps/game/src/arena/arena-predict.ts`): each input it sends
is stepped at once with core's `arenaStep`, two core steps as the room runs them, and each new
state is rebuilt as core's island and the inputs past the room's acknowledgement (`lastProcessed`)
replayed on it. What the state leaves out (a dash still going, a knock's ticks) comes from the
prediction's own creature at the acknowledged input. A correction is blended away over 120 ms, or
snapped when the error is beyond 1.5 bodies (69 units). The correction as a root starts or ends is
always blended (#261): the prediction cannot see a snare or a freeze coming, and keeps a rooted
creature still until a state says it is free, so each edge is off by the walk of every input it
runs ahead, up to 105 units at 150 ms of lag. Only movement and dashes are predicted:
knocks and ring-outs come only from the server, and a cast you press is shown only as the start of
its animation, the server's own cast then left out. The other creature is drawn 100 ms in the past
(as `OTHERS_DELAY_MS` in the world), between snapshots placed by their tick (`arena-follow.ts`).
Hit-stop (#153, `arena-effects.ts`) pauses only the drawing, never input or prediction. The
browser check (#152) keeps the mean prediction error under 8 units with fewer than 2 snaps over
5 s of movement, at 0, 50 and 150 ms of lag; corrections while the state shows your creature
tumbling are counted apart, since knocks are never predicted.

Dev and test only: `ARENA_FAKE_LAG_MS` (0 to 1000) holds back each arena player's messages by half
of it each way on the dev server, and the server refuses to start with it in production; scripts
pass `fakeLagMs` to `createGameServer` instead. `?test=1&net=1` shows the round trip, the input
lead, corrections a second, the mean error and snaps, also in the test hook (`arena.net`).

### Dropping and coming back

- The arena room holds a dropped player's seat for 20 s (`allowReconnection`), and the SDK
  reconnects by itself. Inputs sent while the fight waited are thrown away when it resumes. A
  reconnection looks the session up again, as the world room's does, and closes with `signedOut`
  when it has ended.
- A **wild fight pauses** while its player is away (no steps), up to 120 s (`BATTLE_IDLE_MS`), then
  ends as `ran`. A player back after the 20 s but within the 120 s gets a new `arena.join` from the
  world room for the same fight: at once while still in the world, else on reconnecting to it.
  A fight does not start moving until its players are in.
- A **duel pauses** both sides (`waiting` in the state), and both players and the watchers see
  "waiting". After 30 s it ends with no result. A watcher's seat is not held: a dropped watcher
  is gone from the stands and can watch again from the world.
- A server restart loses the fight, which lives only in memory: the world comes back, and the fight
  ends as `ran` (#160's restart check).

### Saves

- **v7** (#148, built): each creature gains `loadout`, three move ids or null, one per button;
  settings become `SettingsV7 { readToMe, turtle }`. `moves` stays while turn battles live.
  Migrating from v6 puts on each unlocked button the first learned move of its kind, as arena.md's
  default, so a move forgotten in a turn battle can come back; `turtle` starts false. The save
  repair replaces a loadout move that is not learned, of the wrong kind or on a locked button with
  that default.
- **v8** (#202): only adds `settings.sounds` (see "Saves" below). Dropping `moves` (#160) is
  still to come, and will take the next free version.

### Protocol versions

The protocol was 10 before the arena work. Each wire change bumps it once, in the order the tickets
merge: #148 to 11 (`loadout.set`, `settings.turtle`, `loadout` and `learned` in `progress`;
done), then #149 to 12 (the arena room, its input and `arena.join`, `arena.started`,
`arena.events`, `arena.result`; done), #157 to 13 (`duel.*`, `arena` in `welcome`; done), #155 to
14 (`arena.pick`, the arena room's `refused`, and `countdown`, `picked` and `rounds` in its state;
done), #158 to 15 (`duel.watch`, `duelling`, `watching` and `trophy` on players, `duel`, `waiting`
and `watchers` in the arena state, `watching` in `arena.started`, `leave` as giving up in a
duel; done) and #160. So the switch-over's
number is whatever comes next then, not fixed here. Tickets merged at the same time conflict on the
one line in `scripts/lib/protocol-contract.test.mjs`; the later one takes the next number.

### Removed at the switch-over

#160 removes the turn messages `battle.move`, `battle.switch`, `battle.treat`, `battle.run`,
`move.choose`, `battle.started`, `battle.turn`, `battle.view`, `battle.befriend`, `battle.result`
and `move.offer`, the `ARENA_BATTLES` setting, and this page's "Battles, teams and treats" turn
parts, which it rewrites for the arena. `starter.choose`, `team.reorder`, `storage.swap`,
`progress`, `storage` and `refused` stay. An old page gets the usual protocol refusal and reloads.
## Talking, quests and the bag

Since protocol 6. The payload schemas are in `packages/core/src/story-messages.ts`, the content
schemas in `story-content.ts`, and the rules in core: talks (`dialogue.ts`), quests (`quests.ts`),
the bag (`inventory.ts`) and the content links (`story.ts`). Like battles, everything here goes
**only to its player**, as messages; the room state shows others just `talking` on that player.

While a talk is open the player stands still: `talk.start` stops any walk (the step under way
still ends), walk messages are ignored, and no wild creature appears. A talk ends on `talk.end`, at
the end of its dialogue, when a node's effect cannot happen, after a chosen starter, when a battle
starts, when the player leaves or another device takes over the seat, when the server stops, and
after two minutes with no `talk.start` or `talk.next` (`TALK_IDLE_MS` in
`apps/server/src/talk.ts`). A dropped connection does not end it: after the reconnection the
server sends `progress`, `story` and then the same `talk.node` again, and the talk goes on from
there.

### Client to server

| Type | Payload | When | Effect |
| --- | --- | --- | --- |
| `talk.start` | `{ npc }` | Standing next to the character (core `npcInReach`: on a tile beside theirs, not diagonally), not in a battle, not talking (a `move.offer` waiting does not stop it) | Opens the talk at the first entry of `dialogue/<npc>.json` whose `if` holds (core `openConversation`), does that node's effects, sets `talking` and sends `talk.node` |
| `talk.next` | `{ conversation, choice }`: `choice` 0 to 2, or null | Talking, `conversation` the id of the current talk | With a number, picks that choice, which must be one of `talk.node`'s `choices`; with null, goes on to the node's `next`, or ends the talk when the node has neither `next` nor a choice to show (core `advanceConversation`). At a node with a trainer's `fight`, null ends the talk and starts the fight (below) |
| `talk.end` | `{ conversation }` | Talking | Ends the talk at once. Nothing is undone: effects happen on entering a node |
| `starter.choose` | `{ species }` | See "The starter" below | As in protocol 5 |

A talk request that matches its schema but is not allowed now is answered with `refused`:
`tooFar` (not next to that character, or the character is on another map), `notTalking`
(`talk.next` or `talk.end` with no talk open), `invalid` (an unknown character, another talk's
`conversation`, a choice the node does not show, or null where the player must choose), and
`inBattle` or `notNow` (a battle is in the way, or already talking). A waiting `move.offer` never
holds up a talk: it stays waiting, still skipped 2 minutes after it was sent, and the client asks it
once the talk closes.

### Server to client

| Type | Payload | When |
| --- | --- | --- |
| `story` | `StoryMessage`: `{ active, done, flags }`, the saved story | After `progress` on joining and on each reconnection, and after anything that changes it |
| `talk.node` | `TalkNode`: `{ conversation, npc, node, choices, cue }` | On opening a talk and after each step that stays in it; again after a reconnection during a talk |
| `talk.ended` | `TalkEnded`: `{ conversation }` | The talk is over: the player ended it, it reached its end, a node's effect could not happen, a starter was chosen, it was left two minutes, or a battle, a leave or another device took over. `talking` turns false |
| `quest.changed` | `QuestChanged`: `{ quest, change, step, rewards, cue }` | A quest `started`, moved to its next `step`, or was `done` (`step` is then its number of steps and `rewards` the items given, what did not fit and the experience each team creature got) |

`talk.node` carries ids, not text: the client finds the line in `dialogue/<npc>.json`
(`nodes[node]`) in the player's language, and shows the choices whose places are in `choices`, in
that order. The speaker, mood and portrait come from the node and `npcs.json`. `cue` is a scene to
play (`effects/<cue>` in content/art/), `offerStarter` (below) or null. `conversation` is a number
counted across the room, so an answer to an old talk never matches a new one.

After each step that changes them the server sends, in this order: `quest.changed` for each quest
that changed, then `progress` (items and experience), then `story`, and then the `talk.node` the
step leads to, if any. A `quest.changed` with experience brings the same learning of moves as after
a battle: a move offered on a level up comes as `move.offer` just before that `progress`, and the
talk goes on while it waits.

### A trainer's fight

A dialogue node with `fight: <trainerId>` (#156, `docs/arena.md`, "Trainers") has no `next` and no
choices. `talk.next` with null there (any choice is refused with `invalid`) ends the talk with
`talk.ended` and starts a best of 3 against the trainer (core `trainerPicks` and `trainerMind`),
with `arena.join` as for any fight; the player picks three in the arena room. A node with a fight is
reached only through a `{ "canFight": trainerId }` check, which fails while the player has no
creature that can fight, after the first win of a trainer whose `rematch` is `once`, and always
while `ARENA_BATTLES` is off, since the server then loads the story without its trainers. Should the
fight still not start (the trainer's character asked after a team fainted, or a `move.offer` is
waiting), the talk ends; the offer stays.

When the fight is settled the server sends `arena.result` (with the trainer's experience share in
`rewards`, half of it after a loss or a draw), then the fight's quest events as for any fight, then the trainer's: a win counts for
`beatTrainer` steps and, the first time, gives the trainer's item and sets their flag (core
`endTrainerFight`), with any `quest.changed`, `progress` and `story`. Then, for a player still in
the world, the talk opens again at the fight node's `won` node (a
loss or draw: `lost`) with a new `conversation`, `talking` and `talk.node`. The client keeps that
`talk.node` until the fight's result is put away, then shows it.

### The starter

A new player has no creature (`progress.needsStarter`), so no wild creature appears for them and no
character marks a new quest. Bavko's first talk with them ends at a node with the effect
`{ "offerStarter": true }`: that `talk.node` has `cue: "offerStarter"`, and the client opens its
starter screen over the talk. The player picks with `starter.choose` as before, and the server
answers with `progress`. `starter.choose` is allowed only while the player is talking at a node
that offers the starter (core `offersStarter`) and still has no creature; otherwise it is refused
with `notTalking` or `notNow` (the rule is `STARTER_NEEDS_TALK` in `apps/server/src/talk.ts`). The
client never opens the starter screen by itself: a new player finds Bavko by his mark and a hint,
and talks to him. A chosen starter ends the open talk (`talk.ended`), since what the dialogue checks has changed. A
player who already has a creature never meets the starter node: the dialogue's `needsStarter`
condition skips it, and an `offerStarter` effect for them ends the talk instead.

### Quests

A quest has steps, done in order. `talk` and `deliver` steps are completed by a dialogue node's
`completeStep` effect (a `deliver` node also takes the item, and only opens while the player has
it); the others count world events (core `questEvent`): `winBattles` (a won wild battle, in one
zone or any), `befriend` (a befriended creature, of a species or weather type or any),
`visitShrine` (resting at that shrine) and `reach` (stepping onto or next to a point of a map's
`marks` layer, core `marksAt`). Each active quest remembers its step and the events counted for it.
Finishing the last step marks the quest `done` and gives its rewards: items, each up to its stack,
and experience to every team creature. A quest is `available` once every quest it `requires` is
done. Core `questLog` is the journal, `npcMarks` the marks over characters (`turnIn` or
`newQuest`), and `nextGoal` what to do next.

### The bag

`progress.inventory` holds every item: `quest` items (given and taken by dialogue, kept in full
when the team faints), `treat`s and `material`s. `content/inventory.json` gives each kind's stack:
how many of one item fit (core `stackLimit`). What does not fit is not added (a quest's
`rewards.extra` lists it); nothing is ever thrown away, and players cannot discard items. Core `bagView` is the bag screen: one section per kind, in `order`.

## Skills and the job board

Since protocol 8. The payload schemas are in `packages/core/src/skill-messages.ts`, the content
schemas in `skill-content.ts`, and the rules in core: levels (`skills.ts`), the tiny games and how
they are judged (`attempts.ts`), gathering and cooking (`gathering.ts`) and the board (`jobs.ts`).
Everything here goes **only to its player**, as messages; the room state shows others just
`skill` on that player, the skill being done or `''`.

A player gathers at a spot (`content/spots.json`, placed by a map's `spots` layer) and cooks at a
cooking pot (`content/stations.json`, placed by its `stations` layer), standing on a tile beside it,
not diagonally (core `spotInReach`, `stationInReach`). Each gather or cook is one attempt: a tiny
game of 3 to 5 seconds that the browser plays and the server judges. Skills need a creature: a
player still waiting for the starter is refused `notNow` (`SKILLS_NEED_STARTER` in
`apps/server/src/skills.ts`).

### Client to server

| Type | Payload | When | Effect |
| --- | --- | --- | --- |
| `gather.start` | `{ spot }` | Next to the spot, not busy | Checks the start (core `gatherRefusal`), stops any walk (the step under way still ends), turns the courier to the spot, sets `skill` and sends `skill.attempt` |
| `cook.start` | `{ recipe, station }` | Next to that cooking pot, not busy | The same with core `cookRefusal`; the ingredients are taken only on a success |
| `skill.finish` | `{ attempt, taps }`: at most `MAX_TAPS` (8) taps `{ at, place }`, `at` 0 to 20000 ms, whole, `place` 0 to 3 (0 for dip and marker) | The game of `attempt` is over | Judges the taps (core `judgeAttempt`), applies the result and sends `skill.result` |
| `skill.cancel` | `{ attempt }` | An attempt is open | Ends it as `cancelled`: nothing is used and nothing rests |
| `board.open` | `{ station }` | Next to the job board | The first open draws the board from a new seed (core `openBoard`); sends `jobs` |

Busy means in a battle, talking, a `move.offer` waiting or an attempt open. A request that matches
its schema but is not allowed now is answered with `refused`: `invalid` (an unknown spot, recipe
or station, a station of the wrong kind, or another attempt's number), `notNow` (busy, or no
creature yet), `inBattle`, `tooFar` (not next to it, or it is on another map), `needsLevel` (the
spot or recipe needs a higher level), `resting` (the spot rests for this player), `noItem` (the
ingredients are not in the bag) and `bagFull` (the spot's item or the dish is already at its
stack). The order of the checks is that of core `gatherRefusal` and `cookRefusal`.

### Server to client

| Type | Payload | When |
| --- | --- | --- |
| `skills` | `SkillsMessage`: `{ skills: [{ skill, level, xp, toNext }], resting: [{ spot, ms }] }` | After `story` on joining and on each reconnection, and after anything that changes it |
| `skill.attempt` | `SkillAttemptMessage`: `{ attempt, skill, spot, recipe, game, params, endsByMs }` | An accepted start: play `game` with `params` (core `AttemptPlan`); `spot` or `recipe` is null |
| `skill.result` | `SkillResultMessage`: `{ attempt, outcome, items, used, extra, skill, xp, level, levelUp, restMs }` | The attempt ended: `perfect`, `success`, `miss`, `late` or `cancelled`. `skill` turns `''` |
| `jobs` | `JobsMessage`: `{ board: [{ job, template, kind, item, count, to, progress }] }` | After `board.open`, after `skills` on joining once the board has been opened, and after anything that changes the board |
| `job.changed` | `JobChanged`: `{ job, change, progress, rewards, next }` | A job counted something (`progress`) or was `done`: `rewards` are the items given, what did not fit and the skills' XP and levels, and `next` the job drawn in its place |

`skill.attempt` params by game: dip `{ dipAtMs, windowMs, perfectMs }`; sparkle `{ sparkles:
[{ place, atMs, showMs }], need }`; marker `{ sweepMs, zoneFrom, zoneTo, perfectFrom, perfectTo,
timeoutMs }` (marker positions run 0 to `MARKER_TRACK`, 1000, and back, core `markerAt`). Text
never travels: names come from the content files by id.

**Order.** After an attempt: `skill.result`, then each `job.changed` and `quest.changed`, then
`progress`, `skills`, `story` and `jobs`, each only when it changed (core `skillEvent` counts the
attempt for quests and jobs in one call). After a delivery in a talk: the same from `job.changed`
on, then the `talk.node`. On joining and each reconnection: `progress`, `story`, `skills`, then
`jobs` once the board has been opened.

### How the server judges an attempt

The browser times taps with `performance.now()` from the moment it draws the game, so network
delay never shortens a window, and sends `skill.finish` when the game ends: on the tap for dip
and marker, after the last sparkle for sparkle, or with no taps when time runs out. With
`elapsed` the server's own time since it sent `skill.attempt` (constants in `attempts.ts`, pinned
by `scripts/lib/protocol-contract.test.mjs`):

- `MIN_ATTEMPT_MS` (1000): a finish sooner is a miss.
- `CLOCK_SLACK_MS` (50): a tap later than `elapsed` + 50, or taps out of order, is a miss: that
  tap had not happened yet.
- What counts is what the browser draws, with the slack for frame timing and touch delay drawn
  too. `FADE_MS` (100): a dipped float and a sparkle fade out over 100 ms once their time is up,
  and a tap while they fade still counts; a tap before they show never does.
  `MARKER_HALF_WIDTH` (20): the marker's needle is 40 track units wide, and a stop counts for a
  band whenever any part of the needle touches it.
- `LATE_MS` (5000): the server waits `endsByMs` plus 5 s for `skill.finish`, then ends the attempt
  `late`, a miss. Up to 5 s of delay on the answer costs nothing.
- Dip: the first tap counts; while the float is dipped or fading (core `dipPhase`) is a success,
  within `perfectMs` of the dip a perfect, before or after a miss. Sparkle: one sparkle shows at a
  time, the earliest not yet picked whose time has come and whose fade is not over (core
  `shownSparkle`); a tap at its `place` picks it (core `sparkleHit`). `need` of them is a
  success, all a perfect. Marker: the first tap stops it; the needle touching the zone is a
  success, touching the perfect band a perfect, no tap by `timeoutMs` a miss.

A success gives the spot's item (or the dish) and XP, and rests the spot for this player only
(`restSeconds` of its skill); a perfect gives one more within the stack. A miss, `late` or
`cancelled` uses and rests nothing. One attempt per player at a time: during it the player stands
still and meets no wild creature, and `talk.start`, `board.open` and another start are refused
`notNow`. A walk message, `skill.cancel`, leaving, a take-over, a reconnection and a battle start
end it as `cancelled`. Attempts and rests live only in the server's memory, rests by profile id,
so a reconnection keeps them and a restart clears them. The five requests share the request
limit of the battle and talk requests, `REQUESTS_PER_SECOND` (5) a second in
`apps/server/src/world-room.ts`; the extra ones are dropped without an answer.

A modified browser knows the parameters and can play perfectly, but it cannot be faster than the
game, the minimum time or the rests, so the most it gains is the perfect bonus.

### Levels, recipes and jobs

Each skill has levels 1 to `maxLevel` (`content/skills.json`); `levelCosts` is the XP from each
level to the next, and a save keeps the XP since the level was reached, so a later curve never
takes a level away. Levels unlock spots and recipes. The recipe book (core `recipeBook`) is every
recipe at or below the cooking level, plus the next locked one.

The board shows `slots` (3) jobs from `content/jobs.json`. Job `n` is drawn from an RNG seeded by
the save's `jobs.seed` and `n` (core `drawJob`), never a template already on the board, and never
the template of the job just finished while another fits. It draws only a template that fits the
player (core `jobFits`): their level of the skill its `needs` name is at least that level and
less than `outgrownAfter` levels past it, and they can get its item now, from a spot of theirs or
a recipe whose ingredients they can gather (`canGetNow`). Past `countGrowth.afterLevel` of that
skill, each level asks for `percentPerLevel` percent more items (core `jobCount`), so jobs come
fewer and richer, as XP is paid per item. A `gather` job counts that item gathered after it appeared (a
perfect counts 2), a `cook` job that dish cooked, and a `deliver` job is handed over in a talk:
the character's dialogue entry `{ "jobReady": true }` leads to a node with the effect
`{ "deliverJob": true }`, which takes the items (core `deliverJob`). A ready delivery outranks
entries marked `reminder` (core `openConversation`), so a character with the turn-in mark for it
takes it even while a quest of theirs is open. A job is done the moment its
count is reached: its rewards go in at once, within stack limits, and the next job is drawn
straight away. There is no accept, collect or swap step and no currency. Quest steps `gather`,
`cook` and `finishJobs` count the same events.

## Trading, phrases and emotes

Since protocol 17. The payload schemas are in `packages/core/src/trade-messages.ts` and
`together-messages.ts`, the rules in `trade.ts` (asks, offers and the swap, core `applyTrade`) and
`together-content.ts` (the bubbles and `content/together.json`'s schema). The contract came first
(#227); the server's trade desk and bubbles are #228, the trade screen #229 and the bubble button
#230. The design is "Together" in `docs/design.md`.

### Trading

What is in the trays goes **only to the two traders**, as messages; the room state shows others
just `trading` on both players. A player asks another within `TRADE_REACH` (4) tiles, either way
and diagonally (core `inTradeReach`). Both must be free (not in a battle, talk, skill attempt, duel,
another ask or another trade) and have a creature (core `canTrade`).

Client to server:

| Type | Payload | When | Effect |
| --- | --- | --- | --- |
| `trade.ask` | `{ to }`: the other player's key in `players` (1 to 32 characters) | Both free, within reach | Sends `trade.asked` to the other player. Refused `invalid` for yourself or a key nobody has, `inBattle` while you fight, `tooFar`, and `notNow` for anything else: either busy or without a creature, an ask of either waiting, or the same pair within 30 s (`TRADE_PAUSE_MS`) of a no, no answer or take-back, either way round |
| `trade.answer` | `{ yes }` | A `trade.asked` waits for you | Yes opens the trade when both can still have it (else refused `notNow` and the ask ends): both get `trade.answered` with `yes` and a `trade.state`. No declines. No answer in 20 s (`TRADE_ANSWER_MS`) declines by itself. Refused `notNow` when no ask waits for you |
| `trade.cancel` | `{}` | Your ask waits, or a trade is open | Takes the ask back (the pair then waits `TRADE_PAUSE_MS`, as after a no), or ends the open trade as `cancelled` with nothing swapped. Refused `notNow` when you have neither |
| `trade.offer` | `{ slots }`: up to `TRADE_SLOTS` (3), each `{ creature: { from: 'team' \| 'storage', index } }` or `{ item, count }`, each creature place and item once | A trade is open | Replaces everything in your tray, clears both ready marks, goes back to picking (also from the "swap?" screen, though the page sends trays only while picking) and sends `trade.state` to both. A storage creature may be offered from anywhere, not only at a shrine: storage is yours wherever you stand, and the page just shows it only at one. Refused `invalid` when it does not fit you now (core `validOffer`: a place with no creature, more of an item than you carry, or an item whose kind `inventory.json` does not mark `trade`; quest items never), `notNow` with no trade open |
| `trade.ready` | `{ ready }` | A trade is open | Marks your tray ready or not. Refused `noStanding`, `full` or `bagFull` while `blocked` is about your side, and `notNow` while `blocked` is about theirs, both trays are empty or either trader has a `move.offer` waiting. When both are ready the trade moves to the `confirm` step. `{ ready: false }` on the "swap?" screen is its "No, thanks": both go back to picking, ready marks off, with a fresh `trade.state` |
| `trade.confirm` | `{}` | The `confirm` step | Your yes on the "swap?" screen. When both have confirmed, the server checks the trays against both players' progress again and swaps them all at once (core `applyTrade`), saves both players and sends `trade.done` then `progress` to each; if the swap is refused now, both go back to picking with a fresh `trade.state`. Refused `notNow` before the `confirm` step |

Server to client:

| Type | Payload | When |
| --- | --- | --- |
| `trade.asked` | `{ from }`: the asker's key in `players` | Someone asks you |
| `trade.answered` | `{ yes }` | To both, once the ask is over: accepted (`trade.state` follows), declined, declined by itself, taken back, or ended because one of you left, started something else or could no longer trade |
| `trade.state` | `TradeStateMessage`: `{ with, step, mine, theirs, blocked }`. `step` is `pick` or `confirm`; each tray is `{ slots, ready, confirmed }`, each slot a creature `{ species, level, nickname, firstFriend }` or `{ item, count }`, and `mine` also has `offer`, your slots as you sent them. `blocked` is null, or `{ reason, mine }` when the trays as they are would be refused: `empty`, `noStanding` (a team would have no creature that can still play), `full` (more creatures than team and storage hold) or `bagFull` (more of an item than its stack) | To both after the trade opens and after every change |
| `trade.done` | `{ gave, got }`: the slots each way, each creature as the player who has it now holds it (with its first friend) | The swap happened; `progress` follows |
| `trade.ended` | `{ reason }`: `cancelled`, `left` (the other player left, was replaced or the room closed), `tooFar`, `battle`, `talk`, `idle` (nothing changed for `TRADE_IDLE_MS`, 3 minutes) or `failed` (the server could not save the swap) | The open trade is over with nothing swapped |

**The swap.** Both sides give before either receives, so a player can give their whole team for
standing creatures and an item in both trays never overflows a stack on the way. A received
creature keeps everything it had (level, XP, health, moves, loadout and nickname), goes onto the end
of the team or else into storage, and marks its species seen and befriended. It remembers the
courier who gave it away the first time as its `firstFriend`, and never another after that. A gift
is a trade with one tray empty; two empty trays are never swapped. Either all of both trays change
hands or nothing does.

**Order.** On a yes: `trade.answered`, then `trade.state` to both. After a swap: `trade.done`, then
`progress` and any `quest.changed` (a befriended species counts for quests), then `storage` to a
player standing at a shrine (the places in it may have moved), to each player. A player who drops
or leaves ends the trade as `left` for the other, and their asks end too. What the server said
meanwhile is lost to the dropped page, so on reconnecting it takes down any trade screen (with
"The trade is off.") and ask card, duel cards too.

**Asks and the pause.** An ask that ends without a yes because the asker took it back, left,
dropped or started something that keeps them busy (a talk, a battle) pauses the pair for
`TRADE_PAUSE_MS`, as a no does, so one player cannot pop the card up again and again; so does a yes
the asker can no longer have. Only one that ends because of the one asked does not. Duel asks
(`DUEL_PAUSE_MS`) work the same way.

**On the server** (`apps/server/src/trades.ts`, `world-room.ts`). Asks wait on a desk shared in
shape with duel asks (`asks.ts`), and a duel ask and a trade ask of the same player wait on each
other. A player whose save cannot be written (a newer save version than the server's) cannot trade.
While a trade is open the player is busy, as in a talk: nobody can ask them to duel or trade, wild
creatures do not appear, and `team.reorder`, `storage.swap`, `starter.choose`, `loadout.set`,
`talk.start`, `gather.start`, `cook.start`, the job board and battle starts are refused `notNow`
(`inBattle` in a fight), so the places in the trays never move. Should a battle
start anyway (a test's practice fight), the trade ends as `battle`. Each tick ends a trade whose
players are more than `TRADE_REACH` apart (`tooFar`), away or gone (`left`), or untouched for
`TRADE_IDLE_MS` (`idle`). A trader may still walk: should a shrine heal their team or a reached mark
finish a quest step, the trade goes back to picking with a fresh `trade.state`, so both agree to
the trays as they are now. An offer that no longer fits its player is taken out of the tray, back
to picking, before the next `trade.state`. Should such a quest step's experience offer a move
(`move.offer`), the trader answers it over the trade screen: `move.choose` works while trading,
a move learned sends the trade back to picking, and neither tray can be marked ready (nor the swap
happen) while either trader has an offer waiting, so an offer never outlives a swap that moves its
team place.

At the swap the server checks both trays against both players' progress in memory again (core
`applyTrade`). It writes both saves and one row in the `trades` table in one SQLite transaction
(`trade-store.ts`), and only once that has committed do both players take their new progress, so a
failed write changes nothing in memory or on disk and ends the trade as `failed` for both. A
profile deleted meanwhile (`scripts/admin.sh`, another process) also fails it. The row keeps the
time, both profile ids and what each gave (species and level, or item and count, never a name);
deleting a profile leaves its trades with no id, and only the newest 500 are kept.
`scripts/admin.sh trades [n]` prints them (`docs/deploy.md`).

### Phrases and emotes

`content/together.json` lists the emotes (`{ id, picture, name, motion }`, `motion` `hop`, `wiggle`
or `none`) and phrases (`{ id, picture, text }`) of the speech-bubble grid, each id once across
both. The server sends only the id, so each player reads and hears a phrase in their own language;
phrases are voiced in the narrator's voice (`together.json <id> text` in the voice manifest).

| Type | Direction | Payload | Effect |
| --- | --- | --- | --- |
| `say` | client to server | `{ id }`: a content id | Shows the emote or phrase over your courier: sets your `bubble` to the id and adds one to `bubbleCount`, then clears `bubble` after `BUBBLE_MS` (3 s). A new one replaces it. At most one every `BUBBLE_GAP_MS` (1.5 s), counted apart from the room's other requests: extras are dropped without an answer. Refused `inBattle` while you fight, and `invalid` for an id `together.json` does not have (core `isBubbleId`). Allowed while trading |

`bubbleCount` changes with every bubble, so a page shows the same emote twice in a row again.

The page (`apps/game/src/bubbles.ts`) keeps its own `say` messages `BUBBLE_GAP_MS` plus a little
apart, and answers a tap that comes sooner with the `together.wait` toast instead of sending it. It
shows every bubble in the state over its courier, above the name tag, with the `world.bubble` chirp;
your own phrase is read to you while sounds are on, and others' phrases with "Read to me". The bubble
button shows only on the world, so not in a battle or a screen over it.

## Islands and gliding

Protocol 19 (#238). `content/world.json` lists the islands (`islands`: `id`, `map`, `picture`,
`name` in both languages and `unlockFlag`, the story flag that opens it, or null for open from the
start; `startMap`'s island is always open). Each has its own Tiled map; one world room holds them
all. A map's `glides` layer places glide spots, each with the islands it `reaches`, and its
`landing` layer, points named after a glide spot of another island, says where a glide from that
spot lands; with no landing, the island's `player` spawn (`docs/tiled.md`). Core `islands.ts` and
`map.ts` hold the rules (`inGlideReach`, `glidesTo`, `landingPoint`, `islandOpen`).

| Type | Direction | Payload | Effect |
| --- | --- | --- | --- |
| `glide.start` | client to server | `{ to }`: an island id | From a tile directly beside a glide spot that reaches `to`, glides there: the player stops, `gliding` is true for `GLIDE_MS` (3 s), busy and shown on neither island, then lands on the landing named after the glide spot it left, or that island's spawn, on the nearest free tile, with `map` changed, and is saved at once. A glide cannot fail: a player who drops, leaves or is taken over meanwhile lands too. Refused `invalid` for no such island or the own one, the busy reasons of a duel ask (`inBattle`, or `notNow` while talking, choosing a move, doing a skill, watching, trading, already gliding or away), `tooFar` with no glide spot beside the player reaching it, and `locked` while the story has not set its `unlockFlag` |

While gliding, walking, talks, skills, storage and encounters are ignored or refused like during a
battle. Duels, trades and watching a duel need both players on the same island: across islands
they are refused `tooFar` however close their tiles, before any other check, so the answer tells
nothing of what the courier on the other island is doing.

The page (`apps/game/src/glides.ts`) opens a card with a big picture button for each island the
glide spot reaches when the player taps it (the courier walks up to it first) or presses the use key beside it; an island not open yet is greyed out
with a lock. While gliding it shows the gliding card, and when the player's `map` changes it loads
and draws that island. The compass points at a goal on another island by the nearest glide spot
that reaches it, with that island's picture.

## Storms

Protocol 20 (#241). The design is "Storm events" in `docs/design.md`; the numbers are in
`content/storms.json` (core `storm-content.ts`), and the rules in core `storm-event.ts`
(`startStorm`, `stepStorm`, `popWisp`, `touchWisps`, `stormEnd`, `stormReward`). The server's
`apps/server/src/storms.ts` decides when a storm comes and plays it every tick; the world room
shows it in `storm` for everyone and sends the endings.

```text
WorldState.storm   StormState
  island, map   string   the island and its map, or '' for a clear sky
  phase         string   '', 'active', or for 8 s after its end 'calmed' (the rainbow) or 'drifted'
  calm, target  uint16   the shared calm meter; the target follows the couriers on the island now
  secondsLeft   uint16   whole seconds until an active storm drifts away
  helpers       uint8    how many couriers have popped a wisp
  wisps         map<id, StormWisp { id, x, y: uint16, gust: boolean }>   only on the storm's island (protocol 21)
```

A storm comes every `everyMinutes` of play (drawn anew each time by the room's seeded RNG), counted
only while some connected courier with the story flag `unlockFlag` stands free on an island, and
picks one such island. `scripts/admin.sh storm <island>` writes a row to the `storm_requests` table,
which the room reads every 2 s and starts unless a storm or its ending shows. Its `count` wisps
appear 2 or more tiles (never next to) and at most `reach` steps from a courier there; each
`driftMs` every wisp drifts a tile or stays, and one more comes while there are fewer than
`count`. Every `gustEvery`-th wisp is a gust while two or more couriers are on the island, and
turns plain while only one is. A courier pops a plain wisp by standing on it or tapping it within
`STORM_REACH` (1 tile, diagonals too); a gust pops for everyone within reach once two or more stand
there. A pop adds `calm.wisp` (a gust `calm.gust`) up to the target. At the target the storm is
calmed; after `lastsSeconds` it drifts away.

| Type | Direction | Payload | Effect |
| --- | --- | --- | --- |
| `storm.pop` | client to server | `{ wisp }`: a wisp id | Pops the wisp beside the player. Refused `invalid` for no such wisp, `tooFar` beyond `STORM_REACH` or on another island, and `notNow` with no storm, while busy (a fight, a glide, away), or for a gust with nobody else beside it. A talk, a skill tiny game, a move offer or watching a duel does not stop a pop, since a pop changes only the storm; the reward waits until a talk, tiny game or move offer is over |
| `storm.ended` | server to client | `{ kind, island, end, helped }`: `kind` is `storm` or `great` (protocol 22), `end` is `calmed` or `drifted` | To every player, when the storm ends; `helped` whether this player popped a wisp |
| `storm.reward` | server to client | `{ kind, island, items, extra, xp, creatures }` | To each helper of a calmed storm, once its `rewards` are in their save (straight after `storm.ended`, or once a fight, trade, talk, skill tiny game or move offer they were in is over); `extra` is what did not fit in the bag, `creatures` each team creature's `{ index, xp, level }` |

The page (`apps/game/src/storm-event.ts`, `storm-event-scene.ts`) darkens the sky, draws the wind
and the wisps on the storm's island, shows the calm meter (with a word about the gust while one is
out) and, after the end, the rainbow or the cloud drifting away. On other islands, for a player
with the flag who may go there, it shows a banner with the island's picture, "Show the way" (the
camera looks at the nearest glide spot reaching it) and Hide. A reward shows as news with a
rainbow. With "Read to me" on, the page reads the arrival, the gust rule the first time a gust is
out, "needs another courier" (with the gust's picture) when a gust is refused `notNow`, the banner
(the island's name, then a fixed line), how it ended, and a helper's thanks instead of the calmed
line. Nothing about a storm names a player.

### The great storm

Protocol 22 (#266 set the contract, #267 the server's desk). The design is "The great storm" in
`docs/design.md`; the numbers are in `content/great-storm.json` (core `great-storm-content.ts`,
`GreatStormFile`), and the rules in core `great-storm.ts`. The server's
`apps/server/src/great-storms.ts` starts it and plays it every tick, beside `storms.ts`. A great
storm shares the one storm slot with ordinary storms: neither starts while the other or its ending
shows, and the ordinary schedule neither brings a storm nor counts play towards the next one while
a great storm shows.

A great storm starts three ways, always over great-storm.json's `island`:

- **The storm bell** (below), rung by a courier at a `helpStorm` step of that character, or by one
  with `friendFlag` after the chapter. Within `restMinutes` of the last great storm's end it
  answers `resting`.
- **A hungry day:** every `everyNthStorm`-th storm the ordinary schedule brings since the server
  started (counted in memory, so a restart starts over) is a great storm instead, when that island
  is one the schedule could pick, a free connected courier there has both storms.json's
  `unlockFlag` and `friendFlag`, and it is not resting. Otherwise that storm comes as usual.
- **`scripts/admin.sh great-storm`** writes a `storm_requests` row of `kind` `great`, which the room
  starts within 2 s unless any storm or its ending shows, whatever the rest time.

```text
WorldState.storm   StormState (protocol 22 adds)
  kind          string   '', 'storm' or 'great'
  stage         string   '' for an ordinary storm; 'wisps' or 'eye' for a great one
  mark          uint16   the calm at which the eye opens (0 for an ordinary storm), where the meter's wisp bar ends and the eye's begins
  spots         map<id, StormSpot { id, x, y: uint16, held: boolean }>   the eye's lit spots, only on the storm's island
  beacons       map<island, StormBeacon { island: string, lit: boolean }>   a client sees only its own island's entry, none on the storm's island
  beams         uint8    shrine beams that reached the storm so far, for everyone; names no island
```

While a great storm shows, `phase` is `active`, then `calmed` or `drifted` for `GREAT_AFTER_MS`
(12 s) after its end; `target` is the whole calm that ends it (the mark plus the eye's target).
`storm.ended` and `storm.reward` gain `kind` (`storm` or `great`); an ordinary storm's say
`storm`. There is no new client message:

- **Stage `wisps`** plays as an ordinary storm with great-storm.json's `wisps` and `calm.wisp` and
  `calm.gust`, but calm stops at the mark: `wispTargets` for the free couriers on the island now
  (never falling). `storm.pop` works as for any storm.
- **Stage `eye`** starts once the calm reaches the mark: the last wisps go, the mark freezes, and
  `storm.pop` is refused `notNow`. One lit spot per free courier on the island (at least 1, at most
  `eye.spots`) glows on the ring of storm-ground tiles exactly `ringRadius` from the `eyeMark`,
  diagonals too, distinct and at least `EYE_SPOT_GAP` (2) apart. Every `eye.lookMs` they all move,
  to a set sharing no tile with the last while the ring has room; when two or more are lit and every
  one is held at that moment, `calm.together` is added. Every `eye.everyMs` each held spot adds
  `calm.spot`. The target is the frozen mark plus `eyeTargets` for the couriers now.
- **Shrine light, both stages:** the first free courier to step onto or next to the shrine of
  another island (core `shrineAt`) lights it, once per island per stage, for `calm.beacon` up to the
  mark (stage `wisps`) or the target (`eye`). Couriers on other islands never raise the target.
  The server checks every tick, in profile id order, every connected courier not in a fight or a
  glide, and counts only a step: one who was not by the shrine when the storm began or when last
  seen free. A courier already there as the storm starts or the eye opens, or who comes back to the
  room standing there, lights nothing until they step away and back. Each island but the storm's
  has a `beacons` entry for the whole storm; its `lit` turns false again when the eye opens.
- **Helpers** are every courier who popped a wisp, held a lit spot through a whole `eye.everyMs`,
  or lit a shrine. Each gets `rewards` and the quest event `{ kind: 'stormHelped', storm: 'great' }`
  (an ordinary storm's helpers `storm: 'storm'`), which counts for `helpStorm` steps, together and
  when they are free, as for an ordinary storm. The room keeps up to 4 owed rewards per profile in
  memory, oldest first, so a later storm never overwrites one; a fifth drops the oldest ordinary one.
  A dropped courier is not on the island for the targets, the spots or a gust until they are back.
- **Ending:** `calmed` when the eye's meter is full; `drifted` after `lastsSeconds`, or after
  `emptySeconds` with no free courier on its island.

**The storm bell.** A dialogue node with `callStorm: { started, busy, resting }` has no `next`
and no choices, like a fight. `talk.next` with null there (a choice is refused `invalid`) rings
it, and the server answers with core `stormCallAnswer`: `started` when it starts a great storm or
one is under way, `busy` while an ordinary storm is in the sky, `resting` while a great
storm's ending shows or within `restMinutes` (`calmed` or `drifted`, `greatRestUntil`) of the
last one's end. During an ordinary storm's ending (its rainbow or drift) it answers `started`, and
the great storm starts as soon as that ending is over. The talk goes on at that node (core
`answerStormCall`) with a `talk.node`. The page cannot pick the answer. A courier neither at a `helpStorm` step of that character nor with
`friendFlag` (which content already keeps from a bell) is refused `invalid`, and the talk stays.

**The views.** `spots` follow `wisps`: a client is subscribed to both while its courier is on the
storm's island. Each client's view holds its own island's `beacons` entry, if it has one, and no
other; views are brought up to date when the storm's island changes, beacons come or go, another
great storm begins (one can clear and the next start between two ticks), or a courier changes
islands, never every tick.

**The log** (ids and counts only): `great storm started` (`how`: `asked`, `called` or
`scheduled`, couriers, mark, target), `great storm stage`, `beacon lit` (island, playerId, stage,
beams), `great storm called` (playerId, npc, answer), `great storm ended` (end, helpers, beams,
together, calm, target, seconds), `storm requested` (island, kind, answer) and `storm reward
given` (kind).

Core API for the server and the page (all pure, the time and a seeded RNG passed in):

```ts
GREAT_AFTER_MS = 12_000; EYE_SPOT_GAP = 2; MAX_EYE_SPOTS = 6; MIN_EYE_RING = 8
STORM_KINDS = ['storm', 'great']; GREAT_STAGES = ['wisps', 'eye']
STORM_CALL_ANSWERS = ['started', 'busy', 'resting']; GREAT_VIEWS = ['swirl', 'face', 'friend']
type EyeSpot = Point & { id: number; held: boolean }
type GreatStormEvent = StormEvent & { kind: 'great'; stage: GreatStage; eye: Point; mark: number;
  spots: readonly EyeSpot[]; lit: number; lookAt: number; spotAt: number; holding: readonly number[];
  beacons: readonly string[]; beams: number; together: number; emptySince: number | null }
startGreatStorm({ great, island, ground, now, couriers, rng }): GreatStormEvent
stepGreatStorm(storm, { great, ground, now, couriers, rng }): GreatStormEvent
popGreatWisp(storm, great, wispId, popper, couriers): { storm, pop } | 'invalid' | 'tooFar' | 'notNow'
lightBeacon(storm, great, island, courierId): GreatStormEvent | null
greatStormEnd(storm, great, now): 'calmed' | 'drifted' | null
greatStormReward(progress, great, storyContent): { progress, reward }
greatRestUntil(great, end, endedAt): number
stormCallAnswer({ great: SkyPhase, storm: SkyPhase, restUntil: number | null }, now): StormCallAnswer   // SkyPhase = 'none' | 'active' | 'ending'
isHungryDay(great, nthScheduledStorm): boolean      // every `everyNthStorm`-th storm, after the chapter
greatView(great, courierFlags): 'swirl' | 'face' | 'friend'
eyeRing(ground, eye, radius): Point[]; eyeSpotCount(great, couriers): number
greatTargets(great, couriers, openedAt?): { mark, target }; isGreatStorm(storm): storm is GreatStormEvent
```

`couriers` are the free couriers on the storm's island, sorted by id, as for `stepStorm`. Dialogue:
`callStormAt(conversation, content)` (the node's `{ started, busy, resting }` or null) and
`answerStormCall(conversation, answer, progress, content)`; `continueTalk` in the server's
`talk.ts` returns `{ kind: 'callStorm', call }` at a bell.

## Movement rules

The server runs core's `stepWalker` 20 times a second (`setFixedTimestep`, 50 ms) for every
player. Movement is tile by tile in four directions; players never block each other, only map
tiles do (see `docs/tiled.md`). When a step starts the player claims the next tile, so `x, y` change
at the start of a step and `moving` is true until it ends. A client can predict its own walk with
the same core functions (`createWalker`, `withIntent`, `planCommand`, `stepWalker`) and `stepMs`, and
treat the server state as the truth whenever they differ.

## Leaving, dropping and coming back

| Close code | Meaning | Reconnect? |
| --- | --- | --- |
| 4000 `CONSENTED` | The client left | No |
| 1006 and other network losses | The connection dropped | Yes: the SDK retries by itself |
| 4001 `SERVER_SHUTDOWN` | The server is restarting | Join again after a pause |
| 4002 `WITH_ERROR` | A malformed message, or too many | No; it is a bug |
| 4101 `CLOSE_CODES.replaced` | The same profile joined on another device | No; say so |
| 4102 `CLOSE_CODES.signedOut` | The profile logged out, or its session ended | No; show the profile screen |
| 4103 `CLOSE_CODES.failed` | The server hit an error with this seat alone; it was saved and ended | Join again after a pause |

An error inside the room never stops the server. An error in one player's part of a tick or of the
room's regular checks ends that player's seat with `failed` (a battle check ends only the battle);
an error handling a message ends the sender's battle, if any, as a run. Every other player goes on.

A dropped player stays in the world, standing still with `connected: false`, for three minutes
(`RECONNECT_SECONDS`). The SDK reconnects to the same `sessionId` and position.

Any other join, such as one after the server restarted or after `failed`, is a new seat. Battles
and move offers live only in the server's memory, so a new seat has none: the client forgets any
battle, offer or open team screen it was showing, and shows a battle again only when the server
sends one. The player stands where their save says, with the team as saved; a battle's start is
saved, so that is where the battle began, with the team as it was before it. A `refused` with
`notInBattle` while the client still shows a battle without its result also puts that battle away.
The player count comes from the room state, never from `welcome`: the state reaches a new seat
before `welcome` does, and may already count a player who joined in between.

## Saves

The server saves each player (save format v9, `packages/core/src/save.ts`) when they leave or
their seat expires, every 30 seconds for players who moved, when a battle starts, when they change
a setting, and when it shuts down. A save holds the
position and, since v3, the team (up to 6 creatures: species, level, xp, hp, one to four moves and
an optional nickname), storage (up to `STORAGE_LIMIT`, 200), the inventory (item id and count),
`lastShrine`, and the `seen` and `befriended` species. A save from v2 or earlier has no
creatures, so that player chooses a starter on their next visit.

Every save is checked against today's content as it loads: renamed species become the species
`creatures/renamed.json` names, then core's `sanitizeProgress` drops a creature whose species is
gone, keeps each move its species learns and fills the slots of the others from its species' moves,
caps health at full health, and drops items and `seen`/`befriended` species that are gone. A team
left empty takes the first stored creature that can battle; with no creature left at all the player
chooses a starter again. The server logs a repair as `save repaired` with the player's id and the
content ids involved, and saves the repaired data the next time it saves the player. A player
starts at their saved tile on their saved island (`position.map`), or at the start map's `player`
spawn when there is no save, the saved tile is no longer walkable, or the saved island is gone or
not yet opened by their story.

Since v4 a save also holds `story`: `active` quests (each with its `step` index and the
`count` of events for that step, at most `MAX_ACTIVE_QUESTS`, 50), the `done` quests and the
story `flags` set, each id once and no quest both active and done. A v3 save gets an empty
story. `sanitizeProgress` leaves the story alone; right after it, the server's save repair
(`loadSaveRepair`) applies core `pruneStory` against `quests.json` and `story.json`, which drops
unknown quests and flags, and active quests whose saved step is past their steps now (they can be
started again). The `save repaired` log line then also lists `droppedQuests` and `droppedFlags`.

Since v5 a save also holds `skills` (each skill's `level` and the `xp` since reaching it; a skill
not listed is level 1 with 0 XP) and `jobs` (null until the board is first opened, then its
`seed`, how many jobs were `drawn` and `done`, and the `board`). Spot rests are not saved. A v4
save gets `skills: []` and `jobs: null`. The save repair applies core `pruneSkills` (drops skills
that are gone, holds levels at `maxLevel`) and `pruneJobs` (drops board jobs whose template, item
or character is gone; the next `board.open` refills the board), and the `save repaired` line then
also lists `droppedSkills` and `droppedJobs`.

Since v6 a save also holds `settings`, the player's own settings: `{ readToMe }`. A v5 save gets
`readToMe: false`, since sound never plays unasked.

Since v7 each creature also holds its `loadout` (one move id or null for each arena button) and
`settings` also hold `turtle`. A v6 save gets each creature's default loadout (core
`defaultLoadout`: on each button its level has unlocked, the first learned move of that button's
kind) and `turtle: false`; upgrading reads today's creature content, so `migrateSave` takes it.
`sanitizeProgress` replaces a loadout move that is not learned, of the wrong kind or on a locked
button with that default, and counts the creatures as `repairedLoadouts` in the `save repaired`
line. A level up puts the default on a button it unlocks and a newly learned move on its kind's
empty button (core `gainXp`).

Since v8 `settings` also hold `sounds`, the player's sound effects and haptics. A v7 save gets
`sounds: true`, as a new player does: effects are part of the game, and the speaker in the
settings turns them off. "Read to me" stays as the save has it.

A player with no save yet starts with "Read to me" on (core `defaultSettings`). That changed no
save: every save since v6 holds its own `readToMe`, so it is no new version.

Since v9 a creature may also hold `firstFriend`, the name of the courier who gave it away in its
first trade (1 to 16 characters, the rules of a profile name; see "Trading, phrases and emotes").
A v8 save's creatures have none, and `sanitizeProgress` keeps it as it is.

**The Slice B story is a placeholder.** When the real story replaces it, a new save version resets
every player's `story` to empty, so everyone starts it from the beginning, and keeps their
creatures, items and levels. Do not build anything that depends on a placeholder quest or flag
lasting.

## The profile screen

The client starts on "Who's playing?" (`apps/game/src/profile-screen.ts`): it lists
`GET /api/profiles`, signs in with `POST /api/sessions` (the PIN typed on an on-screen number pad),
or makes a profile with `POST /api/profiles` and then signs in. A reload with a stored token joins
the world at once. "Switch player" in the settings panel leaves the room, calls
`DELETE /api/sessions/current` and forgets the token. A refused join (`AUTH_FAILED`), `signedOut` or
`replaced` forgets the token and shows the list with the reason. Development uses the same screen.

While the profile has no PIN, the settings panel also offers "Add a PIN"
(`apps/game/src/pin-setup.ts`): the same number pad (`apps/game/src/pin-pad.ts`) asks for the
PIN twice, then sends it with `PUT /api/profiles/current/pin` and says it is set. The page learns
whether the profile has a PIN from `GET /api/profiles` when it enters the world.

A locked profile's card and message say how long is left (`lockedForSeconds` or `retryAfterSeconds`),
rounded up by `apps/game/src/lock-wait.ts` ("a minute", "2 minutes", "about 10 minutes", "an
hour") and counting down while the list is open. A list of `MAX_PROFILES` hides "New player" and
says it is full. Profiles without a PIN show an outline lock, and the list a short hint to use one.

Every button of the list and the new-player form has a picture before its words, for players who
cannot read: a courier with a plus on "New player", a lock on the PIN button, a back arrow on
"Back" and a tick on "Create". A small grown-up beside the name box says a grown-up types the name.
Create with no usable name shows the notice, pulses the name box and puts the walking hint's
tapping finger on it until the player types.

The browser check drives it like a player. Each run makes its own profile with a PIN and, against
its own server, sends its own `X-Forwarded-For` address (believed from loopback) so the
per-address limits stay out of the way; against a server given by `--url`, which may not believe
that header, the runs are spaced out instead. Against its own server it also locks profiles once
and twice, to see the one-minute and two-minute wordings, and at the end fills the list to
`MAX_PROFILES` to see the full list. At 360px wide it also signs in as a profile made without a
PIN, adds one from the settings, switches player and signs in with it.
