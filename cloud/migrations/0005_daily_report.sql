-- Open Historia — the cloud's database, fifth migration: one report a day.
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).

-- The owner, 2026-12-07: "the game should only update the leaderboard if it
-- hasn't updated it in the last 24 hours". An account's numbers and public
-- achievements are taken once in 24 hours, as ONE report (stats.js): when the
-- last one was taken is kept here, and a report inside that time is refused
-- after one read, before anything is written.
ALTER TABLE stats ADD COLUMN reported_at INTEGER NOT NULL DEFAULT 0;

-- One report in 24 hours, each held to the day's bounds, is the day's bound:
-- the per-day table is no longer written (two rows a report it cost).
DROP TABLE stats_daily;

-- Renewing a token moves its session's expiry, and this index with it (a row
-- written at every renewal). Only the hourly cron reads sessions by expiry;
-- it reads them all instead (rows read are fifty times as plentiful as rows
-- written).
DROP INDEX IF EXISTS sessions_expires;
