/*! Open Historia — the account's keys and the vault's encryption, on the device © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Everything a player syncs is encrypted here, before it leaves the device,
// under a key the server never sees. The owner's decision (2026-12-01): sync is
// end to end encrypted, a forgotten password is recovered with a recovery code
// the player keeps, and there is NO master key anywhere that could open every
// player's vault (the accounts of 2026-09 had one; this design has none).
//
// The keys:
//
//   password ──Argon2id(salt, m=19 MiB, t=2)──► master
//   master ──HKDF "auth"──► authKey      sent at sign-in; the server keeps only
//                                         an HMAC of it under its own pepper
//   master ──HKDF "kek"───► password KEK never leaves the device
//
//   vault key: 32 random bytes made on the first device. The server keeps it
//   only wrapped (XChaCha20-Poly1305):
//     - under the password KEK (email accounts),
//     - under the recovery KEK, from the recovery code (every account),
//     - under a vault passphrase's KEK, if a Google player sets one.
//   recovery code: 20 random bytes as 32 Crockford base32 letters, shown once.
//     code ──HKDF "recovery-auth"──► proof the server checks before it hands
//                                      out the recovery-wrapped vault key
//     code ──HKDF "recovery-kek"───► the key that unwraps it
//
//   From the vault key (HKDF, each its own label):
//     item ids   HMAC: a game is never named to the server, only "item 9f…";
//     chunk ids  HMAC of a chunk's plain bytes: the same bytes upload once
//                (content addressed), and the server cannot test a guess;
//     chunk key  XChaCha20-Poly1305 of each compressed chunk;
//     meta key   the same for an item's description (its kind, name, parts);
//     CDC seed   the gear table that cuts chunks (sync/cdc.js), so where a
//                chunk ends tells the server nothing about what is in it.
//
// @noble only, no WebCrypto: the Android app is served from http://, where a
// WebView has no crypto.subtle (the same reason src/multiplayer/identity.js
// uses @noble/curves).

import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const utf8 = (text) => encoder.encode(String(text ?? ""));
export const fromUtf8 = (bytes) => decoder.decode(bytes);

// The work a password costs: OWASP's floor for Argon2id. About half a second
// on a desktop, two or three on a phone, once per sign-in. Kept with the
// account so it can be raised later without locking anyone out.
export const DEFAULT_KDF = Object.freeze({ alg: "argon2id", m: 19_456, t: 2, p: 1 });
// The floor is the default: the server is who hands these back at sign-in,
// and in an end-to-end model the server is the one not trusted. A server
// answering cheaper settings would get an auth key it could guess passwords
// from faster. So weaker settings are refused, never followed; the floor
// only ever rises (cloud/src/auth.js holds sign-ups to the same).
const KDF_LIMITS = Object.freeze({ m: [DEFAULT_KDF.m, 262_144], t: [DEFAULT_KDF.t, 10], p: [1, 4] });

export const randomBytes = (length) => {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
};

export const toBase64Url = (bytes) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const fromBase64Url = (text) => {
  const clean = String(text ?? "");
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new TypeError("not base64url");
  const binary = atob(clean.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((clean.length + 3) % 4));
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
};
export const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const derive = (secret, label, length = 32) => hkdf(sha256, secret, undefined, utf8(`oh/v1/${label}`), length);

// A password as the same bytes on every device: Unicode NFKC, as typed
// otherwise (spaces count). A password is never trimmed or case-folded.
export const normalizePassword = (password) => String(password ?? "").normalize("NFKC");

export const checkedKdf = (kdf) => {
  const source = kdf && typeof kdf === "object" ? kdf : DEFAULT_KDF;
  if (source.alg !== "argon2id") throw new Error("This account uses a key derivation this version does not know. Update Open Historia.");
  const value = {};
  for (const [name, [min, max]] of Object.entries(KDF_LIMITS)) {
    const number = Number(source[name]);
    if (!Number.isInteger(number) || number < min || number > max) throw new Error("This account's key settings are out of range.");
    value[name] = number;
  }
  return { alg: "argon2id", ...value };
};

// The two keys a password gives: what proves it to the server (authKey,
// base64url) and what wraps the vault key (kek, bytes). `onProgress` gets 0..1.
export const deriveFromPassword = async (password, saltBase64, kdf = DEFAULT_KDF, { onProgress } = {}) => {
  const params = checkedKdf(kdf);
  const salt = fromBase64Url(saltBase64);
  if (salt.length < 16) throw new Error("The account's salt is too short.");
  const master = await argon2idAsync(utf8(normalizePassword(password)), salt, {
    t: params.t,
    m: params.m,
    p: params.p,
    dkLen: 32,
    asyncTick: 20,
    onProgress,
  });
  const out = { authKey: toBase64Url(derive(master, "auth")), kek: derive(master, "kek") };
  master.fill(0);
  return out;
};

export const newSalt = () => toBase64Url(randomBytes(16));
export const newVaultKey = () => randomBytes(32);

const VAULT_AAD = utf8("oh/v1/vault");

// nonce (24) || ciphertext+tag, as base64url.
export const wrapVaultKey = (kek, vaultKey) => {
  const nonce = randomBytes(24);
  const sealed = xchacha20poly1305(kek, nonce, VAULT_AAD).encrypt(vaultKey);
  const out = new Uint8Array(24 + sealed.length);
  out.set(nonce);
  out.set(sealed, 24);
  return toBase64Url(out);
};

export class WrongKeyError extends Error {}

export const unwrapVaultKey = (kek, wrapped) => {
  let bytes;
  try {
    bytes = fromBase64Url(wrapped);
  } catch {
    throw new WrongKeyError("The stored vault key is damaged.");
  }
  if (bytes.length !== 24 + 32 + 16) throw new WrongKeyError("The stored vault key is damaged.");
  try {
    return xchacha20poly1305(kek, bytes.subarray(0, 24), VAULT_AAD).decrypt(bytes.subarray(24));
  } catch {
    throw new WrongKeyError("That key does not open this vault.");
  }
};

// --- The recovery code ----------------------------------------------------------

// Crockford's base32: no I, L, O or U, so nothing reads as another letter.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const READ_AS = { I: "1", L: "1", O: "0", U: "V" };
const CODE_BYTES = 20;

const toBase32 = (bytes) => {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

const fromBase32 = (text) => {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
};

// "7F3K-…" in eight groups of four.
export const formatRecoveryCode = (bytes) => toBase32(bytes).match(/.{1,4}/g).join("-");

export const newRecoveryCode = () => {
  const bytes = randomBytes(CODE_BYTES);
  return { bytes, code: formatRecoveryCode(bytes) };
};

// The code's bytes from what a player typed (case, spaces and dashes aside,
// I/L read as 1 and O as 0), or null when it cannot be one.
export const parseRecoveryCode = (text) => {
  const clean = String(text ?? "").toUpperCase().replace(/[\s-]+/g, "").replace(/[ILOU]/g, (char) => READ_AS[char]);
  if (clean.length !== 32) return null;
  const bytes = fromBase32(clean);
  return bytes && bytes.length === CODE_BYTES ? bytes : null;
};

// The code is 160 random bits: no slow hashing is needed to make it safe.
export const recoveryKeys = (codeBytes) => ({
  auth: toBase64Url(derive(codeBytes, "recovery-auth")),
  kek: derive(codeBytes, "recovery-kek"),
});

// --- What the vault key gives ----------------------------------------------------

export const vaultKeys = (vaultKey) => {
  if (!(vaultKey instanceof Uint8Array) || vaultKey.length !== 32) throw new TypeError("A vault key is 32 bytes.");
  return Object.freeze({
    itemId: derive(vaultKey, "sync/item-id"),
    chunkId: derive(vaultKey, "sync/chunk-id"),
    chunk: derive(vaultKey, "sync/chunk"),
    meta: derive(vaultKey, "sync/meta"),
    cdc: derive(vaultKey, "sync/cdc"),
    // A short, stable name for this vault, so a device can tell two vaults
    // apart without keeping the key in the open (never sent anywhere).
    check: toHex(derive(vaultKey, "check", 8)),
  });
};

// What proves to the server that a request comes from a device holding the
// vault key, without the key: replacing the recovery code or setting a
// passphrase needs it, so a stolen session alone cannot swap a wrapping for
// garbage and lock the player out of their own vault.
export const vaultProof = (vaultKey) => toBase64Url(derive(vaultKey, "vault-proof"));

// An item's id on the server: "game\nmy-campaign" becomes 32 hex letters.
export const itemIdFor = (keys, kind, localId) => toHex(hmac(sha256, keys.itemId, utf8(`${kind}\n${localId}`)).subarray(0, 16));

// A chunk's id: 18 bytes of an HMAC of its plain bytes, as 24 base64url letters.
export const chunkIdFor = (keys, plain) => toBase64Url(hmac(sha256, keys.chunkId, plain).subarray(0, 18));

const sealed = (key, aad, plain) => {
  const nonce = randomBytes(24);
  const body = xchacha20poly1305(key, nonce, aad).encrypt(plain);
  const out = new Uint8Array(24 + body.length);
  out.set(nonce);
  out.set(body, 24);
  return out;
};
const opened = (key, aad, data) => {
  if (!(data instanceof Uint8Array) || data.length < 24 + 16) throw new WrongKeyError("A synced piece is damaged.");
  try {
    return xchacha20poly1305(key, data.subarray(0, 24), aad).decrypt(data.subarray(24));
  } catch {
    throw new WrongKeyError("A synced piece could not be opened with this vault's key.");
  }
};

// A chunk is sealed with its own id as associated data, so the server cannot
// hand one chunk back in place of another.
export const sealChunk = (keys, id, bytes) => sealed(keys.chunk, utf8(`chunk\n${id}`), bytes);
export const openChunk = (keys, id, data) => opened(keys.chunk, utf8(`chunk\n${id}`), data);

// An item's description (kind, local id, name, parts), bound to its item id.
export const sealMeta = (keys, itemId, value) => toBase64Url(sealed(keys.meta, utf8(`meta\n${itemId}`), utf8(JSON.stringify(value))));
export const openMeta = (keys, itemId, text) => JSON.parse(fromUtf8(opened(keys.meta, utf8(`meta\n${itemId}`), fromBase64Url(text))));
