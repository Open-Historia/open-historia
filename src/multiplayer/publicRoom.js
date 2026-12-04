/*! Open Historia — a public lobby's room: its id, its secret, its invite and its signed listing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A private game is found with an invite token the host hands out (invite.js):
// a random room id and a random room secret. A public game is found in the
// lobby's listing instead (signaling/lobbyServer.js), so everything a joiner
// needs must follow from the listing row, and the room's parts are derived,
// not drawn:
//
//   room id      the first 32 hex of sha256("oh-mp/v1/room-id" \n hostKey \n nonce),
//                as the lobby checks it (server-mp/src/signatures.js roomIdFor):
//                an id belongs to one host key for good, so nobody else can
//                register a room under it and inherit the players who kept it
//   room secret  open room:     sha256("oh-mp/v1/public-room" \n roomId)
//                password room: HKDF-SHA256(password, salt roomId), so only
//                someone with the password can make the join proof the host
//                checks inside the data channel (invite.js joinProof). The
//                lobby never learns the password: it only lists that there is one
//
// With those, publicInviteFor writes an ordinary "oh1-" token, and the session
// code that joins private games (session/host.js, session/client.js) joins a
// public one unchanged. An open room's secret is no secret, since anyone can
// read its id from the listing: what keeps a public room to signed-in players
// is the lobby itself, which takes signaling only from an account.
//
// Pure: no storage but what it is handed, no network, no clock but `ts`.
// Hashing is @noble's, not WebCrypto, which the Android app's insecure origin
// lacks (identity.js).

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, fromBase64Url, fromHex, randomBytes, toBase64Url, toHex, utf8 } from "./bytes.js";
import { signFields, signedMessage } from "./identity.js";
import { parseInvite } from "./invite.js";
import { B64URL, HEX_ID, NAME, bool, int, num, obj, str, validate } from "./protocol/validate.js";

// What the lobby accepts as a ROOM, line for line with server-mp's
// src/schemas.js ROOM (which the Durable Object copies). A room that would be
// refused is caught here, before it is signed and sent: the lobby counts a
// malformed message as a strike against the socket.
const LANGUAGE_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const GAME_VERSION = str(40, { min: 1, pattern: /^[0-9A-Za-z._+-]+$/ });
export const PUBLIC_ROOM = obj({
  roomId: HEX_ID(16),
  hostKey: B64URL(32),
  nonce: HEX_ID(16),
  name: NAME(60),
  scenario: obj({ id: NAME(80), name: NAME(80), hash: HEX_ID(32) }),
  seats: int(1, 64),
  open: int(0, 64),
  round: obj({ minutes: int(1, 10_080), readyThreshold: num(0.5, 1), countdownSeconds: int(0, 3600) }),
  payment: str(5, { enum: ["host", "cycle"] }),
  fog: bool(),
  cheats: str(4, { enum: ["off", "host", "vote"] }),
  language: str(12, { min: 2, pattern: LANGUAGE_PATTERN }),
  version: GAME_VERSION,
  password: bool(),
  visibility: str(8, { enum: ["public", "unlisted"] }),
});

// What JSON.stringify leaves out of an object (and writes as null in a list).
const skipped = (value) => value === undefined || typeof value === "function" || typeof value === "symbol";

// JSON.stringify's output with every object's keys in sorted order (UTF-16
// code units, Array.prototype.sort's default), at every depth: byte for byte
// server-mp's canonicalJson, which the lobby hashes the room with. A room then
// hashes the same whatever order its keys were written in, on either side.
export const canonicalJson = (value) => {
  // i18n-ignore: a programming error, never shown.
  if (skipped(value)) throw new TypeError("canonicalJson: not a JSON value.");
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => (skipped(item) ? "null" : canonicalJson(item))).join(",")}]`;
  const parts = [];
  for (const key of Object.keys(value).sort()) {
    if (!skipped(value[key])) parts.push(`${JSON.stringify(key)}:${canonicalJson(value[key])}`);
  }
  return `{${parts.join(",")}}`;
};

const HEX32 = /^[0-9a-f]{32}$/;
const isHostKey = (text) => {
  try {
    return typeof text === "string" && fromBase64Url(text).length === 32 && toBase64Url(fromBase64Url(text)) === text;
  } catch {
    return false;
  }
};

export const roomIdFor = (hostKey, nonce) => toHex(sha256(signedMessage("room-id", [hostKey, nonce]))).slice(0, 32);

// A nonce is what lets one host key hold different rooms: a new nonce is a new
// room id, so a host that makes a new room shuts out whoever kept the old one.
export const newRoomNonce = () => toHex(randomBytes(16));

// The nonce a campaign's public room is listed under, kept in `storage` (the
// engine window's localStorage) so a host that closes and reopens its game is
// found under the same id; `fresh` makes and keeps a new one (the host's
// "new code": the old room id then reaches nobody).
export const keptRoomNonce = (storage, campaign, { fresh = false } = {}) => {
  const key = `oh:mp:public-room:${campaign}`;
  if (!fresh) {
    try {
      const kept = String(storage?.getItem?.(key) || "");
      if (HEX32.test(kept)) return kept;
    } catch {
      // unreadable: a new one below
    }
  }
  const nonce = newRoomNonce();
  try {
    storage?.setItem?.(key, nonce);
  } catch {
    // unsaved: this window keeps the room until it closes
  }
  return nonce;
};

// A password as two devices would both type it: the same characters in the
// same Unicode form, without the spaces a copy and paste picks up at its ends.
const passwordBytes = (password) => utf8(String(password ?? "").normalize("NFC").trim());

export const publicRoomSecret = (roomId, password = "") => {
  // i18n-ignore: a programming error, never shown.
  if (!HEX32.test(String(roomId))) throw new TypeError("A public room id is 32 lower-case hex characters.");
  const typed = passwordBytes(password);
  if (!typed.length) return sha256(utf8(`oh-mp/v1/public-room\n${roomId}`));
  return hkdf(sha256, typed, utf8(roomId), utf8("oh-mp/v1/public-room-password"), 32);
};

// The "oh1-" token for a public room (invite.js has the layout), parsed back as
// parseInvite parses any token: { token, roomId, roomSecret, hostKey }. With
// `nonce` (a listing row's), the id is checked against the host key first, as
// the lobby checks it: a row whose id is not derived from its key is no room
// of that host's.
export const publicInviteFor = ({ roomId, hostKey, password = "", nonce } = {}) => {
  // i18n-ignore: a listing row the lobby itself checked; never shown.
  if (!HEX32.test(String(roomId))) throw new TypeError("A public room id is 32 lower-case hex characters.");
  // i18n-ignore: as above.
  if (!isHostKey(hostKey)) throw new TypeError("A host key is 32 bytes of base64url.");
  // i18n-ignore: as above.
  if (nonce !== undefined && roomIdFor(hostKey, nonce) !== roomId) throw new TypeError("This room's id does not belong to its host's key.");
  const body = concatBytes(new Uint8Array([1]), fromHex(roomId), publicRoomSecret(roomId, password), fromBase64Url(hostKey));
  return parseInvite(`oh1-${toBase64Url(concatBytes(body, sha256(body).slice(0, 4)))}`);
};

// Text fitted to a ROOM field: one line, no control characters, at most `max`
// UTF-16 units without cutting a character in two.
const fit = (value, max) => {
  let text = String(value ?? "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  while (text.length > max) text = [...text].slice(0, -1).join("");
  return text;
};
const whole = (value, min, max, fallback) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

// A world language as the listing filters by it ("en", "pt-BR"); the game's
// codes are written so already, and anything else is listed by its first part.
const listedLanguage = (code) => {
  const text = String(code ?? "").trim();
  if (LANGUAGE_PATTERN.test(text)) return text;
  const first = text.split(/[-_]/)[0].toLowerCase();
  return /^[a-z]{2,3}$/.test(first) ? first : "en";
};

// The ROOM a hosted game is listed as, from the game's settings
// (host/settings.js) and what the host states in its lobby: the scenario with
// its map's checksum (server/scenarioFingerprint.js), 64 zeros when there is
// none, and how many seats are still open as the game counts them.
// Open Historia has no fog of war (host/onlyOrdered.js), so `fog` is false.
export const publicRoomFrom = ({ hostKey, nonce, settings = {}, scenario = {}, open = 0, version } = {}) => {
  const seats = whole(settings.seats, 1, 64, 8);
  const room = {
    roomId: roomIdFor(hostKey, nonce),
    hostKey,
    nonce,
    name: fit(settings.name, 60) || "Open Historia game",
    scenario: {
      id: fit(scenario.id, 80) || "scenario",
      name: fit(scenario.name, 80) || "Open Historia",
      hash: /^[0-9a-f]{64}$/.test(String(scenario.hash ?? "")) ? String(scenario.hash) : "0".repeat(64),
    },
    seats,
    open: whole(open, 0, seats, 0),
    round: {
      minutes: whole(settings.roundMinutes, 1, 10_080, 20),
      readyThreshold: Number.isFinite(Number(settings.readyThreshold)) ? Math.max(0.5, Math.min(1, Number(settings.readyThreshold))) : 2 / 3,
      countdownSeconds: whole(settings.countdownSeconds, 0, 3600, 60),
    },
    payment: settings.payment === "cycle" ? "cycle" : "host",
    fog: false,
    cheats: ["off", "host", "vote"].includes(settings.cheats) ? settings.cheats : "off",
    language: listedLanguage(settings.language),
    version: String(version ?? ""),
    password: Boolean(String(settings.password ?? "").trim()),
    visibility: "public",
  };
  const checked = validate(PUBLIC_ROOM, room);
  if (!checked.ok) throw new TypeError(`This game cannot be listed as it is (${checked.error}).`);
  return checked.value;
};

// The lobby's `host` message for a room, signed by its host key over
//   "oh-mp/v1/room" \n roomId \n ts \n sha256hex(canonicalJson(room))
// (server-mp README, "Signing a room"). `ts` must be later than the last one
// the lobby took for this room, so a signed registration cannot be replayed.
export const signedRoomMessage = (identity, room, ts) => {
  const checked = validate(PUBLIC_ROOM, room);
  // i18n-ignore: publicRoomFrom checked the room already; these are programming errors.
  if (!checked.ok) throw new TypeError(`Not a room the lobby takes (${checked.error}).`);
  const value = checked.value;
  // i18n-ignore: as above.
  if (identity?.id !== value.hostKey) throw new TypeError("A room is signed by its own host key.");
  // i18n-ignore: as above.
  if (value.roomId !== roomIdFor(value.hostKey, value.nonce)) throw new TypeError("The room id is not the one derived from its host key and nonce.");
  // i18n-ignore: as above.
  if (!Number.isInteger(ts) || ts < 0) throw new TypeError("ts is a whole number of milliseconds.");
  const digest = toHex(sha256(utf8(canonicalJson(value))));
  return { t: "host", v: 1, room: value, ts, sig: signFields(identity, "room", [value.roomId, ts, digest]) };
};

// The words a public join's end is told in, where they differ from a private
// one's (client/joinProgress.js joinFailure, which speaks of invite codes);
// "" for the rest, which joinFailure says as well as anything. A password room
// turns a wrong password away as a hello it could not check ("bad-hello"),
// since the join proof is what the password makes.
export const publicJoinFailure = ({ connection = "", reason = "", password = false, wasIn = false } = {}) => {
  if (connection === "rejected" && reason === "bad-hello" && password) return "That password is not the one this game asks for. Check it with the host, then join again.";
  if (wasIn) return "";
  if (connection === "lost" && (reason === "host-not-found" || reason === "room-gone")) {
    return "This game is no longer in the public lobbies: its host may have stopped hosting it.";
  }
  return "";
};
