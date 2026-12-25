-- Open Historia — the cloud's database, third migration: what the review of
-- 2026-12-07 found (review-2026-12-07/accounts.md).
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).

-- The day's budget (budget.js). Round one bounded chunk uploads; R2 reads and
-- the database's own writes were not counted, and the one shared total could
-- be spent by a handful of accounts. Now three things are counted per UTC
-- day, each for the account, for the network address it comes from and for
-- everyone together:
--   puts        R2 class A operations (a chunk stored, a page of a listing)
--   reads       R2 class B operations (a HEAD, a download)
--   row_writes  D1 rows the sync store writes for the account
-- and `changes`, the account's other signed-in writes (stats, achievements,
-- its name, claims, reports). `put_day` (second migration) is the day all of
-- them belong to.
ALTER TABLE sync_users ADD COLUMN reads INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_users ADD COLUMN row_writes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_users ADD COLUMN changes INTEGER NOT NULL DEFAULT 0;
-- How many chunks the account holds in R2 (never less than it does: counted
-- up before a chunk is stored, and again from R2 at each look of the cron),
-- and what its rows of sync_items take in this database (their chunk lists
-- and sealed descriptions): both bounded, as its bytes in R2 are.
ALTER TABLE sync_users ADD COLUMN chunks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_users ADD COLUMN index_bytes INTEGER NOT NULL DEFAULT 0;
-- Changes with every spend: a spend is written only over the row it read.
ALTER TABLE sync_users ADD COLUMN spend_tag TEXT;

-- One row per day and scope: "all" for everyone together, and one per network
-- address, named by a keyed hash that is different every day (it cannot be
-- turned back into an address, nor followed from one day to the next). The
-- cron deletes a day's rows two days later.
DROP TABLE cloud_budget;
CREATE TABLE cloud_spend (
  day TEXT NOT NULL,
  scope TEXT NOT NULL,
  puts INTEGER NOT NULL DEFAULT 0,
  reads INTEGER NOT NULL DEFAULT 0,
  row_writes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
) WITHOUT ROWID;

-- The token a renewal within the grace replaced (accounts.js rotateSession):
-- presented later, it shows that two parties hold tokens of one session.
ALTER TABLE sessions ADD COLUMN grace_hash TEXT;
CREATE INDEX sessions_grace ON sessions(grace_hash) WHERE grace_hash IS NOT NULL;

-- Nothing reads a token version since every request checks its session.
ALTER TABLE accounts DROP COLUMN token_version;

-- A ban or mute this account took on at sign-up from an address nobody had
-- verified (sanctions.js): the moderator and the player are told it came with
-- the address, not from anything this account did.
ALTER TABLE accounts ADD COLUMN sanction_inherited INTEGER NOT NULL DEFAULT 0;

-- The public profile's file in R2 is written at most every few minutes per
-- account (stats.js writeProfile); a change inside that time waits (`stale`)
-- for the hourly cron.
ALTER TABLE profiles ADD COLUMN written_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN stale INTEGER NOT NULL DEFAULT 0;
CREATE INDEX profiles_stale ON profiles(stale) WHERE stale = 1;

-- Rows of items deleted more than ninety days ago are removed once a day
-- (sync.js pruneTombstones); found through this, not by reading every item.
CREATE INDEX sync_items_deleted ON sync_items(updated_at) WHERE deleted = 1;
