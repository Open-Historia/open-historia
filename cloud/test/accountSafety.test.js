/*! Open Historia — who may be an administrator, sign-in limits, sessions that end: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/accountSafety.test.js
// The findings of review-2026-12-03/accounts-cloud.md about accounts
// themselves: C1, I3, I8, M3, M4, M7, M8, N1, N2.
import assert from "node:assert/strict";
import { test } from "node:test";
import { googleSignIn } from "../src/auth.js";
import { accountsEnabled, readConfig } from "../src/config.js";
import { __resetGoogleKeys } from "../src/google.js";
import { encodeFrames } from "../src/sync.js";
import { SECRET, fakeEnv, fakeLimiter } from "./fakeCloud.js";
import { fakeGoogle, googleRequest, GOOGLE, VERIFIER } from "./googleHelpers.js";
import { asRole, call, makeAccount } from "./helpers.js";
import { verifyJwt } from "../src/tokens.js";

const roleOf = async (env, token) => (await call(env, "GET", "/v1/account", { token })).data.account.role;

// --- C1: administrators ---------------------------------------------------------------

test("C1: a password sign-up with an administrator's email is not an administrator", async () => {
  const env = fakeEnv({ OH_ADMIN_EMAILS: "owner@example.org" });
  const squatter = await makeAccount(env, { email: "owner@example.org", name: "Owner" });
  assert.equal((await verifyJwt(SECRET, squatter.token)).role, "user");
  assert.equal(await roleOf(env, squatter.token), "user");
  // Not by a sign-in either, nor a renewal.
  const login = await call(env, "POST", "/v1/auth/login", { body: { email: "owner@example.org", authKey: squatter.authKey } });
  assert.equal(login.data.account.role, "user");
  const renewed = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: squatter.refresh } });
  assert.equal(renewed.data.account.role, "user");
});

test("C1: a VERIFIED Google identity with the administrator's email is an administrator", async () => {
  __resetGoogleKeys();
  const env = fakeEnv({ ...GOOGLE, OH_ADMIN_EMAILS: "owner@gmail.test" });
  const google = await fakeGoogle({ sub: "g-owner", email: "owner@gmail.test", name: "Owner" });
  const answer = await (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: google.fetchImpl })).json();
  assert.equal(answer.account.role, "admin");
});

test("C1: an administrator named by account id (set after sign-up) is one; dropped from the list, it is not", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const named = fakeEnv({ DB: env.DB, BLOBS: env.BLOBS, OH_ADMIN_ACCOUNTS: ` ${ada.id} ` });
  const renewed = await call(named, "POST", "/v1/auth/refresh", { body: { refresh: ada.refresh } });
  assert.equal(renewed.data.account.role, "admin");
  // N1: an administrator the settings no longer name is one no more.
  const dropped = fakeEnv({ DB: env.DB, BLOBS: env.BLOBS });
  const again = await call(dropped, "POST", "/v1/auth/refresh", { body: { refresh: renewed.data.refresh } });
  assert.equal(again.data.account.role, "user");
});

// --- I8: an unverified email never keeps its Google owner out --------------------------

test("I8: a password sign-up with someone's Gmail does not stop that person signing in with Google", async () => {
  __resetGoogleKeys();
  const env = fakeEnv({ ...GOOGLE, OH_ADMIN_EMAILS: "victim@gmail.test" });
  const squatter = await makeAccount(env, { email: "victim@gmail.test", name: "Squatter" });
  const google = await fakeGoogle({ sub: "g-victim", email: "victim@gmail.test", name: "Victim" });
  const response = await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: google.fetchImpl });
  const answer = await response.json();
  assert.equal(response.status, 200);
  assert.notEqual(answer.account.id, squatter.id, "a new account of its own, not the squatter's");
  assert.equal(answer.account.role, "admin", "and Google's word on the address is what counts");
  // The squatter's account is left as it was: nothing of anyone's is deleted.
  assert.equal(await roleOf(env, squatter.token), "user");
  // A VERIFIED holder of the address still blocks another Google identity.
  __resetGoogleKeys();
  const other = await fakeGoogle({ sub: "g-other", email: "victim@gmail.test", name: "Other" });
  const refused = await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: other.fetchImpl }).catch((error) => error);
  assert.equal(refused.code, "email-in-use");
});

// --- N1: moderators cannot act on moderators ---------------------------------------------

test("N1: a moderator cannot ban, mute or rename another moderator; an administrator can", async () => {
  const env = fakeEnv();
  const mira = await makeAccount(env, { email: "mira@example.test", name: "Mira" });
  const mo = await makeAccount(env, { email: "mo@example.test", name: "Moe", fill: 9 });
  const boss = await makeAccount(env, { email: "boss@example.test", name: "Boss", fill: 17 });
  await asRole(env, mira.id, "mod");
  await asRole(env, mo.id, "mod");
  for (const action of ["ban", "mute", "rename", "hide-profile", "reset-stats"]) {
    const answer = await call(env, "POST", "/v1/mod/actions", { token: mira.token, body: { account: mo.id, action, reason: "Testing", days: 1 } });
    assert.equal(answer.status, 403, action);
  }
  // An administrator is one by the server's settings, and by nothing else.
  const named = fakeEnv({ DB: env.DB, BLOBS: env.BLOBS, OH_ADMIN_ACCOUNTS: boss.id });
  assert.equal((await call(named, "POST", "/v1/mod/actions", { token: boss.token, body: { account: mo.id, action: "mute", reason: "Testing", days: 1 } })).status, 200);
});

// --- I3: the per-email limit never locks the owner out -------------------------------------

test("I3: wrong sign-ins from one address do not lock the account for the owner elsewhere", async () => {
  const env = fakeEnv({ AUTH_LIMITER: fakeLimiter(10) });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const wrong = { email: "ada@example.test", authKey: Buffer.alloc(32, 99).toString("base64url") };
  // From one address, or from many (each under the per-address limit).
  for (let index = 0; index < 12; index += 1) {
    for (const ip of ["198.51.100.1", `198.51.100.${10 + index}`]) {
      await call(env, "POST", "/v1/auth/login", { body: wrong, headers: { "CF-Connecting-IP": ip } });
      await call(env, "POST", "/v1/auth/recover/start", { body: { email: "ada@example.test", recoveryAuth: wrong.authKey }, headers: { "CF-Connecting-IP": ip } });
    }
  }
  const owner = await call(env, "POST", "/v1/auth/login", { body: { email: "ada@example.test", authKey: ada.authKey }, headers: { "CF-Connecting-IP": "203.0.113.50" } });
  assert.equal(owner.status, 200);
  const recovery = await call(env, "POST", "/v1/auth/recover/start", {
    body: { email: "ada@example.test", recoveryAuth: Buffer.alloc(32, 3).toString("base64url") },
    headers: { "CF-Connecting-IP": "203.0.113.50" },
  });
  assert.equal(recovery.status, 200);
});

test("I3: a request without a robot check never spends the account's limit", async () => {
  const limiter = fakeLimiter(1000);
  const env = fakeEnv({ AUTH_LIMITER: limiter, OH_TURNSTILE_SECRET: "ts", OH_TURNSTILE_SITE_KEY: "site" });
  await call(env, "POST", "/v1/auth/login", { body: { email: "ada@example.test", authKey: Buffer.alloc(32).toString("base64url") } });
  assert.ok(![...limiter.counts.keys()].some((key) => key.includes("ada@example.test")), [...limiter.counts.keys()].join());
});

// --- M3: a session that ended ends its access tokens too ---------------------------------

test("M3: a revoked device, a changed password and a deleted account stop their access tokens at once", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const second = await call(env, "POST", "/v1/auth/login", { body: { email: "ada@example.test", authKey: ada.authKey } });
  const devices = await call(env, "GET", "/v1/account/devices", { token: ada.token });
  const other = devices.data.devices.find((device) => !device.current);
  await call(env, "DELETE", `/v1/account/devices/${other.id}`, { token: ada.token });
  assert.equal((await call(env, "GET", "/v1/sync/index", { token: second.data.access })).status, 401, "revoked");
  // A password change signs every other session out, this one included.
  const changed = await call(env, "POST", "/v1/auth/password", {
    token: ada.token,
    body: { authKey: ada.authKey, newAuthKey: Buffer.alloc(32, 5).toString("base64url"), salt: Buffer.alloc(16, 5).toString("base64url"), kdf: { alg: "argon2id", m: 19456, t: 2, p: 1 }, wrappedByPassword: Buffer.alloc(72, 5).toString("base64url") },
  });
  assert.equal(changed.status, 200);
  assert.equal((await call(env, "GET", "/v1/account", { token: ada.token })).status, 401, "the old token after a password change");
  const fresh = changed.data.access;
  assert.equal((await call(env, "GET", "/v1/account", { token: fresh })).status, 200);
  // Deleted: nothing more is stored for it, and its sync row does not come back.
  assert.equal((await call(env, "DELETE", "/v1/account", { token: fresh, body: { confirm: "delete", authKey: Buffer.alloc(32, 5).toString("base64url") } })).status, 200);
  const upload = await call(env, "POST", "/v1/sync/chunks", { token: fresh, body: encodeFrames([{ id: "c".repeat(24), bytes: new Uint8Array(10) }]) });
  assert.equal(upload.status, 401);
  assert.equal((await call(env, "POST", "/v1/stats", { token: fresh, body: { turns: 1 } })).status, 401);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_users").first("n"), 0);
});

// --- M4: a renewal whose answer was lost -------------------------------------------------

test("M4: the old refresh token presented again within a minute (a lost answer) renews; later it ends the session", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const first = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: ada.refresh } });
  assert.equal(first.status, 200);
  // The answer never arrived: the device asks again with the token it has.
  const retried = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: ada.refresh } });
  assert.equal(retried.status, 200, JSON.stringify(retried.data));
  // Long after a renewal, the replaced token is a copied one: the session ends.
  await env.DB.prepare("UPDATE sessions SET last_used_at = last_used_at - 600").run();
  const stolen = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: ada.refresh } });
  assert.equal(stolen.status, 401);
  assert.equal((await call(env, "POST", "/v1/auth/refresh", { body: { refresh: retried.data.refresh } })).status, 401, "both copies stop");
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"), 0);
});

// --- M7: the first vault, made twice at once ------------------------------------------------

test("M7: a second device making a Google account's first vault at the same moment is told it exists", async () => {
  __resetGoogleKeys();
  const env = fakeEnv(GOOGLE);
  const google = await fakeGoogle({ sub: "g-9", email: "hal@gmail.test", name: "Hal" });
  const signIn = async () => (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: google.fetchImpl })).json();
  const a = await signIn();
  const b = await signIn();
  const vault = (fill) => ({ wrappedByRecovery: Buffer.alloc(72, fill).toString("base64url"), recoveryAuth: Buffer.alloc(32, fill).toString("base64url"), proof: Buffer.alloc(32, fill + 1).toString("base64url") });
  env.DB.latencyMs = 5;
  const [one, two] = await Promise.all([
    call(env, "POST", "/v1/vault", { token: a.access, body: vault(1) }),
    call(env, "POST", "/v1/vault", { token: b.access, body: vault(7) }),
  ]);
  env.DB.latencyMs = 0;
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
});

// --- M8: the pepper is its own secret -------------------------------------------------------

test("M8: without OH_PEPPER accounts are off; the session secret is never the pepper", async () => {
  const config = readConfig({ OH_SESSION_SECRET: SECRET });
  assert.equal(config.pepper, "");
  assert.equal(accountsEnabled(config), false);
  const env = fakeEnv({ OH_PEPPER: "" });
  assert.equal((await call(env, "POST", "/v1/auth/prelogin", { body: { email: "a@b.test" } })).status, 503);
  assert.equal((await call(env, "GET", "/v1/config")).data.accounts, false);
});

// --- N2: deleting a Google account needs a fresh sign-in -------------------------------------

test("N2: a Google account is deleted only within minutes of signing in", async () => {
  __resetGoogleKeys();
  const env = fakeEnv(GOOGLE);
  const google = await fakeGoogle({ sub: "g-5", email: "gus@gmail.test", name: "Gus" });
  const answer = await (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: google.fetchImpl })).json();
  await env.DB.prepare("UPDATE sessions SET created_at = created_at - 3600").run();
  const stale = await call(env, "DELETE", "/v1/account", { token: answer.access, body: { confirm: "delete" } });
  assert.equal(stale.status, 403);
  assert.equal(stale.data.error, "sign-in-again");
  await env.DB.prepare("UPDATE sessions SET created_at = created_at + 3600").run();
  assert.equal((await call(env, "DELETE", "/v1/account", { token: answer.access, body: { confirm: "delete" } })).status, 200);
});

// --- M11: names that pass for one another --------------------------------------------------

test("M11: a name mixing alphabets in a word, a lookalike in another alphabet, or a pile of marks is refused", async () => {
  const env = fakeEnv();
  await makeAccount(env, { email: "ark@example.test", name: "Arkniem" });
  await makeAccount(env, { email: "will@example.test", name: "William", fill: 9 });
  await makeAccount(env, { email: "pope@example.test", name: "Pope", fill: 17 });
  const signUp = (name, fill) => call(env, "POST", "/v1/auth/signup", {
    body: {
      email: `${fill}@example.test`, displayName: name, authKey: Buffer.alloc(32, fill).toString("base64url"), salt: Buffer.alloc(16, fill).toString("base64url"),
      kdf: { alg: "argon2id", m: 19456, t: 2, p: 1 },
      vault: { wrappedByPassword: Buffer.alloc(72, fill).toString("base64url"), wrappedByRecovery: Buffer.alloc(72, fill).toString("base64url"), recoveryAuth: Buffer.alloc(32, fill).toString("base64url"), proof: Buffer.alloc(32, fill).toString("base64url") },
    },
  });
  const cyrillicA = "Аrkniem"; // a Cyrillic А in a Latin word
  assert.equal((await signUp(cyrillicA, 30)).data.error, "bad-name");
  assert.equal((await signUp("Роре", 31)).data.error, "name-taken", "Роре, all Cyrillic, looks like Pope");
  assert.equal((await signUp("WiIliam", 32)).data.error, "name-taken", "a capital I for an l");
  assert.equal((await signUp("Wi11iam", 33)).data.error, "name-taken", "ones for ls");
  assert.equal((await signUp("P0pe", 34)).data.error, "name-taken", "a zero for an o");
  assert.equal((await signUp("Á̂̃̄da", 35)).data.error, "bad-name", "a letter under a pile of marks");
  // Real names in one script, or the scripts a language writes together, are fine.
  assert.equal((await signUp("Вильгельм", 36)).status, 201);
  assert.equal((await signUp("山田たろう", 37)).status, 201);
  assert.equal((await signUp("José María", 38)).status, 201);
  assert.equal((await signUp("Ada Вильгельм", 39)).status, 201, "each word in one alphabet");
});
