/*! Open Historia — signed access tokens, refresh tokens and the small crypto helpers of the cloud © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An access token is a JWT (HS256) the Worker and the lobby's Durable Object
// both check with OH_SESSION_SECRET, without a database read:
//
//   { sub: account id, name: display name, role: "user" | "mod" | "admin",
//     tv: token version, iat, exp,
//     mb?: multiplayer ban until (unix seconds; PERMANENT for good), mbr?: its reason,
//     mm?: multiplayer mute until (unix seconds; PERMANENT for good) }
//
// It lives OH_ACCESS_TTL_SECONDS (30 minutes). A ban or a mute is read again
// from the database at every refresh, so a token carries the state of the
// account as of its making; the lobby also keeps its own list of the bans
// moderators made since (lobby/LobbyDO.js), so a ban reaches an open socket at
// once.
//
// A refresh token is opaque: 32 random bytes, kept only as a SHA-256 in D1
// (sessions.token_hash), rotated at every use. A refresh token used a second
// time means it was copied: the whole session is revoked.
//
// WebCrypto only, so this runs the same in a Worker and in Node's tests.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PERMANENT = 253_402_300_799; // 9999-12-31T23:59:59Z, "for good"

export const toBase64Url = (input) => {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const fromBase64Url = (text) => {
  const clean = String(text ?? "");
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new TypeError("not base64url");
  const padded = clean.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((clean.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
};

// Exactly `length` bytes of canonical base64url, or null.
export const decodeKey = (text, length) => {
  try {
    const bytes = fromBase64Url(text);
    return bytes.length === length && toBase64Url(bytes) === text ? bytes : null;
  } catch {
    return null;
  }
};

export const randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));
export const randomToken = (length = 32) => toBase64Url(randomBytes(length));
// A public account id: "a" and 12 random bytes in hex, never derived from anything.
export const newAccountId = () => `a${toHex(randomBytes(12))}`;
export const newId = (prefix = "") => `${prefix}${toHex(randomBytes(10))}`;

export const toHex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const sha256 = async (input) => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof input === "string" ? encoder.encode(input) : input));
export const sha256Hex = async (input) => toHex(await sha256(input));

const hmacKeys = new Map();
const hmacKey = (secret, hash = "SHA-256") => {
  const id = `${hash}\n${secret}`;
  if (!hmacKeys.has(id)) {
    hmacKeys.set(id, crypto.subtle.importKey("raw", typeof secret === "string" ? encoder.encode(secret) : secret, { name: "HMAC", hash }, false, ["sign"]));
    if (hmacKeys.size > 16) hmacKeys.delete(hmacKeys.keys().next().value);
  }
  return hmacKeys.get(id);
};

export const hmac = async (secret, message, hash = "SHA-256") =>
  new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret, hash), typeof message === "string" ? encoder.encode(message) : message));

// Equal bytes, in a time that does not depend on where they differ.
export const sameBytes = (a, b) => {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
};
export const sameText = (a, b) => sameBytes(encoder.encode(String(a ?? "")), encoder.encode(String(b ?? "")));

// What the server keeps of a client's auth key (or recovery proof): an HMAC
// under the server's pepper. The auth key is itself the output of Argon2id on
// the device, so a leaked table is no shortcut to anyone's password, and the
// pepper (a secret, never in the database) makes it useless on its own.
export const verifierOf = async (pepper, label, key) => toBase64Url(await hmac(pepper, `oh/v1/${label}\n${key}`));

const HEADER = toBase64Url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));

export const signJwt = async (secret, claims) => {
  const body = toBase64Url(encoder.encode(JSON.stringify(claims)));
  const signature = toBase64Url(await hmac(secret, `${HEADER}.${body}`));
  return `${HEADER}.${body}.${signature}`;
};

// The claims of a token this secret signed that has not expired, or null.
export const verifyJwt = async (secret, token, nowSeconds = Math.floor(Date.now() / 1000)) => {
  if (typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== HEADER) return null;
  try {
    const expected = await hmac(secret, `${parts[0]}.${parts[1]}`);
    if (!sameBytes(expected, fromBase64Url(parts[2]))) return null;
    const claims = JSON.parse(decoder.decode(fromBase64Url(parts[1])));
    if (!claims || typeof claims !== "object" || typeof claims.sub !== "string") return null;
    if (!Number.isFinite(claims.exp) || claims.exp <= nowSeconds) return null;
    return claims;
  } catch {
    return null;
  }
};

// The bearer token of a request (Authorization: Bearer …), or "".
export const bearerOf = (request) => {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
};

// The access token a WebSocket upgrade carries in Sec-WebSocket-Protocol
// ("oh-lobby.v1, bearer.<token>"): a browser cannot set any other header on a
// socket, and a query string ends up in logs.
export const LOBBY_PROTOCOL = "oh-lobby.v1";
export const socketBearerOf = (request) => {
  const offered = String(request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((entry) => entry.trim());
  if (!offered.includes(LOBBY_PROTOCOL)) return "";
  const bearer = offered.find((entry) => entry.startsWith("bearer."));
  return bearer ? bearer.slice("bearer.".length) : "";
};

// Whether a ban or mute stamp (unix seconds) is in force now.
export const inForce = (until, nowSeconds = Math.floor(Date.now() / 1000)) => Number.isFinite(Number(until)) && Number(until) > nowSeconds;
