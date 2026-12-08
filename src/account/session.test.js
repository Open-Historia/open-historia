/*! Open Historia — signing up, in, out and back, against the real cloud Worker: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/session.test.js
//
// The game's account code (session.js) talks to the cloud Worker's own
// handler (cloud/src/index.js) over a stand-in fetch, with D1 as SQLite and R2
// in memory (cloud/test/fakeCloud.js). Every request body is kept, and the
// test that matters most reads them all: no password, no recovery code and no
// vault key ever leaves the device, in any form a server could use.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
};

const { handleRequest } = await import("../../cloud/src/index.js");
const { cloudFetch, fakeCtx, fakeEnv } = await import("../../cloud/test/fakeCloud.js");
const session = await import("./session.js");
const { fromBase64Url } = await import("./crypto.js");

let env;
let log;
let clock;

beforeEach(() => {
  memory.clear();
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  env = fakeEnv();
  log = [];
  clock = Date.now();
  session.__setAccountTestHooks({ fetch: cloudFetch(handleRequest, env, fakeCtx(), { log }), lock: (name, task) => task(), now: () => clock });
  session.__resetAccountForTests();
});

const vaultKeyNow = () => {
  const raw = memory.get(session.VAULT_STORE_KEY);
  return raw ? Buffer.from(fromBase64Url(JSON.parse(raw).key)) : null;
};

// Every way a secret could be written in a request body.
const forms = (secret) => {
  if (typeof secret === "string") return [secret, secret.replace(/-/g, ""), secret.toLowerCase(), encodeURIComponent(secret)];
  const bytes = Buffer.from(secret);
  return [bytes.toString("base64"), bytes.toString("base64url"), bytes.toString("hex")];
};
const assertNeverSent = (secrets) => {
  for (const entry of log) {
    const body = typeof entry.body === "string" ? entry.body : Buffer.from(entry.body || []).toString("latin1");
    for (const secret of secrets) {
      for (const form of forms(secret)) assert.ok(!body.includes(form), `${entry.method} ${entry.url} carried a secret`);
    }
  }
};

test("signing up makes the vault and a recovery code, and sends no key material", async () => {
  const password = "Generals of 1914!";
  const { recoveryCode } = await session.signUp({ email: "Ada@Example.test", password, displayName: "Ada" });
  assert.match(recoveryCode, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  const state = session.getAccountState();
  assert.equal(state.signedIn, true);
  assert.equal(state.vault, "open");
  assert.equal(state.account.displayName, "Ada");
  assert.equal(state.account.email, "ada@example.test");
  const vaultKey = vaultKeyNow();
  assert.equal(vaultKey.length, 32);
  assertNeverSent([password, recoveryCode, vaultKey]);
  // The server's row holds none of it either.
  const row = await env.DB.prepare("SELECT * FROM accounts").first();
  for (const value of Object.values(row)) {
    if (typeof value !== "string") continue;
    for (const form of [...forms(password), ...forms(recoveryCode), ...forms(vaultKey)]) assert.ok(!value.includes(form));
  }
});

test("signing in on another device opens the same vault; a wrong password opens nothing", async () => {
  await session.signUp({ email: "bo@example.test", password: "first password", displayName: "Bob" });
  const vaultKey = vaultKeyNow();
  await session.signOut();
  assert.equal(session.getAccountState().signedIn, false);
  assert.equal(vaultKeyNow(), null, "signing out forgets the vault key");
  await assert.rejects(session.signIn({ email: "bo@example.test", password: "first passwore" }), (error) => error.code === "wrong-password");
  await assert.rejects(session.signIn({ email: "nobody@example.test", password: "first password" }), (error) => error.code === "wrong-password");
  await session.signIn({ email: "BO@example.test", password: "first password" });
  assert.deepEqual(vaultKeyNow(), vaultKey);
  assertNeverSent(["first password", "first passwore", vaultKey]);
});

test("a forgotten password: the recovery code opens the vault and sets a new password", async () => {
  const { recoveryCode } = await session.signUp({ email: "cy@example.test", password: "forgotten one", displayName: "Cyd" });
  const vaultKey = vaultKeyNow();
  await session.signOut();
  await assert.rejects(
    session.recoverAccount({ email: "cy@example.test", recoveryCode: "0000-0000-0000-0000-0000-0000-0000-0000", newPassword: "new one here" }),
    (error) => error.code === "wrong-code",
  );
  await session.recoverAccount({ email: "cy@example.test", recoveryCode: recoveryCode.toLowerCase(), newPassword: "new one here" });
  assert.deepEqual(vaultKeyNow(), vaultKey, "the same vault, opened by the code");
  await session.signOut();
  await assert.rejects(session.signIn({ email: "cy@example.test", password: "forgotten one" }), (error) => error.code === "wrong-password");
  await session.signIn({ email: "cy@example.test", password: "new one here" });
  assert.deepEqual(vaultKeyNow(), vaultKey);
  assertNeverSent(["forgotten one", "new one here", recoveryCode, vaultKey]);
});

test("a new recovery code replaces the old one, which stops working", async () => {
  const { recoveryCode: old } = await session.signUp({ email: "di@example.test", password: "a password", displayName: "Dia" });
  const vaultKey = vaultKeyNow();
  const { recoveryCode: fresh } = await session.replaceRecoveryCode();
  assert.notEqual(fresh, old);
  await session.signOut();
  await assert.rejects(session.recoverAccount({ email: "di@example.test", recoveryCode: old, newPassword: "another one" }), (error) => error.code === "wrong-code");
  await session.recoverAccount({ email: "di@example.test", recoveryCode: fresh, newPassword: "another one" });
  assert.deepEqual(vaultKeyNow(), vaultKey);
  assertNeverSent([old, fresh, vaultKey, "a password", "another one"]);
});

test("the access token is renewed when it runs out, and a copied refresh token ends the session", async () => {
  await session.signUp({ email: "ed@example.test", password: "a password", displayName: "Edd" });
  const first = await session.getAccessToken();
  assert.ok(first);
  const storedBefore = JSON.parse(memory.get(session.ACCOUNT_STORE_KEY));
  clock += 241 * 60_000;
  const second = await session.getAccessToken();
  assert.ok(second, "a fresh access token");
  const storedAfter = JSON.parse(memory.get(session.ACCOUNT_STORE_KEY));
  assert.notEqual(storedAfter.refresh, storedBefore.refresh, "the refresh token turns at every use");
  // Someone presents the old refresh token, past the minute a lost answer's
  // retry is allowed: the session is ended for both.
  await env.DB.prepare("UPDATE sessions SET last_used_at = last_used_at - 120").run();
  const stolen = await handleRequest(new Request("https://api.example.test/v1/auth/refresh", { method: "POST", body: JSON.stringify({ refresh: storedBefore.refresh }), headers: { "Content-Type": "application/json" } }), env, fakeCtx());
  assert.equal(stolen.status, 401);
  clock += 241 * 60_000;
  assert.equal(await session.getAccessToken(), "", "the real device is signed out too");
  assert.equal(session.getAccountState().signedIn, false);
});

test("names are unique whatever their case, and validated without word lists", async () => {
  await session.signUp({ email: "f1@example.test", password: "a password", displayName: "Wilhelm" });
  await session.signOut();
  await assert.rejects(session.signUp({ email: "f2@example.test", password: "a password", displayName: "WILHELM" }), (error) => error.code === "name-taken");
  await assert.rejects(session.signUp({ email: "f2@example.test", password: "a password", displayName: "ab" }), (error) => error.code === "bad-name");
  await assert.rejects(session.signUp({ email: "f2@example.test", password: "a password", displayName: "evil‮name" }), (error) => error.code === "bad-name");
  await session.signUp({ email: "f2@example.test", password: "a password", displayName: "Вильгельм" });
  assert.equal(session.getAccountState().account.displayName, "Вильгельм");
});

test("the account settings: rename, leaving the leaderboard, devices, deletion", async () => {
  await session.signUp({ email: "gi@example.test", password: "a password", displayName: "Gia" });
  const renamed = await session.updateAccount({ displayName: "Giulia" });
  assert.equal(renamed.displayName, "Giulia");
  await assert.rejects(session.updateAccount({ displayName: "Giulietta" }), (error) => error.code === "rename-later");
  const unlisted = await session.updateAccount({ listed: false });
  assert.equal(unlisted.listed, false);
  const devices = await session.listDevices();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].current, true);
  await assert.rejects(session.deleteAccount({ password: "not it" }), (error) => error.code === "wrong-password");
  await session.deleteAccount({ password: "a password" });
  assert.equal(session.getAccountState().signedIn, false);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM accounts").first("n"), 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"), 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM purge_queue").first("n"), 1);
});

test("M4: a session ended by the server keeps this device's vault key for the same account; signing out forgets it", async () => {
  await session.signUp({ email: "kai@example.test", password: "a password", displayName: "Kai" });
  const key = vaultKeyNow();
  assert.ok(key);
  memory.set("oh:sync:replaced:v1", JSON.stringify([{ kind: "keys", value: { ai_connections: "[]" } }]));
  // Revoked elsewhere: the next renewal is refused, and this device is signed out...
  await env.DB.prepare("DELETE FROM sessions").run();
  clock += 241 * 60_000;
  assert.equal(await session.getAccessToken(), "");
  assert.equal(session.getAccountState().signedIn, false);
  // ...but the vault key stays, bound to that account: signing back into it opens it again.
  assert.deepEqual(vaultKeyNow(), key);
  await session.signIn({ email: "kai@example.test", password: "a password" });
  assert.equal(session.getAccountState().vault, "open");
  // Signing out on purpose forgets the key, and the settings this device kept for the account.
  await session.signOut();
  assert.equal(vaultKeyNow(), null);
  assert.equal(memory.has("oh:sync:replaced:v1"), false);
});

test("N3: a cloud address stored on the device counts only in a development build, never in one players run", () => {
  assert.equal(session.storedCloudUrlHonoured({ DEV: true, PROD: false }), true);
  assert.equal(session.storedCloudUrlHonoured({ DEV: false, PROD: true }), false);
  assert.equal(session.storedCloudUrlHonoured(undefined), true, "outside Vite (these tests)");
});
