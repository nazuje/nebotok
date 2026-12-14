# Editing the islands in Tiled

Each island players walk on is a map drawn in [Tiled](https://www.mapeditor.org/), a free map
editor, listed in `content/world.json` `islands`. This page is for the people who edit them. The rules the game checks are in `content/AGENTS.md`; this page
explains them in plain steps.

## Open the map

1. Install Tiled 1.10 or newer.
2. Open an island's map, such as `content/maps/post-island.tmj`. The tiles come from
   `content/maps/sky-tiles.png`, which sits next to it. Every map uses that one tileset, embedded
   in the map (see "Saving").
3. A new island needs an entry in `content/world.json` `islands` with its map, a picture from the
   picture kit, its name in both languages and the story flag that opens it (`unlockFlag`, or null
   for open from the start).

## What the layers are for

- **ground**: grass, path, water, sky and cliff. Every square needs a ground tile; a square left
  empty cannot be walked on.
- **decor**: things on top of the ground, such as trees, bushes, fences and the Sky Post building.
- **spawns**: an object layer with one point called `player`. That is where a new player appears,
  and where anyone whose saved spot is no longer walkable starts again. Keep it on a path or grass.
- **encounters** (optional): an object layer of rectangles marking tall grass. Name each rectangle
  after a zone `id` in `content/encounters.json`; that zone says which wild creatures live there,
  at which levels and how often they jump out. A rectangle covers every square it touches. Where
  two overlap, the one higher in the layer's object list wins. Paint the grass itself on `decor` so
  players can see it.
- **shrines** (optional): an object layer of points. Name each point after a shrine `id` in
  `content/shrines.json`, and put it on a walkable square. A player who steps onto that square or
  one next to it rests there: their team is healed, and that shrine becomes where they wake after
  their whole team faints.
- **npcs** (optional): an object layer of points, one per character. Name each point after a
  character `id` in `content/npcs.json`, and put it on a walkable square with a reachable square
  beside it. The character stands there and blocks the square; players talk from the squares
  directly beside it, never diagonally. Each character stands on one map only, and once any map
  places characters, every character in `npcs.json` must be placed.
- **marks** (optional): an object layer of points that quests send players to, such as a lookout.
  Name each point with a short lowercase id and put it on a walkable square; a quest's `reach`
  step names it, and stepping onto that square or one next to it counts. Players do not see
  marks; paint something on `decor` so they know where to go.
- **spots** (optional): an object layer of points, one per gathering spot. Name each point after a
  spot `id` in `content/spots.json`, such as `cloudberry-bush-a`. The spot blocks its square, and
  players gather from the squares directly beside it, never diagonally. A spot may sit on a square
  nobody can walk on anyway, such as water or the island's edge for fishing in the clouds, as long
  as a square beside it can be reached. Once any map places spots, every spot in `spots.json` must
  be placed, on one map only.
- **stations** (optional): an object layer of points for things players use, such as the cooking
  pot and the job board. Name each point after a station `id` in `content/stations.json` and put
  it on a walkable square with a reachable square beside it. Like spots, a station blocks its
  square, is used from beside it, and once any map places stations, every station must be placed.
- **glides** (optional): an object layer of points, one per glide spot, where a courier takes off to
  another island. Name each point with a short lowercase id, unique across all maps (such as
  `post-glide`), and give it a string property `reaches` with the island ids it flies to, separated
  by commas. Like a station, it blocks its square and is used from a reachable square directly
  beside it. The game draws a kite on it.
- **landing** (optional): an object layer of points named after glide spots on *other* islands. A
  courier who glides here from that spot lands on that square (or the nearest free one); one with
  no landing lands on the `player` spawn. Put each on a reachable walkable square.

## What blocks walking

Some tiles have a property called `collides` ticked: sky, water, cliff, trees, fences, bushes and the
building's walls and roof. Those squares cannot be walked on, on whatever layer they sit. The door is
walkable. To see or change the property, select a tile in the Tilesets panel and look at Custom
Properties.

## Saving

- Keep **Tile Layer Format** on CSV (Map > Map Properties). Base64 is refused.
- Keep the tileset **embedded** in the map. If Tiled asks to export it as a separate file, say no.
- Then run `npm run content:validate`. It fails if the spawn or a shrine is blocked, if a glide spot
  reaches an island `world.json` does not have or its own, if two maps use the same glide id, if a
  landing names no glide spot of another map that reaches this island, if a grass
  rectangle, shrine, spot or station names one the content files do not have, if two of the
  characters, spots and stations share a square, or if some walkable square
  cannot be reached from the spawn (a pocket closed in by trees, say). The message names the first
  such squares as `x,y`; fill them with a bush or open a way in.

## New tiles

Each tile is a sprite in `content/art/tiles/`, and `content/art/tilesets/sky-tiles.json` lists them
in order; `docs/art.md` explains how to draw one. Add new tiles at the end of that list, run
`npm run tiles` to redraw `sky-tiles.png`, then in Tiled use Tileset > Refresh to see them. Never
reorder the list: the map stores tiles by their position in it. The game draws its tiles from
`content/art/` itself, so it animates tiles such as tall grass that the PNG shows still.
