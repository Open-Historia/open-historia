-- Open Historia — the cloud's database, fourth migration: sync by a button,
-- chunks stored in packs, and a ceiling on what sync may store in all.
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).

-- Chunks are no longer one R2 object each. A sync's new chunks go up together
-- as one object, a pack (u/<account>/p/<pack id>: the chunks' sealed bytes in
-- the batch framing), so a sync is one R2 write where it was a dozen. An item's
-- row says which packs hold its chunks:
--   chunks  the chunk ids, in order (as before)
--   packs   the ids of the packs that hold them: what the cron keeps
--   places  { "at": [for each chunk, which of `packs`], "counts": [for each
--           pack, how many chunks it was made with] }
-- sync_users.chunks now counts the account's packs in R2, and gc_candidates
-- and gc_doomed name packs.
ALTER TABLE sync_items ADD COLUMN packs TEXT NOT NULL DEFAULT '[]';
ALTER TABLE sync_items ADD COLUMN places TEXT NOT NULL DEFAULT '{}';

-- What every upload of the day added to R2, on the day's rows (budget.js): for
-- everyone together it is what the storage ceiling adds to the last count.
ALTER TABLE cloud_spend ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0;

-- What sync stores in R2 for everyone together, as the hourly cron last
-- counted it (the sum of every account's use), with the day's uploads as they
-- stood at that count (`day`, `mark`): the ceiling (OH_SYNC_TOTAL_GB) is held
-- against the count plus what was uploaded since.
CREATE TABLE cloud_totals (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL DEFAULT '',
  mark INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- The cron looks for the accounts whose packs may have been left unreferenced,
-- the one looked at longest ago first, twelve times an hour. Found through
-- this, not by reading every account's row each time (D1 counts rows read).
CREATE INDEX sync_users_gc ON sync_users(gc_at) WHERE gc_due = 1;
