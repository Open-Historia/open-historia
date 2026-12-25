/*! Open Historia — the player's account on this device: signing in, tokens, the vault © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Signing in is optional. Without an account the game is exactly what it was:
// everything on the device, single player offline. With one, the cloud
// (cloud/, a Cloudflare Worker) adds sync of the player's things, end to end
// encrypted (sync/), a place on the leaderboard, and public lobbies.
//
// What this device keeps (localStorage, so the desktop's hidden engine window
// and the player's screen, which share an origin, read the same):
//   oh:account:v1        the account as last read, the refresh token, the
//                        access token and when it expires
//   oh:account:vault:v1  the vault key, once unlocked. Like the AI keys the game
//                        already keeps here; signing out deletes it.
//
// Tokens: the access token lives four hours (a session of play renews it
// once); it is renewed with the refresh
// token, which the server replaces at every use. Two pages of one origin
// renewing at once would present the same refresh token twice, which the
// server reads as a stolen token and ends the session for. So renewing holds
// a Web Lock across pages and reads the stored tokens again inside it: the
// second page finds the first one's fresh token and uses it.
//
// The server never receives a password, a recovery code or the vault key:
// only the auth key Argon2id makes from the password, the recovery proof, and
// the vault key wrapped (crypto.js). session.test.js checks every request
// body for that.

import { useSyncExternalStore } from "react";
import { fromBase64Url, toBase64Url } from "./wire.js";
import { sanctionInForce } from "./sanctions.js";

// The keys (Argon2id, XChaCha20) load with the first sign-in or sync, not
// with the menu, which only asks whether anyone is signed in.
let cryptoModule = null;
const loadCrypto = () => (cryptoModule ??= import("./crypto.js"));

export const ACCOUNT_STORE_KEY = "oh:account:v1";
export const VAULT_STORE_KEY = "oh:account:vault:v1";
export const CLOUD_URL_KEY = "oh:cloud:url";
export const ACCOUNT_CHANGED_EVENT = "oh:account-changed";

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// The cloud's address: a build's VITE_OH_CLOUD_URL, or in development one
// this device was pointed at (oh:cloud:url: the screenshots' local Worker).
// "" when there is none, and then everything here says the account features
// are not offered.
//
// The device's own address counts only where nobody plays: a development
// build, or code run outside any build (node: the tests, cloud/dev/smoke.mjs).
// A build players run never takes it, with or without a cloud of its own:
// anything that could write that key would otherwise be sent the player's
// email, password-derived login key, sessions and wrapped vault keys.
export const storedCloudUrlHonoured = (env) => !env || env.DEV === true;
const trimUrl = (value) => String(value ?? "").trim().replace(/\/+$/, "");
export const resolveCloudUrl = ({ own = "", built = "", development = false } = {}) => {
  const mine = trimUrl(own);
  const theBuilds = trimUrl(built);
  if (development && /^https?:\/\/[^\s/]+$/.test(mine)) return mine;
  return theBuilds;
};

const buildEnv = () => {
  try {
    return import.meta.env ?? null;
  } catch {
    return null;
  }
};

export const cloudBaseUrl = () => {
  let own = "";
  try {
    own = storage()?.getItem(CLOUD_URL_KEY) || "";
  } catch {
    own = "";
  }
  const env = buildEnv();
  // No build's environment at all: node, never a player's game.
  const development = storedCloudUrlHonoured(env);
  return resolveCloudUrl({ own, built: env?.VITE_OH_CLOUD_URL || "", development });
};

export const accountsOffered = () => Boolean(cloudBaseUrl());

// --- State ----------------------------------------------------------------------

const EMPTY = Object.freeze({
  signedIn: false,
  account: null,
  // "none": no vault on the server yet (a Google account's first device);
  // "locked": there is one and this device has not opened it; "open".
  vault: "none",
  checked: false,
});

let state = EMPTY;
let stored = null;
const listeners = new Set();

const readStored = () => {
  try {
    const raw = storage()?.getItem(ACCOUNT_STORE_KEY);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === "object" && typeof value.refresh === "string" ? value : null;
  } catch {
    return null;
  }
};

const readVaultKey = () => {
  try {
    const raw = storage()?.getItem(VAULT_STORE_KEY);
    if (!raw) return null;
    const { key, account } = JSON.parse(raw);
    const bytes = fromBase64Url(key);
    return bytes.length === 32 && account === stored?.account?.id ? bytes : null;
  } catch {
    return null;
  }
};

const emit = () => {
  for (const listener of [...listeners]) listener();
  try {
    globalThis.dispatchEvent?.(new CustomEvent(ACCOUNT_CHANGED_EVENT, { detail: { signedIn: state.signedIn } }));
  } catch {
    // no window (tests)
  }
};

const recompute = () => {
  stored = readStored();
  const vaultKey = stored ? readVaultKey() : null;
  state = stored
    ? {
      signedIn: true,
      account: stored.account ?? null,
      vault: vaultKey ? "open" : stored.account?.vault?.exists === false ? "none" : "locked",
      checked: state.checked,
    }
    : { ...EMPTY, checked: state.checked };
};

const save = (next) => {
  stored = next;
  try {
    if (next) storage()?.setItem(ACCOUNT_STORE_KEY, JSON.stringify(next));
    else storage()?.removeItem(ACCOUNT_STORE_KEY);
  } catch {
    // storage full or refused: the session lasts this page
  }
  recompute();
  emit();
};

const saveVaultKey = (key) => {
  try {
    if (key) storage()?.setItem(VAULT_STORE_KEY, JSON.stringify({ key: toBase64Url(key), account: stored?.account?.id }));
    else storage()?.removeItem(VAULT_STORE_KEY);
  } catch {
    // kept for this page only
  }
  recompute();
  emit();
};

recompute();

// Another page of this origin signed in, out, or renewed.
try {
  globalThis.addEventListener?.("storage", (event) => {
    if (event.key === ACCOUNT_STORE_KEY || event.key === VAULT_STORE_KEY || event.key === null) {
      recompute();
      emit();
    }
  });
} catch {
  // no window
}

export const getAccountState = () => state;
export const subscribeAccount = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useAccount = () => useSyncExternalStore(subscribeAccount, getAccountState, getAccountState);

// The account in brief, for code that only asks (the multiplayer lobby).
// `ban`: the ban from the public lobbies in force, or null. `muted`: whether a
// moderator's mute there is in force (account/sanctions.js), which a public
// game's host reads for its own seat as for every other (host/engineMain.js).
export const accountSnapshot = () => {
  const account = state.account;
  const ban = sanctionInForce(account?.ban) ? account.ban : null;
  return { signedIn: state.signedIn, id: account?.id || "", name: account?.displayName || "", ban, muted: sanctionInForce(account?.mute) };
};

// The vault's keys while it is open on this device, else null.
export const openVault = async () => {
  const key = state.signedIn ? readVaultKey() : null;
  if (!key) return null;
  const { vaultKeys } = await loadCrypto();
  return vaultKeys(key);
};

// --- Requests -------------------------------------------------------------------

export class CloudError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// A label for this device in the account's device list: what it is, never an
// id ("Desktop app on Windows", "Android app", "Website on macOS").
export const deviceLabel = () => {
  let kind = "Website";
  try {
    if (import.meta.env?.VITE_OH_NATIVE) kind = "Android app";
    else if (!import.meta.env?.VITE_OH_WEB) kind = "Desktop app";
  } catch {
    kind = "Website";
  }
  if (kind === "Android app") return kind;
  const platform = String(globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || "");
  const os = /win/i.test(platform) ? "Windows" : /mac/i.test(platform) ? "macOS" : /linux/i.test(platform) ? "Linux" : "";
  return os ? `${kind} on ${os}` : kind;
};

let fetchImpl = (...args) => globalThis.fetch(...args);
let lockImpl = (name, task) => (globalThis.navigator?.locks?.request ? globalThis.navigator.locks.request(name, task) : task());
let nowImpl = () => Date.now();

export const __setAccountTestHooks = ({ fetch, lock, now } = {}) => {
  if (fetch) fetchImpl = fetch;
  if (lock) lockImpl = lock;
  if (now) nowImpl = now;
};
export const __resetAccountForTests = () => {
  try {
    storage()?.removeItem(ACCOUNT_STORE_KEY);
    storage()?.removeItem(VAULT_STORE_KEY);
  } catch {
    // nothing kept
  }
  state = EMPTY;
  recompute();
};

const request = async (path, { method = "GET", body, token = "", raw = false } = {}) => {
  const base = cloudBaseUrl();
  if (!base) throw new CloudError(0, "no-cloud", "Accounts are not available in this version of Open Historia.");
  let response;
  try {
    response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}),
        ...(body instanceof Uint8Array ? { "Content-Type": "application/octet-stream" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    });
  } catch {
    throw new CloudError(0, "offline", "Open Historia's servers could not be reached. Check your connection.");
  }
  if (raw && response.ok) return response;
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new CloudError(response.status, data?.error || "error", data?.message || `The server answered ${response.status}.`, data || {});
  }
  return data;
};

const accessValid = (value) => Boolean(value?.access) && Number(value.accessExp) * 1000 > nowImpl() + 60_000;

const adopt = (answer, { keepVault = true } = {}) => {
  const previous = stored;
  const next = {
    access: answer.access,
    accessExp: answer.accessExp,
    refresh: answer.refresh ?? previous?.refresh,
    account: answer.account ?? previous?.account ?? null,
  };
  save(next);
  // A new sign-in: a vault key kept for ANOTHER account goes; one kept for
  // this same account (its session ended by the server) opens it again.
  if (!keepVault && !readVaultKey()) saveVaultKey(null);
};

// What this device kept for the signed-in account's sync, forgotten when the
// player signs out or deletes the account (sync/engine.js keeps a copy of
// settings and AI keys another device's replaced here).
export const SYNC_BACKUPS_KEY = "oh:sync:replaced:v1";

// The session is over: this device forgets it. Saved games are never touched.
//   - On purpose (signing out, deleting the account): the vault key and the
//     sync's kept copies go too, so the next person on this device finds
//     nothing of this account.
//   - Ended by the server (revoked, signed out by a password change, a lost
//     renewal answer): the vault key stays, bound to the account's id
//     (readVaultKey), so signing back into the SAME account opens it again;
//     no other account can use it. A deleted account's key goes.
const dropSession = ({ keepVault = false } = {}) => {
  if (!keepVault) {
    saveVaultKey(null);
    try {
      storage()?.removeItem(SYNC_BACKUPS_KEY);
    } catch {
      // nothing kept
    }
  }
  save(null);
};

// A fresh access token, "" when signed out or unreachable. Never throws.
export const getAccessToken = async () => {
  if (!readStored()) return "";
  return lockImpl("oh-account-refresh", async () => {
    const current = readStored();
    if (!current) return "";
    if (accessValid(current)) {
      if (current !== stored) {
        stored = current;
        recompute();
      }
      return current.access;
    }
    try {
      const answer = await request("/v1/auth/refresh", { method: "POST", body: { refresh: current.refresh } });
      adopt(answer);
      return answer.access;
    } catch (error) {
      if (error instanceof CloudError && (error.status === 401 || error.status === 403 && error.code === "deleted")) {
        dropSession({ keepVault: error.code !== "deleted" });
      }
      return "";
    }
  });
};

// An authorized request; a 401 renews once and tries again.
export const cloudRequest = async (path, options = {}) => {
  const token = await getAccessToken();
  if (!token) throw new CloudError(401, "signed-out", "Sign in first.");
  try {
    return await request(path, { ...options, token });
  } catch (error) {
    if (!(error instanceof CloudError) || error.status !== 401) throw error;
    const current = readStored();
    if (current) save({ ...current, access: "", accessExp: 0 });
    const again = await getAccessToken();
    if (!again) throw new CloudError(401, "signed-out", "Your session ended. Sign in again.");
    return request(path, { ...options, token: again });
  }
};

// The server's public settings: Google on or off, the Turnstile site key,
// whether an address must be verified, the appeal contact, the sync quota.
let configPromise = null;
export const cloudConfig = () => {
  if (!configPromise) {
    configPromise = request("/v1/config").catch((error) => {
      configPromise = null;
      throw error;
    });
  }
  return configPromise;
};

// --- Signing up and in -----------------------------------------------------------

const cleanEmail = (email) => String(email ?? "").trim().toLowerCase();

// A new email account. Returns the recovery code, which the screen shows once:
// nothing else can open the vault after a forgotten password.
export const signUp = async ({ email, password, displayName, turnstile = "", onProgress } = {}) => {
  const { DEFAULT_KDF, deriveFromPassword, newRecoveryCode, newSalt, newVaultKey, recoveryKeys, vaultProof, wrapVaultKey } = await loadCrypto();
  const salt = newSalt();
  const kdf = DEFAULT_KDF;
  const { authKey, kek } = await deriveFromPassword(password, salt, kdf, { onProgress });
  const vaultKey = newVaultKey();
  const recovery = newRecoveryCode();
  const rk = recoveryKeys(recovery.bytes);
  const answer = await request("/v1/auth/signup", {
    method: "POST",
    body: {
      email: cleanEmail(email),
      displayName: String(displayName ?? "").trim(),
      authKey,
      salt,
      kdf,
      vault: { wrappedByPassword: wrapVaultKey(kek, vaultKey), wrappedByRecovery: wrapVaultKey(rk.kek, vaultKey), recoveryAuth: rk.auth, proof: vaultProof(vaultKey) },
      turnstile,
      device: deviceLabel(),
    },
  });
  adopt(answer, { keepVault: false });
  saveVaultKey(vaultKey);
  return { recoveryCode: recovery.code };
};

export const signIn = async ({ email, password, turnstile = "", onProgress } = {}) => {
  const { deriveFromPassword, unwrapVaultKey } = await loadCrypto();
  const pre = await request("/v1/auth/prelogin", { method: "POST", body: { email: cleanEmail(email) } });
  const { authKey, kek } = await deriveFromPassword(password, pre.salt, pre.kdf, { onProgress });
  const answer = await request("/v1/auth/login", { method: "POST", body: { email: cleanEmail(email), authKey, turnstile, device: deviceLabel() } });
  adopt(answer, { keepVault: false });
  if (answer.vault?.wrappedByPassword) saveVaultKey(unwrapVaultKey(kek, answer.vault.wrappedByPassword));
  return { account: answer.account };
};

// A forgotten password: the recovery code opens the vault, and a new password
// wraps it again. Every other device is signed out.
export const recoverAccount = async ({ email, recoveryCode, newPassword, turnstile = "", onProgress } = {}) => {
  const { DEFAULT_KDF, deriveFromPassword, newSalt, parseRecoveryCode, recoveryKeys, unwrapVaultKey, wrapVaultKey } = await loadCrypto();
  const bytes = parseRecoveryCode(recoveryCode);
  if (!bytes) throw new CloudError(400, "bad-code", "That is not a recovery code: it has 32 letters and numbers.");
  const rk = recoveryKeys(bytes);
  const start = await request("/v1/auth/recover/start", { method: "POST", body: { email: cleanEmail(email), recoveryAuth: rk.auth, turnstile } });
  const vaultKey = unwrapVaultKey(rk.kek, start.wrappedByRecovery);
  const salt = newSalt();
  const { authKey, kek } = await deriveFromPassword(newPassword, salt, DEFAULT_KDF, { onProgress });
  const answer = await request("/v1/auth/recover/finish", {
    method: "POST",
    body: { resetToken: start.resetToken, authKey, salt, kdf: DEFAULT_KDF, wrappedByPassword: wrapVaultKey(kek, vaultKey), device: deviceLabel() },
  });
  adopt(answer, { keepVault: false });
  saveVaultKey(vaultKey);
  return { account: answer.account };
};

// Google: the code the redirect brought back (google.js), traded for a session.
// A first sign-in makes the vault and returns its recovery code; on another
// device the vault stays locked until the passphrase or the code opens it.
export const finishGoogleSignIn = async ({ code, verifier, redirectUri }) => {
  const { newRecoveryCode, newVaultKey, recoveryKeys, vaultProof, wrapVaultKey } = await loadCrypto();
  const answer = await request("/v1/auth/google", { method: "POST", body: { code, verifier, redirectUri, device: deviceLabel() } });
  adopt(answer, { keepVault: false });
  if (answer.vault?.exists) return { account: answer.account, recoveryCode: "" };
  const vaultKey = newVaultKey();
  const recovery = newRecoveryCode();
  const rk = recoveryKeys(recovery.bytes);
  const made = await cloudRequest("/v1/vault", { method: "POST", body: { wrappedByRecovery: wrapVaultKey(rk.kek, vaultKey), recoveryAuth: rk.auth, proof: vaultProof(vaultKey) } });
  save({ ...stored, account: made.account ?? { ...stored.account, vault: { exists: true } } });
  saveVaultKey(vaultKey);
  return { account: stored.account, recoveryCode: recovery.code };
};

// --- The vault on this device ----------------------------------------------------

export const unlockWithRecoveryCode = async (recoveryCode) => {
  const { parseRecoveryCode, recoveryKeys, unwrapVaultKey } = await loadCrypto();
  const bytes = parseRecoveryCode(recoveryCode);
  if (!bytes) throw new CloudError(400, "bad-code", "That is not a recovery code: it has 32 letters and numbers.");
  const rk = recoveryKeys(bytes);
  const answer = await cloudRequest("/v1/vault/recovery", { method: "POST", body: { recoveryAuth: rk.auth } });
  saveVaultKey(unwrapVaultKey(rk.kek, answer.wrappedByRecovery));
};

export const unlockWithPassphrase = async (passphrase, { onProgress } = {}) => {
  const { deriveFromPassword, unwrapVaultKey } = await loadCrypto();
  const answer = await cloudRequest("/v1/vault");
  if (!answer.wrappedByPassphrase) throw new CloudError(404, "no-passphrase", "This account has no vault passphrase. Use your recovery code.");
  const { kek } = await deriveFromPassword(passphrase, answer.passphraseSalt, answer.kdf, { onProgress });
  saveVaultKey(unwrapVaultKey(kek, answer.wrappedByPassphrase));
};

// A Google player's own passphrase for opening the vault on a new device.
export const setVaultPassphrase = async (passphrase, { onProgress } = {}) => {
  const { DEFAULT_KDF, deriveFromPassword, newSalt, vaultProof, wrapVaultKey } = await loadCrypto();
  const key = readVaultKey();
  if (!key) throw new CloudError(409, "vault-locked", "Open your vault on this device first.");
  const salt = newSalt();
  const { kek } = await deriveFromPassword(passphrase, salt, DEFAULT_KDF, { onProgress });
  await cloudRequest("/v1/vault/passphrase", { method: "POST", body: { wrappedByPassphrase: wrapVaultKey(kek, key), passphraseSalt: salt, kdf: DEFAULT_KDF, proof: vaultProof(key) } });
};

// A new recovery code in place of the old one (which stops working).
export const replaceRecoveryCode = async () => {
  const { newRecoveryCode, recoveryKeys, vaultProof, wrapVaultKey } = await loadCrypto();
  const key = readVaultKey();
  if (!key) throw new CloudError(409, "vault-locked", "Open your vault on this device first.");
  const recovery = newRecoveryCode();
  const rk = recoveryKeys(recovery.bytes);
  await cloudRequest("/v1/vault/recovery-code", { method: "POST", body: { wrappedByRecovery: wrapVaultKey(rk.kek, key), recoveryAuth: rk.auth, proof: vaultProof(key) } });
  return { recoveryCode: recovery.code };
};

export const changePassword = async ({ currentPassword, newPassword, onProgress } = {}) => {
  const { DEFAULT_KDF, deriveFromPassword, newSalt, wrapVaultKey } = await loadCrypto();
  const key = readVaultKey();
  if (!key) throw new CloudError(409, "vault-locked", "Open your vault on this device first.");
  const email = stored?.account?.email;
  const pre = await request("/v1/auth/prelogin", { method: "POST", body: { email } });
  const current = await deriveFromPassword(currentPassword, pre.salt, pre.kdf, { onProgress });
  const salt = newSalt();
  const next = await deriveFromPassword(newPassword, salt, DEFAULT_KDF, { onProgress });
  const answer = await cloudRequest("/v1/auth/password", {
    method: "POST",
    body: { authKey: current.authKey, newAuthKey: next.authKey, salt, kdf: DEFAULT_KDF, wrappedByPassword: wrapVaultKey(next.kek, key), device: deviceLabel() },
  });
  adopt(answer);
};

// --- The account itself ----------------------------------------------------------

export const refreshAccount = async () => {
  const answer = await cloudRequest("/v1/account");
  if (stored) save({ ...stored, account: answer.account });
  state = { ...state, checked: true };
  emit();
  return answer.account;
};

export const updateAccount = async (patch) => {
  const answer = await cloudRequest("/v1/account", { method: "PATCH", body: patch });
  if (stored) save({ ...stored, account: answer.account });
  // The display name is in the access token: a new one carries the new name.
  if (stored) save({ ...stored, access: "", accessExp: 0 });
  return answer.account;
};

export const acknowledgeWarning = async () => {
  const answer = await cloudRequest("/v1/account/warning", { method: "DELETE" });
  if (stored) save({ ...stored, account: answer.account });
};

export const listDevices = async () => (await cloudRequest("/v1/account/devices")).devices ?? [];
export const revokeDevice = async (id) => cloudRequest(`/v1/account/devices/${encodeURIComponent(id)}`, { method: "DELETE" });

// Deletes the account and everything the server holds of it. A password
// account proves the password once more.
export const deleteAccount = async ({ password = "", onProgress } = {}) => {
  const { deriveFromPassword } = await loadCrypto();
  let authKey = "";
  if (stored?.account?.provider === "password") {
    const pre = await request("/v1/auth/prelogin", { method: "POST", body: { email: stored.account.email } });
    ({ authKey } = await deriveFromPassword(password, pre.salt, pre.kdf, { onProgress }));
  }
  await cloudRequest("/v1/account", { method: "DELETE", body: { authKey, confirm: "delete" } });
  dropSession();
};

// Signs this device out. Everything saved on it stays.
export const signOut = async () => {
  const current = readStored();
  if (current?.refresh) {
    try {
      await request("/v1/auth/logout", { method: "POST", body: { refresh: current.refresh } });
    } catch {
      // the session lapses on its own
    }
  }
  dropSession();
};
