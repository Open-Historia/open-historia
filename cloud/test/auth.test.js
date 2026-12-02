/*! Open Historia — signing in with Google, the callback, Turnstile, limits: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/auth.test.js
// Google is never called: its token endpoint and keys are a stand-in fetch,
// signing ID tokens with a key made for the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { googleSignIn } from "../src/auth.js";
import { readConfig } from "../src/config.js";
import { __resetGoogleKeys, returnAllowed } from "../src/google.js";
import { toBase64Url } from "../src/tokens.js";
import { fakeEnv, fakeLimiter } from "./fakeCloud.js";
import { call, makeAccount } from "./helpers.js";

const GOOGLE = { OH_GOOGLE_CLIENT_ID: "client-123.apps.googleusercontent.com", OH_GOOGLE_CLIENT_SECRET: "secret" };

const fakeGoogle = async ({ sub = "g-1", email = "gina@gmail.test", name = "Gina", verified = true, aud = GOOGLE.OH_GOOGLE_CLIENT_ID } = {}) => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const enc = (value) => toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const head = enc({ alg: "RS256", kid: "k1", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ iss: "https://accounts.google.com", aud, sub, email, email_verified: verified, name, iat: now, exp: now + 3600 });
  const signature = toBase64Url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`))));
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    sent.push({ url: String(url), body: String(init.body ?? "") });
    if (String(url).includes("/certs")) return new Response(JSON.stringify({ keys: [jwk] }));
    if (String(url).includes("/token")) return new Response(JSON.stringify({ id_token: `${head}.${body}.${signature}` }));
    return new Response("{}", { status: 404 });
  };
  return { fetchImpl, sent };
};

const googleRequest = (body) => new Request("https://api.example.test/v1/auth/google", {
  method: "POST",
  headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.5" },
  body: JSON.stringify(body),
});
const VERIFIER = "v".repeat(64);

test("Google: a first sign-in makes an account named after the person, with no vault yet", async () => {
  __resetGoogleKeys();
  const env = fakeEnv(GOOGLE);
  const config = readConfig(env);
  const google = await fakeGoogle();
  const answer = await googleSignIn(googleRequest({ code: "c0de", verifier: VERIFIER, device: "Android app" }), env, config, { fetchImpl: google.fetchImpl });
  const data = await answer.json();
  assert.equal(answer.status, 200);
  assert.equal(data.account.displayName, "Gina");
  assert.equal(data.account.provider, "google");
  assert.equal(data.vault.exists, false);
  const exchange = new URLSearchParams(google.sent.find((entry) => entry.url.includes("/token")).body);
  assert.equal(exchange.get("code_verifier"), VERIFIER, "PKCE: the verifier goes with the code");
  assert.equal(exchange.get("redirect_uri"), "https://api.example.test/v1/auth/google/callback");
  // The same Google person again: the same account.
  const again = await (await googleSignIn(googleRequest({ code: "c0de2", verifier: VERIFIER }), env, config, { fetchImpl: google.fetchImpl })).json();
  assert.equal(again.account.id, data.account.id);
});

test("Google: an unverified email, another app's token, or a password account's email is refused", async () => {
  __resetGoogleKeys();
  const env = fakeEnv(GOOGLE);
  const config = readConfig(env);
  const unverified = await fakeGoogle({ verified: false });
  assert.equal((await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, config, { fetchImpl: unverified.fetchImpl }).catch((error) => error)).code, "google-unverified");
  __resetGoogleKeys();
  const otherApp = await fakeGoogle({ aud: "someone-else" });
  assert.equal((await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, config, { fetchImpl: otherApp.fetchImpl }).catch((error) => error)).code, "google-token");
  await makeAccount(env, { email: "taken@gmail.test", name: "Taken" });
  __resetGoogleKeys();
  const sameEmail = await fakeGoogle({ email: "taken@gmail.test", sub: "g-2" });
  assert.equal((await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, config, { fetchImpl: sameEmail.fetchImpl }).catch((error) => error)).code, "email-in-use");
  assert.equal((await googleSignIn(googleRequest({ code: "c", verifier: "short" }), env, config, { fetchImpl: sameEmail.fetchImpl }).catch((error) => error)).code, "bad-verifier");
});

test("Google: a first device makes the vault once; another device opens it with the recovery proof", async () => {
  __resetGoogleKeys();
  const env = fakeEnv(GOOGLE);
  const google = await fakeGoogle({ sub: "g-9", email: "hal@gmail.test", name: "Hal" });
  const first = await (await googleSignIn(googleRequest({ code: "c", verifier: VERIFIER }), env, readConfig(env), { fetchImpl: google.fetchImpl })).json();
  const b64 = (n, fill) => Buffer.alloc(n, fill).toString("base64url");
  const made = await call(env, "POST", "/v1/vault", { token: first.access, body: { wrappedByRecovery: b64(72, 1), recoveryAuth: b64(32, 2), proof: b64(32, 3) } });
  assert.equal(made.data.account.vault.exists, true);
  assert.equal((await call(env, "POST", "/v1/vault", { token: first.access, body: { wrappedByRecovery: b64(72, 4), recoveryAuth: b64(32, 5), proof: b64(32, 6) } })).status, 409, "never replaced this way");
  assert.equal((await call(env, "POST", "/v1/vault/recovery", { token: first.access, body: { recoveryAuth: b64(32, 9) } })).status, 401);
  const opened = await call(env, "POST", "/v1/vault/recovery", { token: first.access, body: { recoveryAuth: b64(32, 2) } });
  assert.equal(opened.data.wrappedByRecovery, b64(72, 1));
  assert.equal((await call(env, "POST", "/v1/vault/passphrase", { token: first.access, body: { wrappedByPassphrase: b64(72, 7), passphraseSalt: b64(16, 7), kdf: { alg: "argon2id", m: 19456, t: 2, p: 1 }, proof: b64(32, 8) } })).status, 403, "the vault proof is checked");
  assert.equal((await call(env, "POST", "/v1/vault/passphrase", { token: first.access, body: { wrappedByPassphrase: b64(72, 7), passphraseSalt: b64(16, 7), kdf: { alg: "argon2id", m: 19456, t: 2, p: 1 }, proof: b64(32, 3) } })).status, 200);
  const vault = await call(env, "GET", "/v1/vault", { token: first.access });
  assert.equal(vault.data.wrappedByPassphrase, b64(72, 7));
});

test("the callback forwards a code only to the game's own places", () => {
  const config = readConfig(fakeEnv(GOOGLE));
  assert.ok(returnAllowed("https://openhistoria.com/play/", config));
  assert.ok(returnAllowed("http://localhost:3811/api/oauth/landing", config));
  assert.ok(!returnAllowed("http://localhost:3811/anything-else", config));
  assert.ok(returnAllowed("io.github.arkniem.openhistoria://oauth", config));
  assert.ok(!returnAllowed("https://evil.example/steal", config));
  assert.ok(!returnAllowed("https://openhistoria.com.evil.example/", config));
  assert.ok(!returnAllowed("javascript:alert(1)", config));
});

test("the callback redirects with the code, and shows a page for anything else", async () => {
  const env = fakeEnv(GOOGLE);
  const target = toBase64Url(new TextEncoder().encode("http://localhost:3811/api/oauth/landing"));
  const ok = await call(env, "GET", `/v1/auth/google/callback?code=abc&state=nonce1234.${target}`);
  assert.equal(ok.status, 302);
  const location = new URL(ok.headers.get("Location"));
  assert.equal(location.origin + location.pathname, "http://localhost:3811/api/oauth/landing");
  assert.equal(location.searchParams.get("code"), "abc");
  assert.equal(location.searchParams.get("oh_oauth"), "google");
  const evil = toBase64Url(new TextEncoder().encode("https://evil.example/"));
  const refused = await call(env, "GET", `/v1/auth/google/callback?code=abc&state=nonce1234.${evil}`);
  assert.equal(refused.status, 400);
});

test("Turnstile is required when configured, and checked with Cloudflare", async () => {
  const env = fakeEnv({ OH_TURNSTILE_SECRET: "ts-secret", OH_TURNSTILE_SITE_KEY: "ts-site" });
  const missing = await call(env, "POST", "/v1/auth/login", { body: { email: "a@b.test", authKey: Buffer.alloc(32).toString("base64url") } });
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error, "turnstile");
  const config = await call(env, "GET", "/v1/config");
  assert.equal(config.data.turnstileSiteKey, "ts-site");
  assert.equal(config.data.turnstileUrl, "https://api.example.test/v1/turnstile");
  const page = await call(env, "GET", `/v1/turnstile?origin=${encodeURIComponent("http://localhost:3811")}`);
  assert.equal(page.status, 200);
  assert.match(page.data, /postMessage/);
  assert.equal((await call(env, "GET", `/v1/turnstile?origin=${encodeURIComponent("https://evil.example")}`)).status, 404);
});

test("sign-in attempts are limited per address", async () => {
  const env = fakeEnv({ AUTH_LIMITER: fakeLimiter(3) });
  const body = { email: "x@example.test", authKey: Buffer.alloc(32).toString("base64url") };
  const statuses = [];
  for (let index = 0; index < 5; index += 1) statuses.push((await call(env, "POST", "/v1/auth/login", { body })).status);
  assert.deepEqual(statuses.slice(0, 2), [401, 401]);
  assert.ok(statuses.slice(3).every((status) => status === 429));
});

test("prelogin answers a stable made-up salt for an unknown email", async () => {
  const env = fakeEnv();
  const a = await call(env, "POST", "/v1/auth/prelogin", { body: { email: "nobody@example.test" } });
  const b = await call(env, "POST", "/v1/auth/prelogin", { body: { email: "nobody@example.test" } });
  assert.equal(a.data.salt, b.data.salt);
  assert.equal(Buffer.from(a.data.salt, "base64url").length, 16);
  assert.deepEqual(a.data.kdf, { alg: "argon2id", m: 19456, t: 2, p: 1 });
});

test("CORS answers the game's own origins only", async () => {
  const env = fakeEnv();
  const ours = await call(env, "GET", "/v1/config", { origin: "http://localhost:5173" });
  assert.equal(ours.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");
  const theirs = await call(env, "GET", "/v1/config", { origin: "https://evil.example" });
  assert.equal(theirs.headers.get("Access-Control-Allow-Origin"), null);
});
