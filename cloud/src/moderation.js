/*! Open Historia — reports and moderation: what players report, what moderators may do, and the log of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Players report each other from a public lobby or a shared game: a reason
// from a closed list, a note, and (only if the reporter ticks it) the message
// they are reporting. What each moderator may do is the permissions an
// administrator granted them (permissions.js; the owner's account is the
// first administrator, by the server's settings: accounts.js adminByConfig):
// read the reports, warn, mute or ban from multiplayer (for a time or for
// good, always with a reason), stop an account publishing to the hub, reset
// an account's stats, rename an offensive display name, hide a profile, list
// and delete accounts, and grant permissions. Every action, every grant and
// every revocation among them, is a row of mod_actions that is never changed:
// the audit trail.
//
// Nothing here judges words. There is no list of bad words anywhere (the
// owner's rule): a person reads the report and decides.

import { SANCTION_BIT, freeNameLike, loadAccount, nameKeyOf, nameTaken, nowSeconds, requireDisplayName, sanctionView, settleAdmin } from "./accounts.js";
import { fail, json, readJson } from "./http.js";
import { pushBan, pushMute, pushUnban } from "./lobbyRoutes.js";
import { purgeAccountRows } from "./accountRoutes.js";
import { clearSanction, pruneSanctions, recordSanction } from "./sanctions.js";
import { writeProfileLogged } from "./stats.js";
import { PERMANENT, newId } from "./tokens.js";
import { ADMIN_GRANTED, PERMISSIONS, PRESETS, cleanPermissions, permissionsOf, requirePermission, roleFor } from "./permissions.js";
import { hubBlockView } from "./publish.js";

export const REPORT_CATEGORIES = Object.freeze([
  "harassment",
  "hate",
  "threats",
  "sexual-content",
  "cheating",
  "spam",
  "offensive-name",
  "other",
]);

const REPORTS_PER_DAY = 10;
const SAME_PERSON_EVERY_SECONDS = 3600;
const clean = (value, max) => String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, (char) => (char === "\n" ? "\n" : "")).trim().slice(0, max);

// POST /v1/reports { reported, category, note?, message?, room?: { id, name } }
export const fileReport = async (request, env, config, auth) => {
  const body = await readJson(request, 16 * 1024);
  const reported = String(body.reported ?? "");
  if (!/^a[0-9a-f]{24}$/.test(reported) || reported === auth.sub) fail(400, "bad-report", "Choose the player to report.");
  if (!REPORT_CATEGORIES.includes(body.category)) fail(400, "bad-report", "Choose a reason.");
  const db = env.DB;
  if (!(await loadAccount(db, reported))) fail(404, "no-player", "That player's account no longer exists.");
  const now = nowSeconds();
  const today = await db.prepare("SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ?").bind(auth.sub, now - 86_400).first();
  if (Number(today?.n || 0) >= REPORTS_PER_DAY) fail(429, "report-limit", "You have sent as many reports as you can today. Moderators will read them.");
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND reported_id = ? AND created_at > ?")
    .bind(auth.sub, reported, now - SAME_PERSON_EVERY_SECONDS).first();
  if (Number(recent?.n || 0) > 0) fail(429, "report-limit", "You already reported this player in the last hour.");
  const room = body.room && typeof body.room === "object" ? JSON.stringify({ id: clean(body.room.id, 64), name: clean(body.room.name, 80) }) : null;
  await db.prepare(
    "INSERT INTO reports (id, reporter_id, reported_id, room, category, note, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(newId("r"), auth.sub, reported, room, body.category, clean(body.note, 1000) || null, clean(body.message, 2000) || null, now).run();
  return json({ ok: true }, 201);
};

// --- Moderators -------------------------------------------------------------------------

// Every route checks its permission with the account read again from the
// database, and an administrator from the server's settings (permissions.js
// requirePermission): a permission taken away counts at once, not at the
// account's next renewal. Views every moderator shares (the log, finding a
// player) need any permission at all.
const requireStaff = (env, config, auth) => requirePermission(env, config, auth);

// GET /v1/mod/me: what this account may do, for the moderation page.
export const modMe = async (request, env, config, auth) => {
  const me = await requireStaff(env, config, auth);
  return json({ id: me.id, name: me.display_name, role: me.role, admin: me.role === "admin", permissions: me.permissions, all: PERMISSIONS, presets: PRESETS, adminGranted: [...ADMIN_GRANTED] });
};

const nameOf = async (db, id) => (await db.prepare("SELECT display_name FROM accounts WHERE id = ?").bind(id).first())?.display_name || "a deleted account";

export const listReports = async (request, env, config, auth, url) => {
  await requirePermission(env, config, auth, "reports.read");
  const status = ["open", "resolved", "dismissed"].includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "open";
  const { results } = await env.DB.prepare(
    `SELECT r.*, a.display_name AS reporter_name, b.display_name AS reported_name,
       (SELECT COUNT(*) FROM reports x WHERE x.reported_id = r.reported_id) AS reports_against
     FROM reports r LEFT JOIN accounts a ON a.id = r.reporter_id LEFT JOIN accounts b ON b.id = r.reported_id
     WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 100`,
  ).bind(status).all();
  return json({
    reports: (results || []).map((row) => ({
      id: row.id,
      reporter: { id: row.reporter_id, name: row.reporter_name || "a deleted account" },
      reported: { id: row.reported_id, name: row.reported_name || "a deleted account" },
      room: row.room ? JSON.parse(row.room) : null,
      category: row.category,
      note: row.note || "",
      message: row.message || "",
      status: row.status,
      createdAt: row.created_at,
      resolution: row.resolution || "",
      reportsAgainst: Number(row.reports_against || 0),
    })),
  });
};

export const logAction = (env, moderator, target, action, reason, detail = {}) => env.DB.prepare(
  "INSERT INTO mod_actions (id, moderator_id, moderator_name, account_id, account_name, action, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
).bind(newId("m"), moderator.id, moderator.display_name, target?.id || null, target?.display_name || null, action, reason || null, JSON.stringify(detail), nowSeconds()).run();

// POST /v1/mod/reports/:id { status: "resolved" | "dismissed", note }
export const closeReport = async (request, env, config, auth, id) => {
  const moderator = await requirePermission(env, config, auth, "reports.read");
  const body = await readJson(request);
  const status = body.status === "dismissed" ? "dismissed" : "resolved";
  const report = await env.DB.prepare("SELECT * FROM reports WHERE id = ?").bind(id).first();
  if (!report) fail(404, "no-report", "That report is gone.");
  const note = clean(body.note, 500);
  await env.DB.prepare("UPDATE reports SET status = ?, resolved_at = ?, resolved_by = ?, resolution = ? WHERE id = ?")
    .bind(status, nowSeconds(), moderator.id, note || null, id).run();
  await logAction(env, moderator, { id: report.reported_id, display_name: await nameOf(env.DB, report.reported_id) }, `report-${status}`, note, { report: id, category: report.category });
  return json({ ok: true });
};

const accountSummary = async (db, row) => {
  const stats = await db.prepare("SELECT turns, output_tokens, imports FROM stats WHERE account_id = ?").bind(row.id).first();
  const now = nowSeconds();
  return {
    id: row.id,
    name: row.display_name,
    role: row.role,
    permissions: permissionsOf(row),
    createdAt: row.created_at,
    listed: Boolean(row.listed),
    hidden: Boolean(row.hidden),
    provider: row.verifier ? "password" : "google",
    ban: sanctionView(row, "ban", now),
    mute: sanctionView(row, "mute", now),
    hubBlock: hubBlockView(row, now),
    warning: row.warning || "",
    stats: { turns: Number(stats?.turns || 0), outputTokens: Number(stats?.output_tokens || 0), imports: Number(stats?.imports || 0) },
  };
};

// GET /v1/mod/accounts?q=<the start of a name>
export const searchAccounts = async (request, env, config, auth, url) => {
  await requireStaff(env, config, auth);
  const q = nameKeyOf(url.searchParams.get("q") || "");
  if (!q) return json({ accounts: [] });
  const { results } = await env.DB.prepare("SELECT * FROM accounts WHERE name_key >= ? AND name_key < ? ORDER BY name_key LIMIT 20")
    .bind(q, `${q}￿`).all();
  return json({ accounts: await Promise.all((results || []).map((row) => accountSummary(env.DB, row))) });
};

// GET /v1/mod/admin/accounts?q=<the start of a name>&role=user|mod|admin&page=
// Every account, newest first, fifty a page: for administrators only. Never
// an email: the privacy policy shows an address to nobody but its owner.
const ACCOUNTS_PAGE = 50;
export const listAllAccounts = async (request, env, config, auth, url) => {
  await requirePermission(env, config, auth, "accounts.list");
  const where = [];
  const values = [];
  const q = nameKeyOf(url.searchParams.get("q") || "");
  if (q) {
    where.push("a.name_key >= ? AND a.name_key < ?");
    values.push(q, `${q}￿`);
  }
  const role = url.searchParams.get("role");
  if (["user", "mod", "admin"].includes(role)) {
    where.push("a.role = ?");
    values.push(role);
  }
  const page = Math.min(10_000, Math.max(1, Math.floor(Number(url.searchParams.get("page")) || 1)));
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accounts a ${filter}`).bind(...values).first();
  const { results } = await env.DB.prepare(
    `SELECT a.*, COALESCE(s.used_bytes, 0) AS used_bytes FROM accounts a LEFT JOIN sync_users s ON s.account_id = a.id
     ${filter} ORDER BY a.created_at DESC, a.id LIMIT ? OFFSET ?`,
  ).bind(...values, ACCOUNTS_PAGE + 1, (page - 1) * ACCOUNTS_PAGE).all();
  const rows = results || [];
  const now = nowSeconds();
  return json({
    accounts: rows.slice(0, ACCOUNTS_PAGE).map((row) => ({
      id: row.id,
      name: row.display_name,
      role: row.role,
      permissions: permissionsOf(row),
      createdAt: row.created_at,
      hidden: Boolean(row.hidden),
      ban: sanctionView(row, "ban", now),
      mute: sanctionView(row, "mute", now),
      warning: row.warning || "",
      storage: { used: Number(row.used_bytes || 0), quota: config.syncQuotaBytes },
    })),
    page,
    more: rows.length > ACCOUNTS_PAGE,
    total: Number(total?.n || 0),
  });
};

export const getModAccount = async (request, env, config, auth, id) => {
  await requireStaff(env, config, auth);
  const row = await loadAccount(env.DB, id);
  if (!row) fail(404, "no-player", "That account no longer exists.");
  const { results: actions } = await env.DB.prepare("SELECT * FROM mod_actions WHERE account_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50").bind(id).all();
  const { results: reports } = await env.DB.prepare("SELECT id, category, note, status, created_at FROM reports WHERE reported_id = ? ORDER BY created_at DESC LIMIT 50").bind(id).all();
  return json({ account: await accountSummary(env.DB, row), actions: (actions || []).map(actionOut), reports: reports || [] });
};

const actionOut = (row) => ({
  id: row.id,
  moderator: row.moderator_name,
  account: row.account_id ? { id: row.account_id, name: row.account_name } : null,
  action: row.action,
  reason: row.reason || "",
  detail: row.detail ? JSON.parse(row.detail) : {},
  at: row.created_at,
});

export const modLog = async (request, env, config, auth, url) => {
  await requireStaff(env, config, auth);
  const { results } = await env.DB.prepare("SELECT * FROM mod_actions ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .bind(Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 100))).all();
  return json({ actions: (results || []).map(actionOut) });
};

// A ban or mute a moderator gives or lifts is the account's own from then on,
// not one that came with its address (sanctions.js).
const OWN = (kind) => `sanction_inherited = sanction_inherited & ~${SANCTION_BIT[kind]}`;

// The permission each action needs.
const ACTION_PERMISSION = Object.freeze({
  warn: "sanctions.warn",
  mute: "sanctions.mute",
  unmute: "sanctions.mute",
  ban: "sanctions.ban",
  unban: "sanctions.ban",
  "block-publishing": "sanctions.mute",
  "unblock-publishing": "sanctions.mute",
  "reset-stats": "stats.reset",
  rename: "names.rename",
  "hide-profile": "profiles.hide",
  "unhide-profile": "profiles.hide",
  "set-permissions": "permissions.grant",
  "set-role": "permissions.grant",
  "delete-account": "accounts.delete",
});

// "forever", or a number of days from now.
const untilOf = (body) => {
  if (body.forever === true) return PERMANENT;
  const days = Number(body.days);
  if (!Number.isFinite(days) || days <= 0 || days > 3650) fail(400, "bad-duration", "Give a number of days, or choose for good.");
  return nowSeconds() + Math.round(days * 86_400);
};

export const needReason = (body) => {
  const reason = clean(body.reason, 300);
  if (reason.length < 3) fail(400, "need-reason", "Write the reason the player will be shown.");
  return reason;
};

// POST /v1/mod/actions { account, action, reason, days?, forever?, name?, role?, report? }
export const moderate = async (request, env, config, auth, ctx) => {
  const body = await readJson(request);
  const needed = ACTION_PERMISSION[body.action];
  if (!needed) fail(400, "bad-action", "Unknown action.");
  const moderator = await requirePermission(env, config, auth, needed);
  const db = env.DB;
  const stored = await loadAccount(db, String(body.account ?? ""));
  if (!stored) fail(404, "no-player", "That account no longer exists.");
  // The target as the settings make it: an administrator the settings no
  // longer name is one no more.
  const target = await settleAdmin(db, config, stored);
  if (target.role === "admin" && body.action !== "warn") fail(403, "admin", "Administrators are managed in the server's settings.");
  if (target.id === moderator.id && body.action !== "warn") fail(403, "self", "You cannot do that to your own account.");
  const targetPermissions = permissionsOf(target);
  // Whoever holds permissions acts on them only as an administrator, but for
  // a warning, and for the permissions themselves (below, with their own rule).
  if (targetPermissions.length && moderator.role !== "admin" && !["warn", "set-permissions", "set-role"].includes(body.action)) {
    fail(403, "moderator", "Only an administrator can act on someone who has moderation permissions.");
  }
  let reason = "";
  const detail = {};
  switch (body.action) {
    case "warn":
      reason = needReason(body);
      await db.prepare("UPDATE accounts SET warning = ?, warning_at = ? WHERE id = ?").bind(reason, nowSeconds(), target.id).run();
      break;
    case "mute": {
      reason = needReason(body);
      const until = untilOf(body);
      detail.until = until;
      await db.prepare(`UPDATE accounts SET mp_mute_until = ?, mp_mute_reason = ?, ${OWN("mute")} WHERE id = ?`).bind(until, reason, target.id).run();
      await recordSanction(db, config, target, "mute", until, reason);
      // Open sockets carry it now, and the account's public rooms go.
      await pushMute(env, { account: target.id, until });
      break;
    }
    case "unmute":
      reason = clean(body.reason, 300);
      await db.prepare(`UPDATE accounts SET mp_mute_until = NULL, mp_mute_reason = NULL, ${OWN("mute")} WHERE id = ?`).bind(target.id).run();
      await clearSanction(db, config, target, "mute");
      await pushMute(env, { account: target.id, until: 0 });
      break;
    case "ban": {
      reason = needReason(body);
      const until = untilOf(body);
      detail.until = until;
      await db.prepare(`UPDATE accounts SET mp_ban_until = ?, mp_ban_reason = ?, ${OWN("ban")} WHERE id = ?`).bind(until, reason, target.id).run();
      // Kept under the account's identities too, so deleting the account and
      // signing up again does not lift it (sanctions.js).
      await recordSanction(db, config, target, "ban", until, reason);
      // The lobby closes the account's sockets and takes its rooms down now,
      // not when its access token next turns.
      await pushBan(env, { account: target.id, until, reason });
      break;
    }
    case "unban":
      reason = clean(body.reason, 300);
      await db.prepare(`UPDATE accounts SET mp_ban_until = NULL, mp_ban_reason = NULL, ${OWN("ban")} WHERE id = ?`).bind(target.id).run();
      await clearSanction(db, config, target, "ban");
      await pushUnban(env, { account: target.id });
      break;
    case "reset-stats":
      reason = needReason(body);
      detail.before = await db.prepare("SELECT turns, output_tokens, imports FROM stats WHERE account_id = ?").bind(target.id).first();
      await db.prepare("UPDATE stats SET turns = 0, output_tokens = 0, updated_at = ? WHERE account_id = ?").bind(nowSeconds(), target.id).run();
      ctx?.waitUntil?.(writeProfileLogged(env, target.id, { now: true }));
      break;
    case "rename": {
      reason = needReason(body);
      const wanted = body.name ? requireDisplayName(body.name) : "";
      if (wanted && (await nameTaken(db, wanted, target.id))) fail(409, "name-taken", "That name is taken.");
      const name = wanted || (await freeNameLike(db, "Player"));
      detail.from = target.display_name;
      detail.to = name;
      await db.prepare("UPDATE accounts SET display_name = ?, name_key = ?, name_changed_at = ? WHERE id = ?").bind(name, nameKeyOf(name), nowSeconds(), target.id).run();
      ctx?.waitUntil?.(writeProfileLogged(env, target.id, { now: true }));
      break;
    }
    case "hide-profile":
    case "unhide-profile":
      reason = body.action === "hide-profile" ? needReason(body) : clean(body.reason, 300);
      await db.prepare("UPDATE accounts SET hidden = ? WHERE id = ?").bind(body.action === "hide-profile" ? 1 : 0, target.id).run();
      ctx?.waitUntil?.(writeProfileLogged(env, target.id, { now: true }));
      break;
    case "set-role":
    case "set-permissions": {
      // "set-role" is the older form: moderator is the moderator preset, user none.
      let wanted;
      if (body.action === "set-role") {
        if (!["user", "mod"].includes(body.role)) fail(400, "bad-role", "A role is user or moderator.");
        wanted = body.role === "mod" ? [...PRESETS.moderator] : [];
      } else {
        if (!Array.isArray(body.permissions)) fail(400, "bad-permissions", "Choose the permissions.");
        wanted = cleanPermissions(body.permissions);
      }
      const added = wanted.filter((name) => !targetPermissions.includes(name));
      const removed = targetPermissions.filter((name) => !wanted.includes(name));
      if (moderator.role !== "admin") {
        // Only an administrator grants the right to grant, changes a granter's
        // permissions, or gives what they do not hold themselves.
        if (targetPermissions.some((name) => ADMIN_GRANTED.has(name))) fail(403, "granter", "Only an administrator can change the permissions of someone who grants them.");
        const changed = [...added, ...removed];
        if (changed.some((name) => ADMIN_GRANTED.has(name))) fail(403, "admin-granted", "Only an administrator can grant that.");
        if (changed.some((name) => !moderator.permissions.includes(name))) fail(403, "not-held", "You can only grant or take away permissions you have yourself.");
      }
      reason = clean(body.reason, 300);
      detail.from = targetPermissions;
      detail.to = wanted;
      detail.added = added;
      detail.removed = removed;
      if (!added.length && !removed.length) return json({ ok: true, changed: false, account: await accountSummary(db, target) });
      await db.prepare("UPDATE accounts SET permissions = ?, role = ? WHERE id = ?").bind(wanted.join(","), roleFor(target, wanted), target.id).run();
      body.action = "set-permissions";
      break;
    }
    case "block-publishing": {
      reason = needReason(body);
      const until = untilOf(body);
      detail.until = until;
      await db.prepare("UPDATE accounts SET hub_block_until = ?, hub_block_reason = ? WHERE id = ?").bind(until, reason, target.id).run();
      break;
    }
    case "unblock-publishing":
      reason = clean(body.reason, 300);
      await db.prepare("UPDATE accounts SET hub_block_until = NULL, hub_block_reason = NULL WHERE id = ?").bind(target.id).run();
      break;
    case "delete-account": {
      // An administrator's, for an account that breaks the rules: the same
      // deletion the player's own Delete account makes (accountRoutes.js),
      // so the account, its sessions, its sync index and packs, its numbers
      // and its profile all go. Its bans and mutes stay under its identities
      // (sanctions.js), so deleting it lifts nothing. The name typed again
      // is the confirmation; the log keeps the name it had.
      reason = needReason(body);
      if (String(body.confirm ?? "").trim() !== target.display_name) fail(400, "confirm", "Type the player's name exactly to confirm.");
      detail.storage = Number((await db.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(target.id).first())?.used_bytes || 0);
      await logAction(env, moderator, target, "delete-account", reason, detail);
      await purgeAccountRows(env, target.id);
      return json({ ok: true, deleted: true });
    }
    default:
      fail(400, "bad-action", "Unknown action.");
  }
  if (body.report) detail.report = clean(body.report, 40);
  await logAction(env, moderator, target, body.action, reason, detail);
  return json({ ok: true, account: await accountSummary(db, await loadAccount(db, target.id)) });
};

// Reports and the moderation log are kept a while for safety, then deleted
// (the privacy policy says how long): reports 12 months, the log 24.
export const pruneModeration = async (env, now = nowSeconds()) => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reports WHERE created_at < ?").bind(now - 365 * 86_400),
    env.DB.prepare("DELETE FROM mod_actions WHERE created_at < ?").bind(now - 730 * 86_400),
    pruneSanctions(env.DB, now),
  ]);
};
