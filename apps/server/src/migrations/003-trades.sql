-- Every swap between two players, kept for the person who runs the server (scripts/admin.sh trades):
-- when, who, and what each gave, as JSON lists of slots, each { "creature": { "species", "level" } }
-- or { "item", "count" }, never a name. Only the newest 500 are kept. Deleting a profile keeps its
-- trades with its id cleared, so the other player's history stays and names nobody.

CREATE TABLE trades (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  -- The player who asked, and the one who said yes.
  player_a INTEGER REFERENCES players (id) ON DELETE SET NULL,
  player_b INTEGER REFERENCES players (id) ON DELETE SET NULL,
  gave_a TEXT NOT NULL CHECK (json_valid(gave_a)),
  gave_b TEXT NOT NULL CHECK (json_valid(gave_b))
) STRICT;
