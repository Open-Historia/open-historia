/*! Open Historia — a ban or mute that outlives the account it was given to © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A ban or a mute is a column of the account's row, and deleting the account
// deletes the row. Without more, a banned player would delete the account and
// sign up again with the same address or Google account, banned no more.
//
// So each ban and mute is also kept under the identities the account signed
// up with, as keyed hashes (HMAC under the pepper: the table names nobody):
//   google\n<sub>      a Google identity
//   vemail\n<email>    an address Google verified
//   email\n<email>     an address typed into a password sign-up (unverified)
// A new account takes on any sanction in force for its identities:
//   - a password sign-up: its typed address, verified or not;
//   - a Google sign-in: its Google identity and its verified address, but
//     never an unverified one, which anybody may have typed (a banned player
//     who typed someone else's Gmail must not ban that person's Google).
// Lifting the ban or mute lifts it here too. The cron forgets a sanction
// once it has run out, and after the moderation log's retention at most.
//
// An address typed into a password sign-up is checked by nobody, so a ban
// earned on someone else's address falls on that person when they sign up.
// It still has to (the other way round, a banned player would only type the
// address again), but it is SAID: the account is marked (sanction_inherited),
// the moderation log gets a line, and both the player's ban notice and the
// moderator's view of the account say the ban came with the address. A
// moderator who lifts it settles the appeal in one look.

import { SANCTION_BIT, nowSeconds } from "./accounts.js";
import { hmac, inForce, newId, toBase64Url } from "./tokens.js";

const RETENTION_SECONDS = 730 * 86_400;

const identityOf = async (config, kind, value) => toBase64Url(await hmac(config.pepper, `oh/v1/sanction\n${kind}\n${value}`));

// The identities a sanction given to `row` is kept under.
const identitiesOfRow = async (config, row) => {
  const out = [];
  if (row.google_sub) out.push(await identityOf(config, "google", row.google_sub));
  if (row.google_email) out.push(await identityOf(config, "vemail", String(row.google_email).toLowerCase()));
  if (row.email) out.push(await identityOf(config, row.email_verified ? "vemail" : "email", String(row.email).toLowerCase()));
  if (row.email && row.email_verified) out.push(await identityOf(config, "email", String(row.email).toLowerCase()));
  return [...new Set(out)];
};

// The identities a NEW account answers for (see the rules above).
const identitiesToMatch = async (config, row) => {
  const out = [];
  if (row.google_sub) {
    out.push(await identityOf(config, "google", row.google_sub));
    if (row.google_email) out.push(await identityOf(config, "vemail", String(row.google_email).toLowerCase()));
  } else if (row.email) {
    out.push(await identityOf(config, "email", String(row.email).toLowerCase()));
    out.push(await identityOf(config, "vemail", String(row.email).toLowerCase()));
  }
  return out;
};

const COLUMNS = Object.freeze({ ban: ["mp_ban_until", "mp_ban_reason"], mute: ["mp_mute_until", "mp_mute_reason"] });

// Kept when a moderator bans or mutes `row`.
export const recordSanction = async (db, config, row, kind, until, reason) => {
  const statements = (await identitiesOfRow(config, row)).map((identity) => db.prepare(
    `INSERT INTO sanctions (identity, kind, until_at, reason, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(identity, kind) DO UPDATE SET until_at = excluded.until_at, reason = excluded.reason, created_at = excluded.created_at`,
  ).bind(identity, kind, until, reason || null, nowSeconds()));
  if (statements.length) await db.batch(statements);
};

// Lifted when a moderator unbans or unmutes `row`.
export const clearSanction = async (db, config, row, kind) => {
  const statements = (await identitiesOfRow(config, row)).map((identity) => db.prepare("DELETE FROM sanctions WHERE identity = ? AND kind = ?").bind(identity, kind));
  if (statements.length) await db.batch(statements);
};

// A new account: any sanction in force for its identities, onto its row.
export const applySanctions = async (db, config, row) => {
  if (!row) return row;
  const identities = await identitiesToMatch(config, row);
  if (!identities.length) return row;
  const { results } = await db.prepare(
    "SELECT identity, kind, until_at, reason FROM sanctions WHERE identity IN (SELECT value FROM json_each(?)) ORDER BY until_at DESC",
  ).bind(JSON.stringify(identities)).all();
  const now = nowSeconds();
  // The one identity nobody verified: an address typed into a password sign-up.
  const unverified = row.google_sub || !row.email ? "" : await identityOf(config, "email", String(row.email).toLowerCase());
  let out = row;
  let inherited = 0;
  const statements = [];
  for (const kind of ["ban", "mute"]) {
    const found = (results || []).find((entry) => entry.kind === kind && inForce(entry.until_at, now));
    if (!found) continue;
    const [untilColumn, reasonColumn] = COLUMNS[kind];
    statements.push(db.prepare(`UPDATE accounts SET ${untilColumn} = ?, ${reasonColumn} = ? WHERE id = ?`).bind(found.until_at, found.reason || null, row.id));
    out = { ...out, [untilColumn]: found.until_at, [reasonColumn]: found.reason || null };
    if (found.identity !== unverified) continue;
    inherited |= SANCTION_BIT[kind];
    statements.push(db.prepare(
      "INSERT INTO mod_actions (id, moderator_id, moderator_name, account_id, account_name, action, reason, detail, created_at) VALUES (?, 'server', 'The server', ?, ?, 'sanction-inherited', ?, ?, ?)",
    ).bind(newId("m"), row.id, row.display_name, found.reason || null, JSON.stringify({ kind, until: found.until_at, from: "an earlier account with this unverified email address" }), now));
  }
  if (inherited) {
    statements.push(db.prepare("UPDATE accounts SET sanction_inherited = ? WHERE id = ?").bind(inherited, row.id));
    out = { ...out, sanction_inherited: inherited };
  }
  if (statements.length) await db.batch(statements);
  return out;
};

export const pruneSanctions = (db, now = nowSeconds()) =>
  db.prepare("DELETE FROM sanctions WHERE until_at <= ? OR created_at < ?").bind(now, now - RETENTION_SECONDS);
