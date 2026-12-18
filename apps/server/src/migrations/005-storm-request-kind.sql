-- A storm admin.ts asks for may be the great storm (scripts/admin.sh great-storm) rather than an
-- ordinary one over an island. Rows already waiting are ordinary storms. Still no player data.

ALTER TABLE storm_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'storm' CHECK (kind IN ('storm', 'great'));
