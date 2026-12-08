/*! Open Historia — sessions, sanctions, profiles and moderators after the second review: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/roundTwo.test.js
// review-2026-12-07/accounts.md M1, M2, M3, I5, the rest of M7, N4 and N6.
import assert from "node:assert/strict";
import { test } from "node:test";
import { googleSignIn } from "../src/auth.js";
import { readConfig } from "../src/config.js";
import { __resetGoogleKeys } from "../src/google.js";
import { runScheduled } from "../src/index.js";
import { __clearPublicMemory } from "../src/stats.js";
import { fakeEnv } from "./fakeCloud.js";
import { GOOGLE, VERIFIER, fakeGoogle, googleRequest } from "./googleHelpers.js";
import { asRole, call, makeAccount } from "./helpers.js";
import { hostRoom, offerPayload, signal, startLobby } from "./lobbyHelpers.js";

const renew = (env, refresh) => call(env, "POST", "/v1/auth/refresh", { body: { refresh } });
const sessions = (env) => env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n;

// --- M1 -----------------------------------------------------------------------------------

test("M1: a copied refresh token used inside the renewal grace ends the session for both as soon as the owner renews", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const owner = await renew(env, ada.refresh);
  assert.equal(owner.status, 200);
  // Someone holds a copy of the token the owner just replaced, and presents it within the minute.
  const thief = await renew(env, ada.refresh);
  assert.equal(thief.status, 200, "inside the grace it cannot be told from a lost answer");
  // The owner's device renews with the token it was given: two parties hold tokens of one session.
  const next = await renew(env, owner.data.refresh);
  assert.equal(next.status, 401);
  assert.equal(sessions(env), 0, "the session is ended");
  assert.equal((await call(env, "GET", "/v1/account", { token: thief.data.access })).status, 401);
  assert.equal((await renew(env, thief.data.refresh)).status, 401);
});

test("M1: a lost answer still renews, twice over, and an honest device is never signed out by it", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  // The answer to the first renewal is lost; so is the answer to the retry.
  assert.equal((await renew(env, ada.refresh)).status, 200);
  assert.equal((await renew(env, ada.refresh)).status, 200);
  const third = await renew(env, ada.refresh);
  assert.equal(third.status, 200);
  const later = await renew(env, third.data.refresh);
  assert.equal(later.status, 200);
  assert.equal(sessions(env), 1);
});

// --- M2 -----------------------------------------------------------------------------------

test("M2: a ban that came with an unverified address says so to the player and the moderator, and lifting it clears that", async () => {
  const env = fakeEnv();
  const mod = await makeAccount(env, { email: "mod@example.test", name: "Mira", fill: 40 });
  await asRole(env, mod.id, "mod");
  const squatter = await makeAccount(env, { email: "victim@example.org", name: "Squatter", fill: 3 });
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: squatter.id, action: "ban", reason: "Abuse", forever: true } });
  assert.equal((await call(env, "DELETE", "/v1/account", { token: squatter.token, body: { confirm: "delete", authKey: squatter.authKey } })).status, 200);
  // The address's owner signs up later.
  const owner = await makeAccount(env, { email: "victim@example.org", name: "Vera", fill: 5 });
  const view = (await call(env, "GET", "/v1/account", { token: owner.token })).data.account;
  assert.equal(view.ban?.reason, "Abuse");
  assert.equal(view.ban?.inherited, true, "the player is told it came with the address");
  const seen = await call(env, "GET", `/v1/mod/accounts/${owner.id}`, { token: mod.token });
  assert.equal(seen.data.account.ban?.inherited, true, "the moderator sees it in one look");
  assert.ok(seen.data.actions.some((action) => action.action === "sanction-inherited" && action.detail.kind === "ban"), "and the log has it");
  // The squatter's own ban was not inherited from anything.
  const lifted = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: owner.id, action: "unban", reason: "Not the same person" } });
  assert.equal(lifted.data.account.ban, null);
  assert.equal((await call(env, "GET", "/v1/account", { token: owner.token })).data.account.ban, null);
  // A ban this account then earns itself is its own.
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: owner.id, action: "ban", reason: "Cheating", days: 2 } });
  assert.equal((await call(env, "GET", "/v1/account", { token: owner.token })).data.account.ban?.inherited, false);
});

// --- M3 -----------------------------------------------------------------------------------

test("M3: achievements reported again inside a day write nothing, and no number of reports makes more than one R2 write", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const report = (title) => call(env, "POST", "/v1/profile/achievements", {
    token: ada.token,
    body: { unlocked: [{ key: "global:first", title, at: "2026-12-01T10:00:00.000Z" }], progress: [], globalTotal: 1 },
  });
  const r2 = env.BLOBS.ops.a;
  assert.equal((await report("First steps")).status, 200);
  assert.equal(env.BLOBS.ops.a, r2, "a report writes no file itself");
  const d1 = env.DB.writes;
  // The same again, or different each time: one report a day, so each is
  // refused having written nothing at all.
  for (let index = 0; index < 20; index += 1) assert.equal((await report("First steps")).status, 429);
  for (let index = 0; index < 20; index += 1) assert.equal((await report(`Title ${index}`)).status, 429);
  assert.equal(env.DB.writes, d1);
  assert.equal(env.BLOBS.ops.a, r2);
  // The cron writes the profile once.
  await runScheduled(env);
  __clearPublicMemory();
  const profile = await call(env, "GET", `/v1/profiles/${ada.id}`);
  assert.equal(profile.data.achievements.unlocked[0].title, "First steps");
  assert.equal([...env.BLOBS.objects.keys()].filter((key) => key.startsWith("public/profiles/")).length, 1);
});

test("M3: an account's other signed-in writes are counted per day, the leaderboard switch among them", async () => {
  const env = fakeEnv({ OH_CHANGES_PER_DAY: "10" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const statuses = [];
  for (let index = 0; index < 12; index += 1) statuses.push((await call(env, "PATCH", "/v1/account", { token: ada.token, body: { listed: index % 2 === 0 } })).status);
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
  assert.deepEqual(statuses.slice(10), [429, 429]);
  const writes = env.DB.writes;
  const over = await call(env, "POST", "/v1/hub/claim", { token: ada.token, body: { key: "abcdefgh-1234" } });
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "daily-limit");
  assert.equal(env.DB.writes, writes, "a refused change writes nothing");
  // The leaderboard's daily report has its own bound (one in 24 hours), and
  // is not one of these: it is still taken.
  assert.equal((await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 1 } })).status, 200);
  // Reading is never counted, and the next day starts again.
  assert.equal((await call(env, "GET", "/v1/account", { token: ada.token })).status, 200);
  env.DB.sqlite.prepare("UPDATE sync_users SET put_day = '2000-01-01'").run();
  assert.equal((await call(env, "POST", "/v1/hub/claim", { token: ada.token, body: { key: "abcdefgh-1234" } })).status, 200);
});

// --- I5 -----------------------------------------------------------------------------------

test("I5: a muted account that reconnects with a token made before the mute is still muted, and cannot host", async () => {
  const lobby = startLobby();
  const { client: host } = await hostRoom(lobby);
  const until = Math.floor(lobby.clock.now() / 1000) + 3600;
  assert.equal((await lobby.http("/internal/mute", { method: "POST", body: { account: host.account, until } })).status, 200);
  await host.close();
  // The access token it already had says nothing of a mute (X-OH-Mute: 0).
  const again = await hostRoom(lobby, undefined, {}, { connect: { account: host.account, mute: 0 } }).catch((error) => error);
  assert.ok(again instanceof Error && /muted/.test(`${again.code ?? ""} ${again.message}`), `hosting is refused: ${again?.message ?? JSON.stringify(again?.room)}`);
  // Its offer into someone else's room says muted.
  const { client: other, room } = await hostRoom(lobby);
  const joiner = await lobby.connect({ account: host.account, mute: 0 });
  await joiner.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(other.next("signal").account.muted, true);
  // The object forgets nothing by sleeping.
  lobby.hibernate();
  const woken = await lobby.connect({ account: host.account, mute: 0 });
  await woken.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(other.next("signal").account.muted, true);
});

test("I5: a lifted mute is lifted for later sockets too, and one that ran out is forgotten", async () => {
  const lobby = startLobby();
  const { client: other, room } = await hostRoom(lobby);
  const account = `a${"1".repeat(24)}`;
  const until = Math.floor(lobby.clock.now() / 1000) + 600;
  await lobby.http("/internal/mute", { method: "POST", body: { account, until } });
  await lobby.http("/internal/mute", { method: "POST", body: { account, until: 0 } });
  const free = await lobby.connect({ account, mute: 0 });
  await free.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(other.next("signal").account.muted, false);
  // Muted again, for ten minutes: after them a new socket is not muted.
  await lobby.http("/internal/mute", { method: "POST", body: { account, until } });
  lobby.clock.advance(601_000);
  const later = await lobby.connect({ account, mute: 0 });
  await later.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(other.next("signal").account.muted, false);
});

// --- M7: decisions and gaps nothing held ----------------------------------------------------

test("M7: the lobby does not read sessions (by design): a deleted account's token opens the listing until it runs out", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  assert.equal((await call(env, "DELETE", "/v1/account", { token: ada.token, body: { confirm: "delete", authKey: ada.authKey } })).status, 200);
  assert.equal((await call(env, "GET", "/v1/account", { token: ada.token })).status, 401, "every other route reads the session");
  const listing = await call(env, "GET", "/v1/lobby/rooms", { token: ada.token });
  assert.equal(listing.status, 200, "the lobby checks the token alone, for at most OH_ACCESS_TTL_SECONDS");
});

test("M7: an administrator the settings no longer name loses the moderation routes at once, not at the next renewal", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const named = fakeEnv({ DB: env.DB, BLOBS: env.BLOBS, OH_ADMIN_ACCOUNTS: ada.id });
  const admin = await renew(named, ada.refresh);
  assert.equal(admin.data.account.role, "admin");
  assert.equal((await call(named, "GET", "/v1/mod/reports", { token: admin.data.access })).status, 200);
  // Removed from the settings: the token still says admin, the database too.
  const dropped = fakeEnv({ DB: env.DB, BLOBS: env.BLOBS });
  assert.equal((await call(dropped, "GET", "/v1/mod/reports", { token: admin.data.access })).status, 403);
  assert.equal((await call(dropped, "POST", "/v1/mod/actions", { token: admin.data.access, body: { account: bo.id, action: "set-role", role: "mod" } })).status, 403);
  assert.equal(env.DB.sqlite.prepare("SELECT role FROM accounts WHERE id = ?").get(ada.id).role, "user");
  // And one newly named is one at once.
  const fresh = fakeEnv({ DB: env.DB, BLOBS: env.BLOBS, OH_ADMIN_ACCOUNTS: bo.id });
  assert.equal((await call(fresh, "GET", "/v1/mod/reports", { token: bo.token })).status, 200);
});

// --- Nits ---------------------------------------------------------------------------------

test("N4: the public settings say whether the robot check is on, so a half-set one is seen", async () => {
  const off = await call(fakeEnv(), "GET", "/v1/config");
  assert.equal(off.data.turnstile, false);
  const half = await call(fakeEnv({ OH_TURNSTILE_SITE_KEY: "site" }), "GET", "/v1/config");
  assert.equal(half.data.turnstile, false);
  const on = await call(fakeEnv({ OH_TURNSTILE_SITE_KEY: "site", OH_TURNSTILE_SECRET: "secret" }), "GET", "/v1/config");
  assert.equal(on.data.turnstile, true);
});

test("N6: two Google sign-ins of one new identity at the same moment both sign in to the one account", async () => {
  __resetGoogleKeys();
  const env = fakeEnv({ ...GOOGLE });
  const google = await fakeGoogle({ sub: "g-twice", email: "twice@gmail.test", name: "Twice" });
  const config = readConfig(env);
  env.DB.latencyMs = 5;
  const answers = await Promise.all([1, 2].map(async () => {
    const response = await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, config, { fetchImpl: google.fetchImpl });
    return { status: response.status, data: await response.json() };
  }));
  env.DB.latencyMs = 0;
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200]);
  assert.equal(answers[0].data.account.id, answers[1].data.account.id);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM accounts").get().n, 1);
});

test("the Worker's entry module exports only handlers: the runtime refuses to start on anything else", async () => {
  const entry = await import("../src/index.js");
  for (const [name, value] of Object.entries(entry)) {
    if (name === "default") continue;
    assert.equal(typeof value, "function", `${name} is exported from cloud/src/index.js and is not a function or a class`);
  }
  assert.equal(typeof entry.default.fetch, "function");
  assert.equal(typeof entry.default.scheduled, "function");
});
