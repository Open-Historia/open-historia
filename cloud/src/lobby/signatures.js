/*! Open Historia — checking what a host signed, with WebCrypto © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A room in the listing is registered and changed only with a signature by its
// host key, the same Ed25519 key the game already signs its answers with
// (src/multiplayer/identity.js). The signature covers the room id, a timestamp
// and a hash of the whole room, so it cannot be moved to another room, replayed
// long after, or kept while the room's details are swapped underneath it.
//
// The bytes signed are identity.js's signedMessage, byte for byte:
//
//   "oh-mp/v1/room" \n roomId \n ts \n sha256hex(canonicalJson(room))
//
// canonicalJson is JSON with every object's keys sorted, so a room hashes the
// same whatever order its keys were written in, on whichever side. Anything
// that makes a room to sign must produce exactly these bytes; the game's
// client does it with the same function as this one.
//
// This is server-mp/src/signatures.js on WebCrypto instead of node:crypto, so
// it runs in a Worker as it does in Node's tests. WebCrypto's digest and
// verify return promises, so roomIdFor, roomDigest, roomMessage and the
// verifiers are async here; lobby.js keeps every check that needs none of them
// before the ones that do.
//
// The host key and the signature must be canonical base64url (the one
// encoding of their bytes): a second spelling of the same key would otherwise
// count as a different host key.

import { decodeKey, sha256Hex } from "../tokens.js";

const encoder = new TextEncoder();

// What JSON.stringify leaves out of an object (and writes as null in a list).
const skipped = (value) => value === undefined || typeof value === "function" || typeof value === "symbol";

// JSON.stringify's output, but with object keys in sorted order (by UTF-16
// code units, Array.prototype.sort's default) at every depth. Meant for plain
// JSON values, which is what a validated message is.
export const canonicalJson = (value) => {
  if (skipped(value)) throw new TypeError("canonicalJson: not a JSON value.");
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => (skipped(item) ? "null" : canonicalJson(item))).join(",")}]`;
  const parts = [];
  for (const key of Object.keys(value).sort()) {
    if (!skipped(value[key])) parts.push(`${JSON.stringify(key)}:${canonicalJson(value[key])}`);
  }
  return `{${parts.join(",")}}`;
};

export { sha256Hex };

export const roomDigest = (room) => sha256Hex(canonicalJson(room));

// identity.js's signedMessage: a purpose label, then the fields in order, one
// per line, as UTF-8 bytes. A field may not hold a line break, so no two
// different field lists make the same message.
export const signedMessage = (label, fields) => {
  for (const field of fields) {
    if (/[\r\n]/.test(String(field))) throw new TypeError("A signed field may not contain a line break.");
  }
  return encoder.encode([`oh-mp/v1/${label}`, ...fields.map(String)].join("\n"));
};

export const roomMessage = async (roomId, ts, room) => signedMessage("room", [roomId, ts, await roomDigest(room)]);

// A public room's id is not chosen, it is derived: the first 16 bytes (32 hex)
// of the SHA-256 of
//
//   "oh-mp/v1/room-id" \n hostKey \n nonce
//
// where nonce (32 hex, in the ROOM) lets one host key hold different rooms.
// So an id belongs to one host key for good: when a room is gone (an unhost,
// its grace run out, a ban), nobody else can register a room under its id and
// inherit the players who kept it, and a joiner can check a listed id against
// the listed key itself.
export const roomIdFor = async (hostKey, nonce) => (await sha256Hex(signedMessage("room-id", [hostKey, nonce]))).slice(0, 32);

// Imported keys, by their text, so a host that updates its room every time a
// player comes or goes does not import its key each time. Bounded; a key that
// fails to import is not kept.
const imported = new Map();
const MAX_IMPORTED = 256;
const importHostKey = (text, bytes) => {
  let key = imported.get(text);
  if (!key) {
    key = crypto.subtle.importKey("raw", bytes, { name: "Ed25519" }, false, ["verify"]);
    imported.set(text, key);
    if (imported.size > MAX_IMPORTED) imported.delete(imported.keys().next().value);
  }
  return key;
};

// False for anything malformed as well as for a wrong signature, never thrown.
export const verifySignature = async (publicKey, message, signature) => {
  const key = typeof publicKey === "string" ? decodeKey(publicKey, 32) : null;
  const sig = typeof signature === "string" ? decodeKey(signature, 64) : null;
  if (!key || !sig) return false;
  try {
    return await crypto.subtle.verify({ name: "Ed25519" }, await importHostKey(publicKey, key), sig, message);
  } catch {
    imported.delete(publicKey);
    return false;
  }
};

// A host message's signature: by room.hostKey, over the room, its id and ts.
export const verifyRoom = async ({ room, ts, sig }) => {
  try {
    return await verifySignature(room.hostKey, await roomMessage(room.roomId, ts, room), sig);
  } catch {
    return false;
  }
};
