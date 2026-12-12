/*! Open Historia — signing up, in and out, recovery, and the vault's wrappings © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the server takes and keeps (src/account/crypto.js makes all of it):
//   authKey        32 bytes Argon2id gave the device from the password; kept
//                  as verifierOf(pepper, "auth", authKey)
//   salt, kdf      the Argon2id salt and parameters, handed back at sign-in
//   wrappedBy*     the vault key, sealed under keys the server never sees
//   recoveryAuth   proof of the recovery code; kept as an HMAC like authKey
//   vaultProof     proof of the vault key itself, required to replace a wrapping
// A password, a recovery code or a vault key never reaches the server, and
// nothing kept here can open a vault.
//
// Sign-in, sign-up and recovery pass a per-address limit (AUTH_LIMITER), then
// Turnstile, then (sign-in and recovery) a limit per email AND address, so
// nobody can keep an account's owner out by spending a limit of the account's
// own from somewhere else. A sign-in that fails says the same thing whether the email
// exists or not, and prelogin answers a made-up salt for an unknown email.

import { appReady } from "./githubApp.js";
import {
  accountView,
  cleanEmail,
  closeOtherSessions,
  closeSessionByToken,
  freeNameLike,
  loadAccount,
  nameKeyOf,
  nameTaken,
  nowSeconds,
  openSession,
  settleAdmin,
  requireAccount,
  requireDisplayName,
  requireEmail,
  rotateSession,
} from "./accounts.js";
import { accountsEnabled } from "./config.js";
import { exchangeGoogleCode, googleEnabled } from "./google.js";
import { clientAddress, fail, json, readJson } from "./http.js";
import { checkTurnstile, turnstileRequired } from "./turnstile.js";
import { applySanctions } from "./sanctions.js";
import { decodeKey, hmac, newAccountId, randomToken, sameText, sha256Hex, toBase64Url, verifierOf } from "./tokens.js";

const DEFAULT_KDF = Object.freeze({ alg: "argon2id", m: 19_456, t: 2, p: 1 });
// Never less than the default: the device refuses weaker settings from the
// server too (src/account/crypto.js), so the floor only ever rises.
const KDF_FLOOR = Object.freeze({ m: DEFAULT_KDF.m, t: DEFAULT_KDF.t });

const checkKdf = (kdf) => {
  if (!kdf || typeof kdf !== "object" || kdf.alg !== "argon2id") fail(400, "bad-kdf", "Unknown key settings.");
  const m = Number(kdf.m);
  const t = Number(kdf.t);
  const p = Number(kdf.p);
  if (!Number.isInteger(m) || m < KDF_FLOOR.m || m > 262_144 || !Number.isInteger(t) || t < KDF_FLOOR.t || t > 10 || !Number.isInteger(p) || p < 1 || p > 4) {
    fail(400, "bad-kdf", "Key settings out of range.");
  }
  return JSON.stringify({ alg: "argon2id", m, t, p });
};

const key32 = (value, name) => {
  if (!decodeKey(value, 32)) fail(400, `bad-${name}`, `${name} must be 32 bytes.`);
  return value;
};
// A wrapped vault key: nonce 24 + key 32 + tag 16.
const wrapped = (value, name) => {
  if (!decodeKey(value, 72)) fail(400, `bad-${name}`, `${name} is not a wrapped key.`);
  return value;
};
const salt16 = (value) => {
  if (!decodeKey(value, 16)) fail(400, "bad-salt", "The salt must be 16 bytes.");
  return value;
};

// Ten attempts a minute from one address (wrangler.toml AUTH_LIMITER).
// A limiter that cannot be asked (an outage of the binding, or the local
// simulator's own fault) lets the attempt through: Turnstile and the slow
// password hashing on the device still stand, and nobody is locked out.
export const limitAttempts = async (env, key) => {
  if (!env.AUTH_LIMITER?.limit) return;
  let success = true;
  try {
    ({ success } = await env.AUTH_LIMITER.limit({ key }));
  } catch (error) {
    console.warn("cloud: the rate limiter could not be asked", error?.message || error);
  }
  if (!success) fail(429, "slow-down", "Too many attempts. Wait a minute and try again.");
};

const fakeSalt = async (config, email) => toBase64Url((await hmac(config.pepper, `oh/v1/fake-salt\n${email}`)).subarray(0, 16));

// POST /v1/auth/prelogin { email } → { salt, kdf }
export const prelogin = async (request, env, config) => {
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  await limitAttempts(env, `pre:${clientAddress(request)}`);
  const row = email ? await env.DB.prepare("SELECT salt, kdf FROM accounts WHERE email = ? AND verifier IS NOT NULL").bind(email).first() : null;
  if (row) return json({ salt: row.salt, kdf: JSON.parse(row.kdf) });
  return json({ salt: await fakeSalt(config, email), kdf: DEFAULT_KDF });
};

// POST /v1/auth/signup
export const signup = async (request, env, config) => {
  const body = await readJson(request);
  await limitAttempts(env, `auth:${clientAddress(request)}`);
  await checkTurnstile(request, config, body.turnstile);
  const email = requireEmail(body.email);
  const displayName = requireDisplayName(body.displayName);
  const authKey = key32(body.authKey, "authKey");
  const salt = salt16(body.salt);
  const kdf = checkKdf(body.kdf);
  const vault = body.vault && typeof body.vault === "object" ? body.vault : fail(400, "bad-vault", "The vault is missing.");
  const wrappedByPassword = wrapped(vault.wrappedByPassword, "wrappedByPassword");
  const wrappedByRecovery = wrapped(vault.wrappedByRecovery, "wrappedByRecovery");
  const recoveryAuth = key32(vault.recoveryAuth, "recoveryAuth");
  const proof = key32(vault.proof, "proof");
  if (await env.DB.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first()) {
    fail(409, "email-taken", "This email already has an account. Sign in instead.");
  }
  if (await nameTaken(env.DB, displayName)) fail(409, "name-taken", "That name is taken. Pick another.");
  const id = newAccountId();
  const now = nowSeconds();
  await env.DB.prepare(
    `INSERT INTO accounts (id, email, email_verified, display_name, name_key, verifier, salt, kdf, vault_password, vault_recovery, recovery_verifier, vault_check, created_at)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, email, displayName, nameKeyOf(displayName),
    await verifierOf(config.pepper, "auth", authKey), salt, kdf,
    wrappedByPassword, wrappedByRecovery, await verifierOf(config.pepper, "recovery", recoveryAuth),
    await verifierOf(config.pepper, "vault", proof), now,
  ).run();
  let row = await applySanctions(env.DB, config, await loadAccount(env.DB, id));
  row = await settleAdmin(env.DB, config, row);
  return json(await openSession(env, config, row, body.device), 201);
};

// POST /v1/auth/login → tokens, the account, and the password-wrapped vault key.
export const login = async (request, env, config) => {
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  const address = clientAddress(request);
  await limitAttempts(env, `auth:${address}`);
  await checkTurnstile(request, config, body.turnstile);
  await limitAttempts(env, `login:${email}\n${address}`);
  const authKey = key32(body.authKey, "authKey");
  let row = email ? await env.DB.prepare("SELECT * FROM accounts WHERE email = ?").bind(email).first() : null;
  const expected = row?.verifier || "";
  const presented = await verifierOf(config.pepper, "auth", authKey);
  if (!row || !expected || !sameText(expected, presented)) fail(401, "wrong-password", "That email and password do not match.");
  row = await settleAdmin(env.DB, config, row);
  const session = await openSession(env, config, row, body.device);
  return json({ ...session, vault: { wrappedByPassword: row.vault_password || "" } });
};

export const refresh = async (request, env, config) => {
  const body = await readJson(request);
  return json(await rotateSession(env, config, body.refresh));
};

export const logout = async (request, env) => {
  const body = await readJson(request);
  await closeSessionByToken(env, body.refresh);
  return json({ ok: true });
};

const RESET_SECONDS = 5 * 60;

// POST /v1/auth/recover/start { email, recoveryAuth } → the recovery-wrapped
// vault key and a five-minute reset token.
export const recoverStart = async (request, env, config) => {
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  const address = clientAddress(request);
  await limitAttempts(env, `auth:${address}`);
  await checkTurnstile(request, config, body.turnstile);
  await limitAttempts(env, `recover:${email}\n${address}`);
  const recoveryAuth = key32(body.recoveryAuth, "recoveryAuth");
  const row = email ? await env.DB.prepare("SELECT * FROM accounts WHERE email = ?").bind(email).first() : null;
  const presented = await verifierOf(config.pepper, "recovery", recoveryAuth);
  if (!row?.recovery_verifier || !sameText(row.recovery_verifier, presented)) {
    fail(401, "wrong-code", "That email and recovery code do not match.");
  }
  const token = randomToken(24);
  await env.DB.prepare("DELETE FROM resets WHERE account_id = ?").bind(row.id).run();
  await env.DB.prepare("INSERT INTO resets (token_hash, account_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token), row.id, nowSeconds() + RESET_SECONDS).run();
  return json({ resetToken: token, wrappedByRecovery: row.vault_recovery });
};

// POST /v1/auth/recover/finish → a new password; every other device signed out.
export const recoverFinish = async (request, env, config) => {
  const body = await readJson(request);
  const hash = await sha256Hex(String(body.resetToken ?? ""));
  const reset = await env.DB.prepare("SELECT * FROM resets WHERE token_hash = ?").bind(hash).first();
  if (!reset || reset.expires_at < nowSeconds()) fail(401, "reset-expired", "The recovery took too long. Start again.");
  const authKey = key32(body.authKey, "authKey");
  const salt = salt16(body.salt);
  const kdf = checkKdf(body.kdf);
  const wrappedByPassword = wrapped(body.wrappedByPassword, "wrappedByPassword");
  await env.DB.prepare("DELETE FROM resets WHERE account_id = ?").bind(reset.account_id).run();
  const row0 = await requireAccount(env.DB, reset.account_id);
  // A Google account has no password to reset: it keeps signing in with Google.
  if (!row0.verifier) fail(409, "google-account", "This account signs in with Google. Use your recovery code to open your vault after signing in.");
  await env.DB.prepare("UPDATE accounts SET verifier = ?, salt = ?, kdf = ?, vault_password = ? WHERE id = ?")
    .bind(await verifierOf(config.pepper, "auth", authKey), salt, kdf, wrappedByPassword, reset.account_id).run();
  await closeOtherSessions(env, reset.account_id);
  const row = await requireAccount(env.DB, reset.account_id);
  return json(await openSession(env, config, row, body.device));
};

// POST /v1/auth/password (signed in) { authKey (current), newAuthKey, salt, kdf, wrappedByPassword }
export const changePassword = async (request, env, config, auth) => {
  const body = await readJson(request);
  await limitAttempts(env, `password:${auth.sub}`);
  const row = await requireAccount(env.DB, auth.sub);
  if (!row.verifier) fail(409, "google-account", "This account signs in with Google and has no password.");
  const current = await verifierOf(config.pepper, "auth", key32(body.authKey, "authKey"));
  if (!sameText(row.verifier, current)) fail(401, "wrong-password", "Your current password is not right.");
  const next = await verifierOf(config.pepper, "auth", key32(body.newAuthKey, "newAuthKey"));
  await env.DB.prepare("UPDATE accounts SET verifier = ?, salt = ?, kdf = ?, vault_password = ? WHERE id = ?")
    .bind(next, salt16(body.salt), checkKdf(body.kdf), wrapped(body.wrappedByPassword, "wrappedByPassword"), row.id).run();
  await closeOtherSessions(env, row.id);
  return json(await openSession(env, config, await requireAccount(env.DB, row.id), body.device));
};

// POST /v1/auth/google { code, verifier } → a session; `vault.exists` says
// whether this device must open an existing vault or make the first one.
export const googleSignIn = async (request, env, config, { fetchImpl = fetch } = {}) => {
  if (!googleEnabled(config)) fail(503, "google-off", "Google sign-in is not set up on this server.");
  const body = await readJson(request);
  await limitAttempts(env, `auth:${clientAddress(request)}`);
  const google = await exchangeGoogleCode(body, config, { fetchImpl });
  let row = await env.DB.prepare("SELECT * FROM accounts WHERE google_sub = ?").bind(google.sub).first();
  if (!row) {
    // An address Google vouches for is the person's, whoever typed it into a
    // password sign-up first: such an unverified holder never keeps its owner
    // out (that account stays as it is, and the new one goes without the
    // `email` column, keeping its address in google_email). Only a VERIFIED
    // holder (another Google identity) blocks it.
    const { results: holders = [] } = await env.DB.prepare("SELECT email, email_verified, google_email FROM accounts WHERE email = ?1 OR google_email = ?1")
      .bind(google.email).all();
    if (holders.some((entry) => entry.google_email === google.email || entry.email_verified)) {
      fail(409, "email-in-use", "This email already belongs to another account. Sign in to that one.");
    }
    const holder = holders.find((entry) => entry.email === google.email);
    const id = newAccountId();
    const displayName = await freeNameLike(env.DB, google.name || google.email.split("@")[0]);
    // Two sign-ins of one new identity at once (two devices, a double
    // click): the second insert meets the first's row, and signs in to it.
    let made = true;
    try {
      await env.DB.prepare(
        "INSERT INTO accounts (id, email, email_verified, google_sub, google_email, display_name, name_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, holder ? null : google.email, holder ? 0 : 1, google.sub, google.email, displayName, nameKeyOf(displayName), nowSeconds()).run();
    } catch (error) {
      row = await env.DB.prepare("SELECT * FROM accounts WHERE google_sub = ?").bind(google.sub).first();
      if (!row) throw error;
      made = false;
    }
    if (made) row = await applySanctions(env.DB, config, await loadAccount(env.DB, id));
  } else if (row.google_email !== google.email) {
    // Google's verified address, as of this sign-in (an address can change).
    await env.DB.prepare("UPDATE accounts SET google_email = ? WHERE id = ?").bind(google.email, row.id).run();
    row = { ...row, google_email: google.email };
  }
  row = await settleAdmin(env.DB, config, row);
  const session = await openSession(env, config, row, body.device);
  return json({ ...session, vault: { exists: Boolean(row.vault_recovery), passphrase: Boolean(row.vault_passphrase) } });
};

// --- The vault's wrappings (signed in) ------------------------------------------------

const requireProof = async (config, row, proof) => {
  const presented = await verifierOf(config.pepper, "vault", key32(proof, "proof"));
  if (!row.vault_check || !sameText(row.vault_check, presented)) fail(403, "vault-proof", "This device's vault key does not match the account's.");
};

// POST /v1/vault { wrappedByRecovery, recoveryAuth, proof }: a Google
// account's first device makes the vault. Never replaces one.
export const createVault = async (request, env, config, auth) => {
  const body = await readJson(request);
  const row = await requireAccount(env.DB, auth.sub);
  if (row.vault_recovery) fail(409, "vault-exists", "This account already has a vault. Open it with your recovery code or passphrase.");
  // Two devices making the first vault at once: only one wins, and the other
  // is told so, and opens that one (its 409 path) instead of syncing under a
  // key nobody else has.
  const made = await env.DB.prepare("UPDATE accounts SET vault_recovery = ?, recovery_verifier = ?, vault_check = ? WHERE id = ? AND vault_recovery IS NULL")
    .bind(
      wrapped(body.wrappedByRecovery, "wrappedByRecovery"),
      await verifierOf(config.pepper, "recovery", key32(body.recoveryAuth, "recoveryAuth")),
      await verifierOf(config.pepper, "vault", key32(body.proof, "proof")),
      row.id,
    ).run();
  if (!made?.meta?.changes) fail(409, "vault-exists", "This account already has a vault. Open it with your recovery code or passphrase.");
  return json({ account: accountView(await requireAccount(env.DB, row.id), config) });
};

// GET /v1/vault → the passphrase wrapping, for a Google player's new device.
export const readVault = async (request, env, config, auth) => {
  const row = await requireAccount(env.DB, auth.sub);
  return json({
    exists: Boolean(row.vault_recovery),
    wrappedByPassphrase: row.vault_passphrase || "",
    passphraseSalt: row.passphrase_salt || "",
    kdf: row.passphrase_kdf ? JSON.parse(row.passphrase_kdf) : null,
  });
};

// POST /v1/vault/recovery { recoveryAuth } → the recovery-wrapped key.
export const vaultByRecovery = async (request, env, config, auth) => {
  const body = await readJson(request);
  await limitAttempts(env, `vault:${auth.sub}`);
  const row = await requireAccount(env.DB, auth.sub);
  const presented = await verifierOf(config.pepper, "recovery", key32(body.recoveryAuth, "recoveryAuth"));
  if (!row.recovery_verifier || !sameText(row.recovery_verifier, presented)) fail(401, "wrong-code", "That recovery code is not this account's.");
  return json({ wrappedByRecovery: row.vault_recovery });
};

export const setPassphrase = async (request, env, config, auth) => {
  const body = await readJson(request);
  const row = await requireAccount(env.DB, auth.sub);
  await requireProof(config, row, body.proof);
  await env.DB.prepare("UPDATE accounts SET vault_passphrase = ?, passphrase_salt = ?, passphrase_kdf = ? WHERE id = ?")
    .bind(wrapped(body.wrappedByPassphrase, "wrappedByPassphrase"), salt16(body.passphraseSalt), checkKdf(body.kdf), row.id).run();
  return json({ account: accountView(await requireAccount(env.DB, row.id), config) });
};

export const replaceRecoveryCode = async (request, env, config, auth) => {
  const body = await readJson(request);
  const row = await requireAccount(env.DB, auth.sub);
  await requireProof(config, row, body.proof);
  await env.DB.prepare("UPDATE accounts SET vault_recovery = ?, recovery_verifier = ? WHERE id = ?")
    .bind(wrapped(body.wrappedByRecovery, "wrappedByRecovery"), await verifierOf(config.pepper, "recovery", key32(body.recoveryAuth, "recoveryAuth")), row.id).run();
  return json({ ok: true });
};

// The public settings the game reads before showing any account screen.
export const publicConfig = (config) => ({
  accounts: accountsEnabled(config),
  google: googleEnabled(config),
  googleClientId: googleEnabled(config) ? config.googleClientId : "",
  redirectUri: googleEnabled(config) ? `${config.publicUrl}/v1/auth/google/callback` : "",
  // Whether sign-up, sign-in and recovery ask for the robot check: false with
  // either half missing, which is right only in development (SETUP.md step 11).
  turnstile: turnstileRequired(config),
  turnstileSiteKey: config.turnstileSecret ? config.turnstileSiteKey : "",
  turnstileUrl: config.turnstileSecret && config.turnstileSiteKey ? `${config.publicUrl}/v1/turnstile` : "",
  emailVerification: config.emailVerification,
  appeal: config.appealContact,
  quotaBytes: config.syncQuotaBytes,
  maxItemBytes: config.syncMaxItemBytes,
  // Whether a signed-in player may publish to the hub in one click (publish.js):
  // the publisher app is set up. Without it the game keeps the GitHub route.
  publishing: accountsEnabled(config) && appReady(config),
  hubFileMaxBytes: config.hubFileMaxBytes,
});
