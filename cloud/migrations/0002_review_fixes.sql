-- Open Historia — the cloud's database, second migration: what the review of
-- 2026-12-03 found missing (review-2026-12-03/accounts-cloud.md).
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).

-- The email Google vouched for at the account's last Google sign-in (Google
-- refuses an unverified one, google.js). An administrator named by email is
-- matched against THIS, never against `email`, which a password sign-up may
-- claim without proving it owns the address. Also: a Google account whose
-- address an unverified password account already holds gets no `email`, and
-- keeps its address here.
ALTER TABLE accounts ADD COLUMN google_email TEXT;
CREATE INDEX accounts_google_email ON accounts(google_email);

-- Every chunk an account holds in R2: what a commit may point at, what an
-- upload skips, what the account's use is counted from, and what the cron
-- collects. A chunk no live item points at is marked (orphan_at) and deleted
-- only after a full grace period of being unreferenced, so a commit made
-- meanwhile (which clears the mark in the same transaction) never points at
-- a deleted chunk.
CREATE TABLE sync_chunks (
  account_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL,
  orphan_at INTEGER,                      -- when the cron first found nothing pointing at it
  PRIMARY KEY (account_id, chunk_id)
);
CREATE INDEX sync_chunks_orphans ON sync_chunks(account_id, orphan_at);

-- The day's uploads (R2 writes) of one account, and of everyone together:
-- R2 bills writes past the free allowance, so both are bounded per UTC day.
ALTER TABLE sync_users ADD COLUMN put_day TEXT;
ALTER TABLE sync_users ADD COLUMN puts INTEGER NOT NULL DEFAULT 0;
CREATE TABLE cloud_budget (
  day TEXT PRIMARY KEY,
  puts INTEGER NOT NULL DEFAULT 0
);

-- The last stats batch counted, so a batch sent again (its answer was lost,
-- or two pages of one device sent it) is not counted twice.
ALTER TABLE stats ADD COLUMN last_batch TEXT;

-- The leaderboard reads these columns once an hour; keeping an index on each
-- cost up to three more rows written per stats batch (D1 counts index writes).
-- A full read of `stats` an hour is far cheaper than that.
DROP INDEX IF EXISTS stats_turns;
DROP INDEX IF EXISTS stats_tokens;
DROP INDEX IF EXISTS stats_imports;

-- A ban or mute outlives the account it was given to: kept by a keyed hash of
-- the identity (HMAC under the pepper of the email or the Google subject), so
-- deleting the account and signing up again with the same identity brings the
-- sanction back. Kept as long as the moderation log (privacy policy).
CREATE TABLE sanctions (
  identity TEXT NOT NULL,                 -- HMAC(pepper, "email\n" + email) or HMAC(pepper, "google\n" + sub)
  kind TEXT NOT NULL,                     -- ban | mute
  until_at INTEGER NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (identity, kind)
);
