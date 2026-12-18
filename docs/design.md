# Nebotok design

Nebotok is an original 2D top-down pixel-art adventure about befriending creatures across floating
sky islands, played together in one shared family world. This page is the agreed design. Details
will keep changing as the game is built and as the kids invent things; when a decision changes,
change it here.

## Who plays, and how it should feel

The players are aged 8 to 16, and they include children who can't read yet. The game should feel
like something rated PEGI 7 to 12: battles are cartoon battles where creatures faint and go to
rest, with no blood and no death, but spooky places and real villains are welcome.

- Mostly played on iPhones and iPads, so everything is designed for touch first. A laptop with a
  keyboard and mouse works too.
- Playable without reading. Every message that matters for progress has a picture or animation
  that carries its meaning with the sound off, and text is a bonus for readers.
- Sound effects are on from the first tap and made in the game, with no sound files; a speaker
  in the settings turns them and the phone's buzzes off for that player. They play quieter under a
  "Read to me" voice. No music yet (chosen in Phase 3).
- Text in English and Slovenian. Characters "talk" in short babble sounds while their words
  appear. Important lines are also read aloud with "Read to me": a computer voice now, and the
  owner's recorded voice for the main characters later. It starts on for every new player, so a
  child who can't read hears Bavko from the first talk; readers switch it off in the settings, and
  the choice is saved with them.

## The story

You are a new courier for the Sky Post, carrying letters and parcels between floating islands. As
you deliver, you slowly uncover why a great storm is swallowing the outer islands. The storm
villain's working name is Oblakojed, the cloud-eater. The details of the story will be invented
together with the kids.

## Creatures and battles

Battles are real-time fights in an arena: a round floating sky island seen from above. Turn
battles stay in the game until the arena replaces them (the switch-over, see
[phases.md](phases.md)). The rules and numbers are in [arena.md](arena.md); why turns go is in
[decisions/0001-real-time-arena.md](decisions/0001-real-time-arena.md).

- You carry up to 6 creatures. In a wild fight your lead creature fights one wild creature. Swap
  brings in the next one (every 5 s at most), and a fainted creature is replaced by the next.
- Creatures walk, dash and get knocked about. You win by knocking the other creature out, or off
  the island (a ring-out). A knock pushes further the more health is lost, and only a creature
  below half its health can be knocked off; the storm can still drop anyone.
- Losing a wild fight sends your team home rested: every creature is back to full health. A won
  fight keeps the health it left.
- From 20 s a storm eats the island's edge: a 2 s warning, then a step every 10 s, down to a
  quarter of the island.
- There are 6 weather types: Sun, Gale, Rain, Frost, Storm and Bloom. Each is strong against some
  and weak against others, and the weather on the island changes how moves work. Levels and the
  weather chart still matter; dodging, timing and position decide close fights.
- In the arena the weather chart is softer: a strong hit does 1.5 times the damage and a weak one
  0.75 times (2 and 0.5 times in turn battles), so skill decides more.
- A creature keeps every move it learns. Each move has a kind (quick, about 1 s to cool down;
  special, about 6 s; weather ultimate, about 20 s) and one of 13 shapes (bolt, spray, cone, snare,
  lunge, burst, puddle, shield, strike, wall, freeze, zone, weather). Before a fight the player puts
  one learned move on each button: the loadout.
- Button 1 is there from the start. **Buttons 2 and 3 unlock at levels 7 and 12.**
- Controls: a floating stick on the left, buttons on the right, each at least 64 px; WASD or
  arrows, 1, 2, 3, Space to dash, E for a treat and Q to swap. Abilities go where the creature
  faces, with a little aim help.
- **Befriending:** when the wild creature is worn down, a Treat button appears. Throw it: a hit
  befriends, a miss lies on the ground to be picked up. A favourite or liked treat is easier to hit
  and works sooner; a cooked treat a little sooner still. **A creature knocked off the island cannot
  be befriended:** it floats away, and you win with XP but no new friend.
- **Trainer fights and duels** are best of 3: each side picks 3 creatures, one creature a round.
  **For now there is one placeholder trainer, Vetrinka**, so best of 3 can be built and tested; the
  kids' own trainers replace her on their design day.
- **The turtle setting** makes fights easier for one player: you take less damage, and the
  computer's creatures are slower and gentler. **It is allowed in duels,** where both players see a
  turtle badge on that creature.
- If your whole team faints, you wake at the last shrine you visited with your team healed, and you
  lose nothing. This may change.
- Fights are playable without reading: a picture for every shape, kind and button, and no words
  needed to fight, pick a loadout or answer a duel.

The owner settled the four open questions of the plan (#116, #141) as written above in bold. They
may change later.

## Skills

Skills are inspired by RuneScape and start small: fishing, foraging and cooking first, and building
later, with home islands (Slice D). They feed each other: fishing and foraging give ingredients,
cooking turns them into treats for befriending, and building will shape your home island.

- Each skill has levels with skill XP, 1 to 20 for now, about 2 to 3 hours of play to the top, with
  early levels fast. Levels unlock new spots and recipes.
- Every gather or cook is a tiny game of 3 to 5 seconds: tap when the float dips (fishing), tap the
  shiny bits before they fade (foraging), stop a moving marker in the good zone (cooking). Failing
  only means you try again; nothing is lost. The games work by touch alone and by keyboard, and
  honour reduced motion.
- Each player has their own spots: gathering from one rests it for you only, and others see you
  gathering.
- Cooking uses a recipe book that grows with your cooking level, at a cooking pot on the island.
  Cooked treats make befriending easier; Tobolko's Plain Treats stay as a fallback.
- The Sky Post job board shows 3 jobs, and a new one appears whenever you finish one. Rewards are
  items and skill XP, given the moment a job is done. There is no currency and no shop, and items
  are never discarded: a full stack stops gathering more of that item.

## Together

- One shared world on a server, where everyone sees each other walking around.
- Each player has their own story progress, as in RuneScape, plus occasional shared world events
  everyone takes part in.
- Trading: tap another courier nearby to ask, and they accept or decline with one tap. Each puts up
  to three things in a tray (creatures from the team or the shrine, and treats, ingredients or
  materials; never quest items), both tap ready, then both confirm on a big "swap?" screen with
  the pictures of both trays. Nothing changes hands until both have confirmed, and then everything
  does at once. A gift is a trade with one tray empty. A traded creature keeps its level, moves and
  nickname, and remembers the courier who gave it away first as its "first friend", for good. A
  team always keeps a creature that can still play.
- Friendly duels: tap another player to ask, and they accept or decline with one tap. Both go to a
  duel island, and others can watch. No treats, nothing lost, and a little XP for both, except
  for a player who gives up in the first round. An even-match setting (on by default) sets every
  creature to the same level, so a younger and an older player can have a fair fight.
- Talking with preset phrases and emotes in both languages: a bubble button opens a grid of
  pictures, and a tap shows the emote or phrase in a bubble over your courier for a few seconds.
  Each player reads (and, with "Read to me", hears) a phrase in their own language. Emotes also
  move the courier a little. Free chat may come later.
- Each player owns a home island that others can visit when invited.

## Islands

The sky has several islands, each its own map, all in the one shared world. You see only the
couriers on your island. A glide spot (a kite) at an island's edge flies you to the islands it
reaches: walk up to it and it opens the sky chart, a picture map of every island with the post island
in the middle and your own marked "you are here". Tap an island, then the big check. The glide
takes a few seconds: your courier hangs under the glider over clouds while the island grows ahead
(touch the sky to steer a little, just for fun), and you land by the glide spot back, where the
island's picture and name show for a moment. With reduced motion the glide is a still picture that
fades in and out. New islands open as the story goes on; one not open yet shows greyed out with a
lock, and tapping it says where it opens (read aloud with "Read to me"). Trading and duels need both couriers on the same island. When your next goal is
on another island, the compass points at the glide spot that gets you there, with that island's
picture.

## Storm events

Now and then a storm rolls over one island, and everyone there pushes it back together. No battles:
the sky darkens, wind blows across the screen, and little cloud wisps (the Oblakojed's, a
placeholder creature) drift along the paths. Walk into a wisp, or tap one beside you, and it pops
with a puff. Every pop fills one shared calm meter at the top of the screen. Now and then a big
gust comes that needs two couriers beside it at once, so it pops only when friends stand by it
together. When the meter is full the clouds break into a rainbow, and everyone who popped at least
one wisp gets a reward: storm treats, an ingredient and experience for the whole team.

- A storm comes only to an island where at least one courier is playing, after Bavko's storm hint
  (the story flag `storm-hint-heard`), on an island open to them. There is at most one storm at a
  time, and one comes every 20 to 40 minutes of such play, drawn by the server. The person who runs
  the server can call one with `scripts/admin.sh storm <island>`.
- The meter needs more calm the more couriers are on the island, so one courier alone pushes a storm
  back in about a minute and a crowd still has something to do. A courier who arrives late joins in
  and counts as soon as they pop a wisp.
- A storm not pushed back within 3 minutes drifts away with no penalty: a grey cloud sails off and
  the meter says it moved on.
- Couriers on other islands see a banner with the storm and the island's picture, hear a far-off
  rumble, and can tap "Show the way" for the glide spot that gets them there, or hide the banner.
- The numbers (how often, how long, how many wisps, the calm targets and the rewards) are in
  `content/storms.json`.

### The great storm

The finale of chapter 4: Oblakojed itself comes over Post Island (`content/great-storm.json`,
"The great storm" in `docs/protocol.md`). It takes the one storm slot, so never at the same time as
an ordinary storm.

- **Stage 1, the wisps:** as an ordinary storm (more wisps, the same gusts), until the meter
  reaches the stage mark, where calm stops, so the eye always gets its turn. The last wisps puff
  away.
- **Stage 2, the eye:** Oblakojed's eye opens over the mark `great-storm-eye`, and lit spots glow
  on the ring of paths three tiles around it, one for each courier on the island, at most four.
  Standing in the light calms it every second; every 8 seconds it looks elsewhere and the spots
  move. When two or more are lit and every one is held as they move, a "together" burst adds more.
- **Shrine light:** while it is on, the shrine of every other island glows; the first courier to
  walk onto it sends a beam of calm, once per island per stage. Standing there already as it
  starts or the eye opens does not count: step away and back. A sibling elsewhere still helps.
- **The calming** (12 s, no input) ends it with the rainbow, and every helper (a pop, a whole second
  on a lit spot, or a shrine lit) gets storm treats, a `cloud-fluff` keepsake and experience. Not
  calmed within 10 minutes, or with nobody on Post Island for 90 s, it floats off sleepily, with no
  penalty.
- **Who calls it:** a courier at the chapter's `helpStorm` step rings Vetrinka's bell (a dialogue
  node with `callStorm`). After the chapter, a courier with `cloud-friends-done` may ring it again,
  with a rest of 10 minutes after a calming and 2 after a drift; every fifth scheduled storm is a
  great one too (a hungry day), and the person who runs the server can call one.
- **Spoiler-safe:** before `oblakojed-seen` a courier sees a nameless swirl, after it Oblakojed's
  face, and after `cloud-friends-done` a grumpy friend.
- Alone a child takes about two and a half minutes; two or more together finish clearly sooner,
  because each courier on the island adds a lit spot and its calm while the targets rise much
  less. The sim test in core (`great-storm-sim.test.ts`) plays it with a child-pace bot (3 tiles a
  second, setting off 1.5 s after the spots move, one wisp tap in four missed, each going to the
  nearest lit spot nobody else holds): 120 to 170 s alone, two at most 70% of that, also when the
  second first lights a shrine and glides over, and three at most 60%. A perfect bot walking 5
  tiles a second takes 70 to 120 s alone, and two of them at least a quarter less.

## Real world

Some quests happen away from the screen, in the real world. They are optional bonus content: the
main story never needs one, and there are no streaks, no daily pressure and no "you missed it".
Their rewards are special, never raw power: unique looks, decorations and your own drawn creature.
Why proof works this way, and what the build must do to keep photos safe, is in
[decisions/0002-real-world-proof.md](decisions/0002-real-world-proof.md).

- **The mailbox.** Real-world quests arrive as "letters from below" in a mailbox at the Sky Post.
  Each one is a picture card, read aloud. A quest you take shows in the journal with its own
  picture.
- **Where quests come from.** A fixed list in the game's content, written with the kids at the
  island design session before Slice D, plus custom quests a grown-up writes on the grown-up
  screen. The screen gently reminds the grown-up to make them adventures, not chores.
- **Proof.** When a quest is done, the player sends a photo, from the camera or the photo library,
  or a grown-up approves it with "I saw it" and no photo. There is no video for now. Each player can
  have up to 3 proofs waiting at once, and there is no daily limit.
- **A grown-up approves every proof.** One family grown-up PIN, set with `scripts/admin.sh`, opens
  a grown-up screen on any device. Nothing a player sends counts, or is seen by anyone else, until a
  grown-up approves it. A badge on the grown-up button shows how many proofs are waiting; there are
  no emails and no other outside notifications. While a proof waits, the quest card shows a clock
  picture: "waiting for a grown-up".
- **Not yet.** A grown-up who says "not yet" picks one of three pictures, which is read aloud: take
  the photo again, not finished yet, or come and show me. The player can send again any time.
- **Together.** The sender taps the faces of the players who helped, and everyone tagged gets the
  reward. Some quests need two or more players.
- **Making things.** When the photo is of a drawing, the server turns it into pixel art by itself:
  it crops the picture, removes the paper, uses fewer colours and makes the game's sizes. The
  player picks one of two or three versions before it goes to a grown-up.
  - First: island decorations and stickers, and a drawn badge or flag for the courier.
  - Next: your own drawn creature. It belongs to its artist first, with a "drawn by you" mark, and
    a grown-up can release it into the wild so brothers and sisters can meet it. The artist picks
    a body kind by picture (sturdy, quick or balanced), a weather type, and moves from that
    weather's moves. A fair stats template makes it exactly as strong as any other creature at its
    level. A grown-up types the name the artist says, and its cry plays instead of a spoken name.
    It can fight and duel like any creature.
  - Later: mounts, with gliding (Slice E), and whole courier outfits, after the courier designer
    (#96).
- **Decorations** on a home island are seen by family visitors, and a grown-up can remove any of
  them.
- **Photos stay at home.** Photos stay only on the family's own server, with the location and
  camera details removed. Only family profiles see anything, and a grown-up can delete any picture.
  Once a grown-up decides, the original photo is deleted and only the pixel item made from it stays.
  Photos are never put in this repository or sent to an outside service. An AI polish of a picture
  happens only with the owner's OK, picture by picture.

Still open: the quest list (the kids write it), where decorations sit (the home island design), and
which pixel versions to offer (a photo-to-pixel test on a home computer is running now).

## Identity

Each player has a profile with an avatar, a display name and an optional 4-digit PIN. A parent can
reset a PIN. Names live only in the server's database, never in this repository. Tailscale is the
front door: only devices on the family's tailnet can reach the game at all.

## Technology

- **One repository, npm workspaces.** `packages/core`, `apps/server` and `apps/game`.
- **All rules live in `packages/core`**, in plain TypeScript with no game engine, browser, Node or
  network code. The rules are deterministic, with a seeded random number generator passed in, so the
  same code runs on the server now and in the browser later, for an offline solo mode and for
  prediction. This is the "Minecraft integrated server" model: single player is the same server,
  running locally.
- **The server** runs on Node 26 with Colyseus 0.18 and decides everything. Profiles and saves go
  to SQLite through Node's built-in `node:sqlite` (no native add-on to install), backed up
  continuously with Litestream, from Phase 1.
- **The game** is built with Vite. Phaser 4 draws the world and the battles; menus, dialogue and the
  inventory are HTML overlays on top, which are easier to make readable, accessible and translated.
- **Maps** are drawn in Tiled with 16×16 pixel tiles.
- **Art** comes from pixel grids drawn in code until the art test, so the game is playable from the
  start and real art replaces images, not rules.
- **Content is data.** Creatures, moves, items, skills, quests, dialogue and maps are data files
  checked against schemas, so the game grows by adding data, not code.
- **Saves carry a version**, and every change to their shape comes with a migration, so old saves
  always load.
- **Deployment:** one Docker image, run with Docker Compose on the family Mac mini and shared on
  the tailnet by the Mac's own `tailscale serve` over HTTPS (a Tailscale sidecar container is an
  option for later). The game installs as an app (a PWA). CI builds
  and signs the image, and one command updates the Mac mini. See [deploy.md](deploy.md) and
  [security.md](security.md).

### Engine rule

If Phaser 4 blocks us with a bug that does not get fixed, or gets no updates for about a year, the
drawing code moves to PixiJS v8. Keeping every rule in `packages/core` and the interface in HTML is
what keeps that move small.

### Why not Go on the server

At family scale Node is plenty fast, and with Node the rules are written once and shared by the
server and the browser. Go would mean writing every rule twice.

## Deferred on purpose

- The art method: an art test after Slice F of Phase 2 decides it (see [phases.md](phases.md)).
- Music.
- Offline solo mode.
- Free chat.
- Automatic updates of the Mac mini.
- Automatic login on the Mac mini: FileVault stays on for now.
