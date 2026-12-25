-- Open Historia — the cloud's database, sixth migration: permissions granted
-- per account, and publishing to the community hub through the server.
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).

-- What an account may do on the server (permissions.js): a comma-separated
-- list of named permissions, granted by an administrator. Administrators are
-- still the server's settings' alone and hold every permission without a row
-- saying so. Every moderator keeps what moderators could do before.
ALTER TABLE accounts ADD COLUMN permissions TEXT NOT NULL DEFAULT '';
UPDATE accounts SET permissions = 'reports.read,sanctions.warn,sanctions.mute,sanctions.ban,stats.reset,names.rename,profiles.hide,hub.review'
  WHERE role = 'mod';

-- Stopped from publishing to the hub through the server (a moderator's
-- sanction, like a mute: until a time, or for good, with a reason).
ALTER TABLE accounts ADD COLUMN hub_block_until INTEGER;
ALTER TABLE accounts ADD COLUMN hub_block_reason TEXT;

-- The files published through the server (publish.js), stored in R2 under
-- hub/files/<sha256>.<ext> and served publicly at /v1/hub/files/: content
-- addressed, so one file is stored once whoever sends it again. account_id
-- is who first sent it (cleared when that account is deleted).
CREATE TABLE hub_files (
  sha256 TEXT PRIMARY KEY,
  ext TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  account_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX hub_files_account ON hub_files(account_id, created_at);

-- Which account published which hub post: written when the server makes the
-- post ("publisher"), or when an account proves an older post its own
-- ("claim": its Scenario-Key claimed by that account before the post was
-- made). Any device signed in to the account finds its posts here.
-- request_id makes a publish idempotent: the same request sent again answers
-- with the post it made.
CREATE TABLE hub_posts (
  post INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  via TEXT NOT NULL,
  scenario_key TEXT,
  file_sha TEXT,
  request_id TEXT,
  title TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX hub_posts_account ON hub_posts(account_id, created_at);
CREATE UNIQUE INDEX hub_posts_request ON hub_posts(account_id, request_id);
