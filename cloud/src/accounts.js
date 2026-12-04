/*! Open Historia — accounts in the cloud: names, sessions, what a player is shown of their own account © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The rows behind an account and the few rules about them:
//   - A display name is the player's public name (leaderboard, profile,
//     lobbies). 3 to 24 characters of any script: letters, marks, digits,
//     spaces and _ - . ' only, with at least one letter or digit, unique
//     whatever its case or Unicode form. What a name SAYS is not judged here:
//     there is no word list (the owner's rule, no keywording anywhere); an
//     offensive name is renamed by a moderator (moderation.js).
//   - An email is never shown to anyone but its owner.
//   - Sessions: one row per signed-in device, holding only a SHA-256 of its
//     refresh token. tokens.js says how they turn.

import { HttpError, fail } from "./http.js";
import { PERMANENT, inForce, newId, randomToken, sha256Hex, signJwt } from "./tokens.js";

export const nowSeconds = () => Math.floor(Date.now() / 1000);

// --- Display names -------------------------------------------------------------

export const NAME_MIN = 3;
export const NAME_MAX = 24;
// Letters, marks, digits, spaces and four marks of punctuation. Control and
// format characters (bidi overrides, zero-width joiners) are what let one name
// pass for another, so none is allowed.
const NAME_CHARS = /^[\p{L}\p{M}\p{N} _.'-]+$/u;
const HAS_WORD = /[\p{L}\p{N}]/u;

export const cleanDisplayName = (raw) => String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();

// Why a name cannot be used, or "" when it can (uniqueness aside).
export const displayNameProblem = (raw) => {
  const name = cleanDisplayName(raw);
  const length = [...name].length;
  if (length < NAME_MIN) return `A name has at least ${NAME_MIN} characters.`;
  if (length > NAME_MAX) return `A name has at most ${NAME_MAX} characters.`;
  if (!NAME_CHARS.test(name)) return "A name can have letters, numbers, spaces and _ - . ' only.";
  if (!HAS_WORD.test(name)) return "A name needs at least one letter or number.";
  return "";
};

export const nameKeyOf = (raw) => cleanDisplayName(raw).toLowerCase().normalize("NFKC");

export const requireDisplayName = (raw) => {
  const problem = displayNameProblem(raw);
  if (problem) fail(400, "bad-name", problem);
  return cleanDisplayName(raw);
};

export const nameTaken = async (db, name, exceptId = "") => {
  const row = await db.prepare("SELECT id FROM accounts WHERE name_key = ?").bind(nameKeyOf(name)).first();
  return Boolean(row && row.id !== exceptId);
};

// A free name close to `wanted` (a Google name, or one a moderator replaced):
// the name itself, then "name 2", "name 3"…, then "Player 1234".
export const freeNameLike = async (db, wanted) => {
  let base = cleanDisplayName(wanted);
  if (displayNameProblem(base)) base = base.replace(/[^\p{L}\p{M}\p{N} _.'-]/gu, "").trim();
  if (displayNameProblem(base)) base = "Player";
  base = [...base].slice(0, NAME_MAX - 3).join("");
  for (let attempt = 1; attempt < 40; attempt += 1) {
    const candidate = attempt === 1 ? base : `${base} ${attempt}`;
    if (!displayNameProblem(candidate) && !(await nameTaken(db, candidate))) return candidate;
  }
  for (;;) {
    const candidate = `Player ${Math.floor(1000 + Math.random() * 9_000_000)}`;
    if (!(await nameTaken(db, candidate))) return candidate;
  }
};

// --- Emails ----------------------------------------------------------------------

export const cleanEmail = (raw) => String(raw ?? "").trim().toLowerCase();
export const requireEmail = (raw) => {
  const email = cleanEmail(raw);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "bad-email", "That is not an email address.");
  return email;
};

// --- What the player sees of their own account -----------------------------------

export const accountView = (row, config, extra = {}) => {
  const now = nowSeconds();
  return {
    id: row.id,
    // A Google account whose address a password sign-up had claimed keeps
    // its address in google_email (auth.js googleSignIn).
    email: row.email || row.google_email || "",
    emailVerified: Boolean(row.email_verified),
    displayName: row.display_name,
    provider: row.verifier ? "password" : "google",
    role: row.role,
    listed: Boolean(row.listed),
    hidden: Boolean(row.hidden),
    createdAt: row.created_at,
    vault: { exists: Boolean(row.vault_recovery), passphrase: Boolean(row.vault_passphrase) },
    ban: inForce(row.mp_ban_until, now)
      ? { until: Number(row.mp_ban_until), forGood: Number(row.mp_ban_until) >= PERMANENT, reason: row.mp_ban_reason || "", appeal: config.appealContact }
      : null,
    mute: inForce(row.mp_mute_until, now)
      ? { until: Number(row.mp_mute_until), forGood: Number(row.mp_mute_until) >= PERMANENT, reason: row.mp_mute_reason || "" }
      : null,
    warning: row.warning ? { text: row.warning, at: row.warning_at } : null,
    ...extra,
  };
};

export const loadAccount = (db, id) => db.prepare("SELECT * FROM accounts WHERE id = ?").bind(id).first();
export const requireAccount = async (db, id) => {
  const row = await loadAccount(db, id);
  if (!row) throw new HttpError(401, "deleted", "This account no longer exists.");
  return row;
};

// Who is an administrator is the server's settings' call, never the
// account's: an account id in OH_ADMIN_ACCOUNTS (set after the owner signed
// up), or a Google identity whose Google-verified email is in OH_ADMIN_EMAILS.
// A password account's email is never enough: nobody checked that its
// owner holds that address (there is no email sender), so whoever signed up
// first with it would be administrator. Settled at every sign-in and renewal,
// both ways: an administrator the settings stop naming is one no more.
export const adminByConfig = (row, config) =>
  config.adminAccounts.has(row.id)
  || Boolean(row.google_sub && row.google_email && config.adminEmails.has(String(row.google_email).toLowerCase()));

export const settleAdmin = async (db, config, row) => {
  const admin = adminByConfig(row, config);
  if (admin === (row.role === "admin")) return row;
  const role = admin ? "admin" : "user";
  await db.prepare("UPDATE accounts SET role = ? WHERE id = ?").bind(role, row.id).run();
  return { ...row, role };
};

// Whether an access token's session still stands (and so its account): a
// device signed out, revoked, or signed out by a password change or a
// recovery, and a deleted account, lose access at once, not when their access
// token runs out. One read by primary key per signed-in request.
export const sessionStands = async (db, claims) => {
  if (typeof claims?.sid !== "string" || !claims.sid) return false;
  const row = await db.prepare("SELECT 1 AS ok FROM sessions WHERE id = ? AND account_id = ?").bind(claims.sid, claims.sub).first();
  return Boolean(row);
};

// --- Tokens and sessions -----------------------------------------------------------

export const accessClaims = (row, config, sessionId) => {
  const now = nowSeconds();
  return {
    sub: row.id,
    name: row.display_name,
    role: row.role,
    tv: row.token_version,
    sid: sessionId,
    // A verified identity: Google's, or an email proved by a sender.
    ...(row.google_sub || row.email_verified ? { vi: 1 } : {}),
    iat: now,
    exp: now + config.accessTtlSeconds,
    ...(inForce(row.mp_ban_until, now) ? { mb: Number(row.mp_ban_until), mbr: String(row.mp_ban_reason || "").slice(0, 300) } : {}),
    ...(inForce(row.mp_mute_until, now) ? { mm: Number(row.mp_mute_until) } : {}),
  };
};

const cleanDevice = (device) => String(device ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 60) || "A device";

// A new session for a device: its refresh token (returned once) and an access token.
export const openSession = async (env, config, row, device) => {
  const refresh = randomToken(32);
  const id = newId("s");
  const now = nowSeconds();
  await env.DB.prepare(
    "INSERT INTO sessions (id, account_id, token_hash, device, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, row.id, await sha256Hex(refresh), cleanDevice(device), now, now, now + config.refreshTtlSeconds).run();
  return issueTokens(config, row, id, refresh);
};

export const issueTokens = async (config, row, sessionId, refresh) => {
  const claims = accessClaims(row, config, sessionId);
  return {
    access: await signJwt(config.sessionSecret, claims),
    accessExp: claims.exp,
    ...(refresh ? { refresh } : {}),
    account: accountView(row, config),
  };
};

// A refresh answer lost on the way (a phone network) makes the device ask
// again with the token it still has, which the server has just replaced. For
// this long after the renewal, that is a retry and is answered with a fresh
// token; later, a replaced token presented again was copied.
export const RENEW_GRACE_SECONDS = 60;

// The next refresh token for a session. A token presented again after it was
// replaced (past the grace) was copied: the session is ended, and both copies
// stop working.
export const rotateSession = async (env, config, refresh) => {
  if (typeof refresh !== "string" || refresh.length < 20 || refresh.length > 200) fail(401, "bad-refresh", "Sign in again.");
  const hash = await sha256Hex(refresh);
  const db = env.DB;
  let session = await db.prepare("SELECT * FROM sessions WHERE token_hash = ?").bind(hash).first();
  const now = nowSeconds();
  // The token it replaced: within the grace a retry, else a copy.
  let presented = hash;
  if (!session) {
    const replaced = await db.prepare("SELECT * FROM sessions WHERE prev_hash = ?").bind(hash).first();
    if (replaced && now - Number(replaced.last_used_at) <= RENEW_GRACE_SECONDS && replaced.expires_at > now) {
      session = replaced;
      presented = replaced.token_hash;
    } else {
      if (replaced) await db.prepare("DELETE FROM sessions WHERE id = ?").bind(replaced.id).run();
      fail(401, "bad-refresh", "Your session ended. Sign in again.");
    }
  }
  if (session.expires_at <= now) {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
    fail(401, "bad-refresh", "Your session ended. Sign in again.");
  }
  let row = await loadAccount(db, session.account_id);
  if (!row) {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
    fail(401, "deleted", "This account no longer exists.");
  }
  row = await settleAdmin(db, config, row);
  const next = randomToken(32);
  // Only the row still holding the token it was read with moves: two
  // renewals racing with one token cannot both succeed. A retry within the
  // grace keeps the replaced token as the one that marks a copy.
  const previous = presented === hash ? hash : session.prev_hash;
  const moved = await db.prepare(
    "UPDATE sessions SET token_hash = ?, prev_hash = ?, last_used_at = ?, expires_at = ? WHERE id = ? AND token_hash = ?",
  ).bind(await sha256Hex(next), previous, now, now + config.refreshTtlSeconds, session.id, presented).run();
  if (!moved?.meta?.changes) fail(401, "bad-refresh", "Your session ended. Sign in again.");
  return issueTokens(config, row, session.id, next);
};

export const closeSessionByToken = async (env, refresh) => {
  if (typeof refresh !== "string" || !refresh) return;
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(refresh)).run();
};

// Every session but `keepId` (a password changed, a recovery): signed out everywhere else.
export const closeOtherSessions = async (env, accountId, keepId = "") => {
  await env.DB.prepare("DELETE FROM sessions WHERE account_id = ? AND id != ?").bind(accountId, keepId).run();
};
