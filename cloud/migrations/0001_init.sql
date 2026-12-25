-- Open Historia — the cloud's database (D1): accounts, sessions, the sync
-- index, stats, public profiles, scenario claims, reports and moderation.
-- © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
--
-- What is NOT here: a password, a recovery code, a vault key, anything a
-- player synced in readable form. `verifier` and `recovery_verifier` are HMACs
-- (under the server's pepper) of keys the device derived; the vault columns
-- hold the vault key wrapped under keys the server never sees.
-- Times are unix seconds unless named *_ms.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,                    -- public id, random ("a" + 24 hex)
  email TEXT UNIQUE,                      -- lower case; never shown to other players
  email_verified INTEGER NOT NULL DEFAULT 0,
  google_sub TEXT UNIQUE,                 -- Google's stable id for the person
  display_name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,          -- the name folded for uniqueness (NFKC, lower case)
  name_changed_at INTEGER,
  verifier TEXT,                          -- HMAC(pepper, authKey); NULL for Google-only accounts
  salt TEXT,                              -- the password's Argon2id salt
  kdf TEXT,                               -- its parameters (JSON)
  vault_password TEXT,                    -- vault key wrapped under the password KEK
  vault_recovery TEXT,                    -- vault key wrapped under the recovery KEK
  recovery_verifier TEXT,                 -- HMAC(pepper, recovery proof)
  vault_passphrase TEXT,                  -- vault key wrapped under a Google player's passphrase KEK
  passphrase_salt TEXT,
  passphrase_kdf TEXT,
  vault_check TEXT,                       -- HMAC(pepper, a proof derived from the vault key):
                                          -- replacing a wrapping needs the key itself
  role TEXT NOT NULL DEFAULT 'user',      -- user | mod | admin
  listed INTEGER NOT NULL DEFAULT 1,      -- on the leaderboard (the player's own switch)
  hidden INTEGER NOT NULL DEFAULT 0,      -- profile hidden by a moderator
  token_version INTEGER NOT NULL DEFAULT 0,
  mp_ban_until INTEGER,                   -- multiplayer ban; 253402300799 = for good
  mp_ban_reason TEXT,
  mp_mute_until INTEGER,
  mp_mute_reason TEXT,
  warning TEXT,                           -- a moderator's warning, shown until acknowledged
  warning_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,        -- SHA-256 of the current refresh token
  prev_hash TEXT,                         -- the one it replaced: presented again = stolen
  device TEXT,                            -- "Desktop app on Windows"
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);
CREATE INDEX sessions_prev ON sessions(prev_hash);
CREATE INDEX sessions_expires ON sessions(expires_at);

-- A recovery in progress: one row per account, five minutes long.
CREATE TABLE resets (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- The sync index. Chunks themselves are in R2 (u/<account>/c/<chunk id>).
CREATE TABLE sync_users (
  account_id TEXT PRIMARY KEY,
  rev INTEGER NOT NULL DEFAULT 0,         -- grows at every change of any item
  used_bytes INTEGER NOT NULL DEFAULT 0,  -- what the account's chunks take in R2
  gc_due INTEGER NOT NULL DEFAULT 0       -- 1: chunks may have been left unreferenced
);

CREATE TABLE sync_items (
  account_id TEXT NOT NULL,
  item_id TEXT NOT NULL,                  -- HMAC of the item's kind and local id (opaque)
  rev INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT 0,        -- the item's size before compression
  chunks TEXT NOT NULL DEFAULT '[]',      -- JSON list of chunk ids (opaque); what GC keeps
  meta TEXT,                              -- encrypted description (kind, name, parts)
  device TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, item_id)
);
CREATE INDEX sync_items_rev ON sync_items(account_id, rev);

CREATE TABLE stats (
  account_id TEXT PRIMARY KEY,
  turns INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  imports INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX stats_turns ON stats(turns DESC);
CREATE INDEX stats_tokens ON stats(output_tokens DESC);
CREATE INDEX stats_imports ON stats(imports DESC);

-- What one account reported in one UTC day: the per-day bounds.
CREATE TABLE stats_daily (
  account_id TEXT NOT NULL,
  day TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);

-- The public profile's achievements (public by design) and its version,
-- which every link to the profile carries so a cached copy is never stale.
CREATE TABLE profiles (
  account_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  achievements TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

-- A scenario's key (the Scenario-Key line its hub post carries), claimed by
-- the account that published it, before the post existed.
CREATE TABLE hub_claims (
  key_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL
);
CREATE INDEX hub_claims_account ON hub_claims(account_id);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  reported_id TEXT NOT NULL,
  room TEXT,                              -- the lobby's name and id, as the reporter saw it
  category TEXT NOT NULL,                 -- closed list (moderation.js REPORT_CATEGORIES)
  note TEXT,
  message TEXT,                           -- only when the reporter chose to attach it
  status TEXT NOT NULL DEFAULT 'open',    -- open | resolved | dismissed
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT,
  resolution TEXT
);
CREATE INDEX reports_status ON reports(status, created_at);
CREATE INDEX reports_reporter ON reports(reporter_id, created_at);
CREATE INDEX reports_reported ON reports(reported_id, created_at);

-- Every moderator action, never edited or deleted: the audit trail.
CREATE TABLE mod_actions (
  id TEXT PRIMARY KEY,
  moderator_id TEXT NOT NULL,
  moderator_name TEXT NOT NULL,
  account_id TEXT,
  account_name TEXT,
  action TEXT NOT NULL,
  reason TEXT,
  detail TEXT,                            -- JSON: until, the old and new name, the report
  created_at INTEGER NOT NULL
);
CREATE INDEX mod_actions_account ON mod_actions(account_id, created_at);
CREATE INDEX mod_actions_time ON mod_actions(created_at);

-- An account deleted while its chunks are still in R2: the cron empties it.
CREATE TABLE purge_queue (
  account_id TEXT PRIMARY KEY,
  queued_at INTEGER NOT NULL
);
