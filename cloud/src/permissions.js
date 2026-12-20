/*! Open Historia — what an account may do on the server: named permissions, granted by an administrator © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The owner, 2026-12-12: "make specific perms be grantable to people". Every
// tool of the moderation page and the hub's post controls is one permission,
// granted per account (accounts.permissions, a comma-separated list), and the
// server checks the permission itself at every call, the account read again
// from the database: a permission taken away counts at once.
//
// Two presets fill the boxes in one click: "moderator" (what moderators could
// do before permissions existed) and "administrator" (everything). An
// administrator is still made only by the server's settings
// (accounts.js adminByConfig) and holds every permission by that alone:
// nobody can grant administrator, to themselves or anyone. Granting
// permissions is a permission too (permissions.grant), which only an
// administrator may grant or take away; whoever holds it may grant only the
// permissions they hold themselves, never change their own, and never change
// an administrator's or another granter's.

import { loadAccount, settleAdmin } from "./accounts.js";
import { fail } from "./http.js";

// In the order the moderation page lists them.
export const PERMISSIONS = Object.freeze([
  "reports.read",
  "sanctions.warn",
  "sanctions.mute",
  "sanctions.ban",
  "stats.reset",
  "names.rename",
  "profiles.hide",
  "hub.review",
  "hub.pin",
  "hub.labels",
  "hub.takedown",
  "hub.lock",
  "accounts.list",
  "accounts.delete",
  "permissions.grant",
]);
const KNOWN = new Set(PERMISSIONS);

export const PRESETS = Object.freeze({
  moderator: Object.freeze(["reports.read", "sanctions.warn", "sanctions.mute", "sanctions.ban", "stats.reset", "names.rename", "profiles.hide", "hub.review"]),
  administrator: PERMISSIONS,
});

// Only an administrator grants or takes away the right to grant.
export const ADMIN_GRANTED = new Set(["permissions.grant"]);

// A stored or sent list, as the known permissions it names, in their order.
export const cleanPermissions = (raw) => {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  const wanted = new Set(list.map((entry) => String(entry ?? "").trim()).filter((entry) => KNOWN.has(entry)));
  return PERMISSIONS.filter((name) => wanted.has(name));
};

// What an account row may do: everything for an administrator (by the
// settings, settled before this is asked), else what was granted.
export const permissionsOf = (row) => (row?.role === "admin" ? [...PERMISSIONS] : cleanPermissions(row?.permissions));

// The role a row's permissions make: kept in accounts.role (and the access
// token) for what reads it, and for the moderation page's filters.
export const roleFor = (row, permissions) => (row?.role === "admin" ? "admin" : permissions.length ? "mod" : "user");

// The account, read again (an administrator settled from the settings), with
// its permissions; refused unless it holds every one of `needed` (or, with
// `any`, at least one; with no permission named, any at all: the staff's
// shared views, such as the log).
export const requirePermission = async (env, config, auth, needed = [], { any = false } = {}) => {
  const stored = await loadAccount(env.DB, auth.sub);
  const row = stored ? await settleAdmin(env.DB, config, stored) : null;
  const held = permissionsOf(row);
  const wanted = Array.isArray(needed) ? needed : [needed];
  const ok = row && held.length > 0 && (!wanted.length || (any ? wanted.some((name) => held.includes(name)) : wanted.every((name) => held.includes(name))));
  if (!ok) fail(403, "not-permitted", "Your account may not do that.");
  return { ...row, permissions: held };
};
