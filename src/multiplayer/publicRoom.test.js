/*! Open Historia — a public lobby's room: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/multiplayer/publicRoom.test.js
//
// What the lobby checks is checked here with the lobby's own code where it can
// be: server-mp's signatures.js and schemas.js (the Durable Object ports
// them), so a room id, a hash or a signature that differs by a byte fails here
// rather than against the live lobby. In a checkout without server-mp beside
// the game, those comparisons are skipped.

import test from "node:test";
import assert from "node:assert/strict";
import { sha256 } from "@noble/hashes/sha2.js";
import { toHex, utf8 } from "./bytes.js";
import { createIdentity } from "./identity.js";
import { deriveRoomKeys, parseInvite } from "./invite.js";
import { normalizeSettings } from "./host/settings.js";
import { validate } from "./protocol/validate.js";
import {
  PUBLIC_ROOM, canonicalJson, keptRoomNonce, newRoomNonce, publicInviteFor, publicJoinFailure, publicRoomFrom,
  publicRoomSecret, roomIdFor, signedRoomMessage,
} from "./publicRoom.js";

const server = await (async () => {
  try {
    const [signatures, schemas, validator] = await Promise.all([
      import("../../server-mp/src/signatures.js"),
      import("../../server-mp/src/schemas.js"),
      import("../../server-mp/src/validate.js"),
    ]);
    return { ...signatures, CLIENT_MESSAGE: schemas.CLIENT_MESSAGE, check: validator.validate };
  } catch {
    return null;
  }
})();
const withServer = server ? test : test.skip;

const SCENARIO = { id: "fault-lines", name: "Fault Lines", hash: "ab".repeat(32) };
const roomFor = (identity, extra = {}) => publicRoomFrom({
  hostKey: identity.id, nonce: newRoomNonce(), settings: normalizeSettings({ name: "Baltic Crisis", seats: 6 }).settings,
  scenario: SCENARIO, open: 4, version: "18", ...extra,
});

withServer("a room's id, its hash and its signature are the lobby's, byte for byte", () => {
  const host = createIdentity();
  const room = roomFor(host);
  assert.equal(room.roomId, server.roomIdFor(host.id, room.nonce));
  // Keys written in another order hash the same, on both sides.
  const shuffled = Object.fromEntries(Object.entries(room).reverse());
  assert.equal(canonicalJson(shuffled), server.canonicalJson(room));
  assert.equal(canonicalJson({ b: [1, { d: 2 / 3, c: "é" }], a: null }), server.canonicalJson({ a: null, b: [1, { c: "é", d: 2 / 3 }] }));

  const message = signedRoomMessage(host, room, 1_765_000_000_000);
  // As the lobby reads it: off the wire, through its closed schema.
  const checked = server.check(server.CLIENT_MESSAGE, JSON.parse(JSON.stringify(message)));
  assert.equal(checked.ok, true, checked.error);
  assert.equal(server.verifyRoom(checked.value), true);
  // A changed seat count is another room: the signature no longer covers it.
  assert.equal(server.verifyRoom({ ...checked.value, room: { ...checked.value.room, open: 3 } }), false);
});

test("a room is signed only by its own key, and only when the lobby would take it", () => {
  const host = createIdentity();
  const room = roomFor(host);
  assert.throws(() => signedRoomMessage(createIdentity(), room, 1), /own host key/);
  assert.throws(() => signedRoomMessage(host, { ...room, roomId: "0".repeat(32) }, 1), /derived/);
  assert.throws(() => signedRoomMessage(host, { ...room, extra: true }, 1), /Not a room/);
  assert.throws(() => signedRoomMessage(host, room, -5), /ts/);
  const message = signedRoomMessage(host, room, 42);
  assert.deepEqual(Object.keys(message).sort(), ["room", "sig", "t", "ts", "v"]);
  assert.equal(message.t, "host");
  assert.equal(message.v, 1);
});

test("the listed room says what the game's settings say, fitted to what the lobby takes", () => {
  const host = createIdentity();
  const room = roomFor(host);
  assert.equal(validate(PUBLIC_ROOM, room).ok, true);
  assert.equal(room.name, "Baltic Crisis");
  assert.equal(room.seats, 6);
  assert.equal(room.open, 4);
  assert.deepEqual(room.round, { minutes: 20, readyThreshold: 2 / 3, countdownSeconds: 60 });
  assert.equal(room.payment, "host");
  assert.equal(room.cheats, "off");
  assert.equal(room.fog, false, "Open Historia has no fog of war");
  assert.equal(room.password, false);
  assert.equal(room.visibility, "public");
  assert.equal(room.version, "18");
  assert.deepEqual(room.scenario, SCENARIO);

  // No checksum: 64 zeros. More open than seats: the seats. A language the
  // listing cannot filter by: its first part.
  const odd = roomFor(host, { scenario: { id: "x", name: "y", hash: "" }, open: 99, settings: { ...normalizeSettings({}).settings, language: "pt_BR", password: "  sesame " } });
  assert.equal(odd.scenario.hash, "0".repeat(64));
  assert.equal(odd.open, odd.seats);
  assert.equal(odd.language, "pt");
  assert.equal(odd.password, true, "the listing says there is a password, never what it is");
  assert.equal(JSON.stringify(odd).includes("sesame"), false);
  // A name longer than the lobby takes is cut where a character ends.
  const long = roomFor(host, { settings: { ...normalizeSettings({}).settings, name: `${"x".repeat(59)}🏛️` } });
  assert.ok(long.name.length <= 60);
  assert.equal(validate(PUBLIC_ROOM, long).ok, true);
});

test("an open room's secret follows from its id; a password room's from the password, so only who has it gets in", () => {
  const roomId = roomIdFor(createIdentity().id, newRoomNonce());
  assert.equal(toHex(publicRoomSecret(roomId)), toHex(sha256(utf8(`oh-mp/v1/public-room\n${roomId}`))));
  const sesame = toHex(publicRoomSecret(roomId, "open sesame"));
  assert.notEqual(sesame, toHex(publicRoomSecret(roomId)));
  assert.notEqual(sesame, toHex(publicRoomSecret(roomId, "open sesamE")), "a password is matched exactly");
  assert.equal(sesame, toHex(publicRoomSecret(roomId, " open sesame \n")), "the spaces a copy picks up do not count");
  assert.equal(toHex(publicRoomSecret(roomId, "café")), toHex(publicRoomSecret(roomId, "café")), "one Unicode form, whichever was typed");
  const other = roomIdFor(createIdentity().id, newRoomNonce());
  assert.notEqual(toHex(publicRoomSecret(other, "open sesame")), sesame, "the same password is another secret in another room");
});

test("the invite made from a listing row is the host's own: same token, same keys, same join proof", () => {
  const host = createIdentity();
  const nonce = newRoomNonce();
  const roomId = roomIdFor(host.id, nonce);
  const hosts = publicInviteFor({ roomId, hostKey: host.id, password: "sesame" });
  const joiners = publicInviteFor({ roomId, hostKey: host.id, nonce, password: "sesame" });
  assert.match(hosts.token, /^oh1-/);
  assert.equal(joiners.token, hosts.token);
  assert.deepEqual(parseInvite(hosts.token), hosts);
  assert.equal(hosts.roomId, roomId);
  assert.equal(hosts.hostKey, host.id);
  const proof = (invite) => deriveRoomKeys(invite).joinProof(["session", "a", "b", "device"]);
  assert.equal(proof(joiners), proof(hosts));
  assert.notEqual(proof(publicInviteFor({ roomId, hostKey: host.id, nonce, password: "guess" })), proof(hosts), "a wrong password makes a proof the host refuses");
  // A row whose id is not derived from its key is no room of that host's.
  assert.throws(() => publicInviteFor({ roomId, hostKey: createIdentity().id, nonce }), /does not belong/);
  assert.throws(() => publicInviteFor({ roomId: "nope", hostKey: host.id }), /32 lower-case hex/);
  assert.throws(() => publicInviteFor({ roomId, hostKey: "A".repeat(42) }), /32 bytes/);
});

test("a campaign keeps its room's nonce until the host makes a new one", () => {
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const first = keptRoomNonce(storage, "campaign-1");
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.equal(keptRoomNonce(storage, "campaign-1"), first);
  assert.notEqual(keptRoomNonce(storage, "campaign-2"), first);
  const fresh = keptRoomNonce(storage, "campaign-1", { fresh: true });
  assert.notEqual(fresh, first);
  assert.equal(keptRoomNonce(storage, "campaign-1"), fresh);
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.match(keptRoomNonce(broken, "campaign-1"), /^[0-9a-f]{32}$/, "storage that fails still gives a room for this window");
});

test("a public join's end is told in its own words where an invite code's would mislead", () => {
  assert.match(publicJoinFailure({ connection: "rejected", reason: "bad-hello", password: true }), /password/);
  assert.equal(publicJoinFailure({ connection: "rejected", reason: "bad-hello", password: false }), "");
  assert.match(publicJoinFailure({ connection: "lost", reason: "host-not-found" }), /no longer in the public lobbies/);
  assert.equal(publicJoinFailure({ connection: "lost", reason: "host-not-found", wasIn: true }), "");
  assert.equal(publicJoinFailure({ connection: "rejected", reason: "full" }), "");
});
