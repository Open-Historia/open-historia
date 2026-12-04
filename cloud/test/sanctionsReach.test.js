/*! Open Historia — bans and mutes that outlive the account, and mutes that reach the lobby: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/sanctionsReach.test.js
// review-2026-12-03/accounts-cloud.md I6 and I7.
import assert from "node:assert/strict";
import { test } from "node:test";
import { googleSignIn } from "../src/auth.js";
import { readConfig } from "../src/config.js";
import { __resetGoogleKeys } from "../src/google.js";
import { runScheduled } from "../src/index.js";
import { PERMANENT } from "../src/tokens.js";
import { fakeEnv } from "./fakeCloud.js";
import { GOOGLE, VERIFIER, fakeGoogle, googleRequest } from "./googleHelpers.js";
import { asRole, call, makeAccount } from "./helpers.js";
import { hostRoom, offerPayload, signal, startLobby } from "./lobbyHelpers.js";

const moderator = async (env) => {
  const mod = await makeAccount(env, { email: "mod@example.test", name: "Mira", fill: 40 });
  await asRole(env, mod.id, "mod");
  return mod;
};
const account = async (env, token) => (await call(env, "GET", "/v1/account", { token })).data.account;

test("I6: a banned player who deletes the account and signs up again with the same email is still banned", async () => {
  const env = fakeEnv();
  const mod = await moderator(env);
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob" });
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "ban", reason: "Abuse in chat", forever: true } })).status, 200);
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "mute", reason: "Spam", days: 3 } })).status, 200);
  assert.equal((await call(env, "DELETE", "/v1/account", { token: bo.token, body: { confirm: "delete", authKey: bo.authKey } })).status, 200);
  const again = await makeAccount(env, { email: "bo@example.test", name: "Bobby", fill: 50 });
  const view = await account(env, again.token);
  assert.equal(view.ban?.until, PERMANENT);
  assert.equal(view.ban?.reason, "Abuse in chat");
  assert.ok(view.mute, "the mute came back too");
  // The cron keeps it while it is in force.
  await runScheduled(env, { at: Date.UTC(2026, 11, 4, 3, 7) });
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sanctions WHERE kind = 'ban'").first("n") > 0, true);
});

test("I6: a lifted ban is lifted for the identity too; another email is not touched", async () => {
  const env = fakeEnv();
  const mod = await moderator(env);
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob" });
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "ban", reason: "Abuse in chat", days: 30 } });
  const stranger = await makeAccount(env, { email: "someone@example.test", name: "Someone", fill: 60 });
  assert.equal((await account(env, stranger.token)).ban, null);
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "unban", reason: "Appeal granted" } });
  await call(env, "DELETE", "/v1/account", { token: bo.token, body: { confirm: "delete", authKey: bo.authKey } });
  const again = await makeAccount(env, { email: "bo@example.test", name: "Bobby", fill: 50 });
  assert.equal((await account(env, again.token)).ban, null);
});

test("I6: a banned Google identity is banned again; an unverified email typed by a banned player never bans that address's Google owner", async () => {
  __resetGoogleKeys();
  const env = fakeEnv(GOOGLE);
  const mod = await moderator(env);
  // A banned player who typed someone else's Gmail into a password sign-up.
  const squatter = await makeAccount(env, { email: "kim@gmail.test", name: "Squatter" });
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: squatter.id, action: "ban", reason: "Abuse", forever: true } });
  const kim = await fakeGoogle({ sub: "g-kim", email: "kim@gmail.test", name: "Kim" });
  const kimAnswer = await (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: kim.fetchImpl })).json();
  assert.equal(kimAnswer.account.ban, null, "Kim is not the squatter");
  // A banned Google identity that deletes its account and comes back.
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: kimAnswer.account.id, action: "ban", reason: "Abuse", days: 10 } });
  await call(env, "DELETE", "/v1/account", { token: kimAnswer.access, body: { confirm: "delete" } });
  __resetGoogleKeys();
  const back = await fakeGoogle({ sub: "g-kim", email: "kim@gmail.test", name: "Kim" });
  const backAnswer = await (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: back.fetchImpl })).json();
  assert.ok(backAnswer.account.ban, "banned again");
});

test("I7: a mute is pushed to the lobby at once, and lifted the same way", async () => {
  const env = fakeEnv();
  const mod = await moderator(env);
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob" });
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "mute", reason: "Spam", days: 1 } });
  const pushed = env.LOBBY.calls.find((entry) => entry.path === "/internal/mute");
  assert.equal(pushed?.body.account, bo.id);
  assert.ok(pushed.body.until > Date.now() / 1000);
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: bo.id, action: "unmute", reason: "Done" } });
  assert.equal(env.LOBBY.calls.filter((entry) => entry.path === "/internal/mute").at(-1).body.until, 0);
});

test("I7: a mute reaches an open socket, takes its rooms down, and a muted account cannot host", async () => {
  const lobby = startLobby();
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect({ name: "Joan" });
  const until = Math.floor(lobby.clock.now() / 1000) + 3600;
  // Muted while its socket is open: its offers say so from now on.
  assert.equal((await lobby.http("/internal/mute", { method: "POST", body: { account: joiner.account, until } })).status, 200);
  await joiner.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(host.next("signal").account.muted, true);
  // Muted while hosting: the room goes, and hosting again is refused.
  assert.equal((await lobby.http("/internal/mute", { method: "POST", body: { account: host.account, until } })).status, 200);
  const listed = await lobby.http("/rooms");
  assert.equal(listed.json.rooms.length, 0);
  const again = await hostRoom(lobby, undefined, {}, { connect: { account: host.account, mute: until } }).catch((error) => error);
  assert.equal(again?.code ?? again?.message?.match?.(/muted/)?.[0], "muted", JSON.stringify(again?.message ?? again));
  // Lifted: hosting works again.
  await lobby.http("/internal/mute", { method: "POST", body: { account: host.account, until: 0 } });
  const hosted = await hostRoom(lobby, undefined, {}, { connect: { account: host.account } });
  assert.ok(hosted.room.roomId);
});

test("I6: with OH_LOBBY_VERIFIED_ONLY on, an account with an unverified email cannot open a public lobby socket", async () => {
  __resetGoogleKeys();
  const env = fakeEnv({ ...GOOGLE, OH_LOBBY_VERIFIED_ONLY: "on" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const socket = (token) => call(env, "GET", "/v1/lobby/ws", { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `oh-lobby.v1, bearer.${token}` } });
  const refused = await socket(ada.token);
  assert.equal(refused.status, 403);
  assert.equal(refused.data.error, "verify-identity");
  const kim = await fakeGoogle({ sub: "g-kim", email: "kim@gmail.test", name: "Kim" });
  const answer = await (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: kim.fetchImpl })).json();
  const opened = await socket(answer.access);
  assert.notEqual(opened.status, 403);
});
