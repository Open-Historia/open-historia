-- Open Historia — the cloud's database, seventh migration: a player takes their
-- own hub post down (publish.js removeHubPost).
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).

-- When the account that made the post removed it. The row stays: it still
-- counts among the posts of its day, and the post cannot be claimed again.
ALTER TABLE hub_posts ADD COLUMN removed_at INTEGER;
-- The cover's file beside the scenario's (file_sha), so that removing a post
-- can tell which of its files no other post uses.
ALTER TABLE hub_posts ADD COLUMN cover_sha TEXT;
