-- Storms asked for by the person who runs the server (scripts/admin.sh storm <island>). admin.ts
-- runs in its own process, so it leaves the island here and the world room picks it up within a few
-- seconds, then deletes every request. Only an island id and when; no player data.

CREATE TABLE storm_requests (
  id INTEGER PRIMARY KEY,
  island TEXT NOT NULL,
  requested_at INTEGER NOT NULL
) STRICT;
