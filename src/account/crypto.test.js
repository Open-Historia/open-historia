/*! Open Historia — the account's keys and the vault's encryption: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/crypto.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WrongKeyError,
  chunkIdFor,
  deriveFromPassword,
  formatRecoveryCode,
  itemIdFor,
  newRecoveryCode,
  newSalt,
  newVaultKey,
  openChunk,
  openMeta,
  parseRecoveryCode,
  recoveryKeys,
  sealChunk,
  sealMeta,
  unwrapVaultKey,
  utf8,
  vaultKeys,
  vaultProof,
  wrapVaultKey,
} from "./crypto.js";

// Cheap parameters for tests (the floor the code accepts); the real ones are DEFAULT_KDF.
// The floor the device accepts (crypto.js KDF_LIMITS): the cheapest a test can be.
const FAST = { alg: "argon2id", m: 19_456, t: 2, p: 1 };

test("a password derives the same keys from the same salt, and different ones otherwise", async () => {
  const salt = newSalt();
  const a = await deriveFromPassword("correct horse", salt, FAST);
  const b = await deriveFromPassword("correct horse", salt, FAST);
  const c = await deriveFromPassword("correct horsf", salt, FAST);
  const d = await deriveFromPassword("correct horse", newSalt(), FAST);
  assert.equal(a.authKey, b.authKey);
  assert.deepEqual(a.kek, b.kek);
  assert.notEqual(a.authKey, c.authKey);
  assert.notEqual(a.authKey, d.authKey);
  // What is sent (authKey) and what wraps the vault (kek) are different keys.
  assert.notEqual(a.authKey, Buffer.from(a.kek).toString("base64url"));
});

test("a password is the same in any Unicode form, and never trimmed", async () => {
  const salt = newSalt();
  const composed = await deriveFromPassword("Café", salt, FAST);
  const decomposed = await deriveFromPassword("Café", salt, FAST);
  const spaced = await deriveFromPassword("Café ", salt, FAST);
  assert.equal(composed.authKey, decomposed.authKey);
  assert.notEqual(composed.authKey, spaced.authKey);
});

test("the vault key round-trips under the right key and fails under any other", async () => {
  const vault = newVaultKey();
  const salt = newSalt();
  const { kek } = await deriveFromPassword("hunter2hunter2", salt, FAST);
  const wrapped = wrapVaultKey(kek, vault);
  assert.deepEqual(unwrapVaultKey(kek, wrapped), vault);
  const { kek: wrong } = await deriveFromPassword("hunter2hunter3", salt, FAST);
  assert.throws(() => unwrapVaultKey(wrong, wrapped), WrongKeyError);
  // Two wrappings of one key never look alike (a fresh nonce each time).
  assert.notEqual(wrapVaultKey(kek, vault), wrapped);
});

test("a recovery code opens the vault, read however the player types it", () => {
  const vault = newVaultKey();
  const { bytes, code } = newRecoveryCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  const wrapped = wrapVaultKey(recoveryKeys(bytes).kek, vault);
  for (const typed of [code, code.toLowerCase(), code.replace(/-/g, " "), code.replace(/-/g, ""), ` ${code} `]) {
    const parsed = parseRecoveryCode(typed);
    assert.ok(parsed, typed);
    assert.deepEqual(unwrapVaultKey(recoveryKeys(parsed).kek, wrapped), vault);
  }
  // I, L and O are read as the digits they look like.
  const withLookalikes = code.replace(/1/g, "l").replace(/0/g, "O");
  assert.deepEqual(parseRecoveryCode(withLookalikes), bytes);
  assert.equal(parseRecoveryCode(code.slice(0, -1)), null);
  assert.equal(parseRecoveryCode("not a code"), null);
  // The proof sent to the server is not the key that unwraps.
  const keys = recoveryKeys(bytes);
  assert.notEqual(keys.auth, Buffer.from(keys.kek).toString("base64url"));
  assert.equal(formatRecoveryCode(bytes), code);
});

test("a wrong recovery code does not open the vault", () => {
  const vault = newVaultKey();
  const right = newRecoveryCode();
  const wrong = newRecoveryCode();
  const wrapped = wrapVaultKey(recoveryKeys(right.bytes).kek, vault);
  assert.throws(() => unwrapVaultKey(recoveryKeys(wrong.bytes).kek, wrapped), WrongKeyError);
});

test("chunks are named by keyed hashes and sealed to their own name", () => {
  const keys = vaultKeys(newVaultKey());
  const other = vaultKeys(newVaultKey());
  const plain = utf8("{\"world\":\"Europe 1914\"}");
  const id = chunkIdFor(keys, plain);
  assert.match(id, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(chunkIdFor(keys, plain), id, "content addressed: the same bytes, the same id");
  assert.notEqual(chunkIdFor(other, plain), id, "another vault cannot compute this id");
  const sealed = sealChunk(keys, id, plain);
  assert.deepEqual(openChunk(keys, id, sealed), plain);
  assert.throws(() => openChunk(other, id, sealed), WrongKeyError);
  // Handed back under another chunk's name, it does not open.
  assert.throws(() => openChunk(keys, chunkIdFor(keys, utf8("x")), sealed), WrongKeyError);
  const tampered = sealed.slice();
  tampered[30] ^= 1;
  assert.throws(() => openChunk(keys, id, tampered), WrongKeyError);
});

test("an item's description is sealed to its item id", () => {
  const keys = vaultKeys(newVaultKey());
  const itemA = itemIdFor(keys, "game", "my-campaign");
  const itemB = itemIdFor(keys, "game", "another");
  assert.match(itemA, /^[0-9a-f]{32}$/);
  assert.notEqual(itemA, itemB);
  const meta = { kind: "game", id: "my-campaign", name: "Habsburg Ascendant", parts: [] };
  const sealed = sealMeta(keys, itemA, meta);
  assert.deepEqual(openMeta(keys, itemA, sealed), meta);
  assert.throws(() => openMeta(keys, itemB, sealed), WrongKeyError);
  assert.ok(!sealed.includes("Habsburg"));
});

test("the vault proof is stable for a key and differs between keys", () => {
  const key = newVaultKey();
  assert.equal(vaultProof(key), vaultProof(key));
  assert.notEqual(vaultProof(key), vaultProof(newVaultKey()));
  assert.notEqual(vaultProof(key), Buffer.from(key).toString("base64url"));
});

test("M5: weaker key settings than the default, which only a malicious server would send, are refused", async () => {
  const salt = Buffer.alloc(16, 1).toString("base64url");
  await assert.rejects(deriveFromPassword("a password", salt, { alg: "argon2id", m: 8_192, t: 1, p: 1 }), /out of range/);
  await assert.rejects(deriveFromPassword("a password", salt, { alg: "argon2id", m: 19_456, t: 1, p: 1 }), /out of range/);
  await assert.rejects(deriveFromPassword("a password", salt, { alg: "argon2id", m: 16_384, t: 2, p: 1 }), /out of range/);
});
