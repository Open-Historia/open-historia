/*! Open Historia — reports and moderation: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/moderation.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { PERMANENT, verifyJwt } from "../src/tokens.js";
import { SECRET, fakeEnv } from "./fakeCloud.js";
import { asRole, call, makeAccount } from "./helpers.js";

const setup = async (overrides = {}) => {
  const env = fakeEnv(overrides);
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const mod = await makeAccount(env, { email: "mod@example.test", name: "Mira", fill: 17 });
  await asRole(env, mod.id, "mod");
  return { env, ada, bo, mod };
};

test("a report needs a known player and a reason from the list, and is rate limited", async () => {
  const { env, ada, bo } = await setup();
  assert.equal((await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: bo.id, category: "rudeness" } })).status, 400);
  assert.equal((await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: ada.id, category: "spam" } })).status, 400, "not yourself");
  const filed = await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: bo.id, category: "harassment", note: "kept insulting", message: "you are bad", room: { id: "r1", name: "Baltic" } } });
  assert.equal(filed.status, 201);
  const again = await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: bo.id, category: "spam" } });
  assert.equal(again.status, 429, "one report of the same player an hour");
  // Ten a day in all.
  for (let index = 0; index < 9; index += 1) {
    const other = await makeAccount(env, { email: `p${index}@example.test`, name: `Player ${index}`, fill: 30 + index });
    assert.equal((await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: other.id, category: "spam" } })).status, 201);
  }
  const extra = await makeAccount(env, { email: "late@example.test", name: "Late", fill: 60 });
  assert.equal((await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: extra.id, category: "spam" } })).status, 429);
});

test("only moderators read reports and act; every action is in the log", async () => {
  const { env, ada, bo, mod } = await setup();
  await call(env, "POST", "/v1/reports", { token: ada.token, body: { reported: bo.id, category: "offensive-name", note: "look at it" } });
  assert.equal((await call(env, "GET", "/v1/mod/reports", { token: ada.token })).status, 403);
  const list = await call(env, "GET", "/v1/mod/reports", { token: mod.token });
  assert.equal(list.data.reports.length, 1);
  assert.equal(list.data.reports[0].reported.name, "Bob");
  assert.equal(list.data.reports[0].reporter.name, "Ada");
  const rename = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "rename", reason: "Offensive name", report: list.data.reports[0].id } });
  assert.equal(rename.status, 200);
  assert.match(rename.data.account.name, /^Player/);
  await call(env, "POST", `/v1/mod/reports/${list.data.reports[0].id}`, { token: mod.token, body: { status: "resolved", note: "renamed" } });
  assert.equal((await call(env, "GET", "/v1/mod/reports", { token: mod.token })).data.reports.length, 0);
  const warn = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "warn", reason: "Keep it civil." } });
  assert.equal(warn.status, 200);
  const account = await call(env, "GET", "/v1/account", { token: bo.token });
  assert.equal(account.data.account.warning.text, "Keep it civil.");
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "warn", reason: "" } })).status, 400, "a reason is required");
  const log = await call(env, "GET", "/v1/mod/log", { token: mod.token });
  assert.deepEqual(log.data.actions.map((entry) => entry.action), ["warn", "report-resolved", "rename"]);
  assert.ok(log.data.actions.every((entry) => entry.moderator === "Mira"));
});

test("a ban is pushed to the lobby at once, rides in the next token, and is shown with its reason", async () => {
  const { env, bo, mod } = await setup({ OH_APPEAL_CONTACT: "appeals@example.test" });
  const ban = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "ban", reason: "Griefing lobbies", days: 7 } });
  assert.equal(ban.status, 200);
  assert.ok(ban.data.account.ban);
  assert.deepEqual(env.LOBBY.calls.map((entry) => entry.path), ["/internal/ban"]);
  assert.equal(env.LOBBY.calls[0].body.account, bo.id);
  assert.equal(env.LOBBY.calls[0].body.reason, "Griefing lobbies");
  const refreshed = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: bo.refresh } });
  const claims = await verifyJwt(SECRET, refreshed.data.access);
  assert.ok(claims.mb > Date.now() / 1000 + 6 * 86_400);
  assert.equal(claims.mbr, "Griefing lobbies");
  assert.equal(refreshed.data.account.ban.reason, "Griefing lobbies");
  assert.equal(refreshed.data.account.ban.appeal, "appeals@example.test");
  const forGood = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "ban", reason: "Again", forever: true } });
  assert.equal(forGood.data.account.ban.until, PERMANENT);
  assert.equal(forGood.data.account.ban.forGood, true);
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "unban", reason: "Appeal accepted" } });
  assert.deepEqual(env.LOBBY.calls.map((entry) => entry.path), ["/internal/ban", "/internal/ban", "/internal/unban"]);
});

test("reset stats, hide a profile; only an admin names moderators; admins come from the config", async () => {
  const { env: base, ada, bo, mod } = await setup({ OH_ADMIN_EMAILS: "boss@example.test" });
  let env = base;
  await call(env, "POST", "/v1/stats", { token: bo.token, body: { turns: 12, outputTokens: 99 } });
  const reset = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "reset-stats", reason: "Impossible numbers" } });
  assert.deepEqual(reset.data.account.stats, { turns: 0, outputTokens: 0, imports: 0 });
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "hide-profile", reason: "Offensive" } });
  assert.equal((await call(env, "GET", `/v1/profiles/${bo.id}?v=99`)).status, 404);
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: ada.id, action: "set-role", role: "mod" } })).status, 403);
  const signedUp = await makeAccount(env, { email: "boss@example.test", name: "Boss", fill: 80 });
  assert.equal((await verifyJwt(SECRET, signedUp.token)).role, "user", "a password account's email, never verified, makes nobody administrator");
  // Named by account id in the settings after signing up: administrator from the next renewal.
  env = { ...base, OH_ADMIN_ACCOUNTS: signedUp.id };
  const renewed = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: signedUp.refresh } });
  const boss = { id: signedUp.id, token: renewed.data.access };
  const claims = await verifyJwt(SECRET, boss.token);
  assert.equal(claims.role, "admin", "the configured account is an administrator");
  const promote = await call(env, "POST", "/v1/mod/actions", { token: boss.token, body: { account: ada.id, action: "set-role", role: "mod" } });
  assert.equal(promote.status, 200);
  assert.equal((await call(env, "GET", "/v1/mod/reports", { token: ada.token })).status, 200, "a role given counts at once");
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: boss.id, action: "ban", reason: "no", days: 1 } })).status, 403, "administrators are not moderated");
});

test("the moderation page is served with a strict policy and needs no data to load", async () => {
  const { env } = await setup();
  const page = await call(env, "GET", "/mod");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("Content-Security-Policy"), /connect-src 'self'/);
  assert.match(page.data, /Open Historia moderation/);
  assert.ok(!page.data.includes("${"), "no template text left in the page");
});

test("M10: the moderation page says a report's attached message is the reporter's quote, not verified", async () => {
  const env = fakeEnv();
  const page = await call(env, "GET", "/mod");
  assert.match(page.data, /Quoted by the reporter \(not verified\)/);
  assert.doesNotMatch(page.data, /The message they attached:/);
});
