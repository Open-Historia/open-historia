/*! Open Historia — the account's own settings: name, leaderboard switch, devices, deletion © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Everything here acts on the signed-in account only (auth.sub from a checked
// access token). Deleting an account deletes what the server holds of it at
// once in D1 (the account, its sessions, its sync index, stats, profile and
// claims), and its encrypted chunks in R2 within the hour (purge_queue, the
// cron), since an account can hold more objects than one request may delete.

import { accountView, nameKeyOf, nameTaken, nowSeconds, requireAccount, requireDisplayName } from "./accounts.js";
import { limitAttempts } from "./auth.js";
import { fail, json, readJson } from "./http.js";
import { writeProfileLogged } from "./stats.js";
import { decodeKey, sameText, verifierOf } from "./tokens.js";

const RENAME_EVERY_SECONDS = 24 * 3600;
const FRESH_SIGN_IN_SECONDS = 5 * 60;

const usage = async (db, accountId, config) => {
  const sync = await db.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(accountId).first();
  return { sync: { used: Number(sync?.used_bytes || 0), quota: config.syncQuotaBytes } };
};

export const getAccount = async (request, env, config, auth) => {
  const row = await requireAccount(env.DB, auth.sub);
  return json({ account: accountView(row, config, await usage(env.DB, row.id, config)) });
};

// PATCH /v1/account { displayName?, listed? }
export const patchAccount = async (request, env, config, auth, ctx) => {
  const body = await readJson(request);
  let row = await requireAccount(env.DB, auth.sub);
  const now = nowSeconds();
  if (body.displayName !== undefined) {
    const name = requireDisplayName(body.displayName);
    if (name !== row.display_name) {
      if (row.name_changed_at && now - row.name_changed_at < RENAME_EVERY_SECONDS && nameKeyOf(name) !== row.name_key) {
        fail(429, "rename-later", "You can change your name once a day.");
      }
      if (await nameTaken(env.DB, name, row.id)) fail(409, "name-taken", "That name is taken. Pick another.");
      await env.DB.prepare("UPDATE accounts SET display_name = ?, name_key = ?, name_changed_at = ? WHERE id = ?")
        .bind(name, nameKeyOf(name), now, row.id).run();
    }
  }
  if (body.listed !== undefined) {
    if (typeof body.listed !== "boolean") fail(400, "bad-listed", "listed is true or false.");
    await env.DB.prepare("UPDATE accounts SET listed = ? WHERE id = ?").bind(body.listed ? 1 : 0, row.id).run();
  }
  row = await requireAccount(env.DB, row.id);
  // The public profile follows at once (its name, or that it is unlisted);
  // the leaderboard at its next hourly making.
  ctx?.waitUntil?.(writeProfileLogged(env, row.id));
  return json({ account: accountView(row, config, await usage(env.DB, row.id, config)) });
};

export const clearWarning = async (request, env, config, auth) => {
  await env.DB.prepare("UPDATE accounts SET warning = NULL, warning_at = NULL WHERE id = ?").bind(auth.sub).run();
  return json({ account: accountView(await requireAccount(env.DB, auth.sub), config) });
};

export const listDevices = async (request, env, config, auth) => {
  const { results } = await env.DB.prepare(
    "SELECT id, device, created_at, last_used_at FROM sessions WHERE account_id = ? ORDER BY last_used_at DESC LIMIT 50",
  ).bind(auth.sub).all();
  return json({
    devices: (results || []).map((row) => ({
      id: row.id,
      label: row.device,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      current: row.id === auth.sid,
    })),
  });
};

export const revokeDevice = async (request, env, config, auth, id) => {
  await env.DB.prepare("DELETE FROM sessions WHERE id = ? AND account_id = ?").bind(id, auth.sub).run();
  return json({ ok: true });
};

// DELETE /v1/account { confirm: "delete", authKey? }: a password account proves its password.
export const deleteAccount = async (request, env, config, auth) => {
  const body = await readJson(request);
  if (body.confirm !== "delete") fail(400, "confirm", "Confirm the deletion.");
  await limitAttempts(env, `delete:${auth.sub}`);
  const row = await requireAccount(env.DB, auth.sub);
  if (row.verifier) {
    if (!decodeKey(body.authKey, 32)) fail(401, "wrong-password", "Your password is not right.");
    const presented = await verifierOf(config.pepper, "auth", body.authKey);
    if (!sameText(row.verifier, presented)) fail(401, "wrong-password", "Your password is not right.");
  } else {
    // A Google account has no password to prove: it proves a fresh sign-in
    // instead, so a stolen access token alone cannot delete it.
    const session = await env.DB.prepare("SELECT created_at FROM sessions WHERE id = ? AND account_id = ?").bind(String(auth.sid ?? ""), row.id).first();
    if (!session || nowSeconds() - Number(session.created_at) > FRESH_SIGN_IN_SECONDS) {
      fail(403, "sign-in-again", "Sign out, sign in with Google again, then delete the account within five minutes.");
    }
  }
  await purgeAccountRows(env, row.id);
  return json({ ok: true });
};

// Every row of the account. Reports it filed go with it; reports about it and
// the moderation log stay for their retention time (the privacy policy).
export const purgeAccountRows = async (env, id) => {
  const db = env.DB;
  const statements = [
    "DELETE FROM sessions WHERE account_id = ?",
    "DELETE FROM resets WHERE account_id = ?",
    "DELETE FROM sync_items WHERE account_id = ?",
    "DELETE FROM sync_users WHERE account_id = ?",
    "DELETE FROM stats WHERE account_id = ?",
    "DELETE FROM profiles WHERE account_id = ?",
    "DELETE FROM hub_claims WHERE account_id = ?",
    // Its posts stay on the hub (they were released under CC BY 4.0, with its
    // name as their credit); the link from them to the account goes.
    "DELETE FROM hub_posts WHERE account_id = ?",
    "UPDATE hub_files SET account_id = NULL WHERE account_id = ?",
    "DELETE FROM reports WHERE reporter_id = ?",
    "DELETE FROM accounts WHERE id = ?",
  ].map((sql) => db.prepare(sql).bind(id));
  statements.push(db.prepare("INSERT OR REPLACE INTO purge_queue (account_id, queued_at) VALUES (?, ?)").bind(id, nowSeconds()));
  await db.batch(statements);
  await env.BLOBS?.delete?.(`public/profiles/${id}.json`);
};
