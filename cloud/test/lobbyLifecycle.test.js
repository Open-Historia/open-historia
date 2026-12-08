/*! Open Historia — tests for rooms and sockets over time in the public lobby © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyLifecycle.test.js
//
// A room outlives its host's connection by a short grace, in which the same
// host key can take it back from a new connection; then it goes, on the
// object's one alarm. The object may be evicted from memory between any two
// events (hibernation): rooms, sessions, owners and strikes are all there
// when it wakes. A restart that loses the sockets leaves the rooms to their
// grace. And storage is written only when a room or a ban changes.
// (server-mp/test/lifecycle.test.js, less its pings and idle closes, which
// the object does not have.)

import test from "node:test";
import assert from "node:assert/strict";
import {
  answerPayload, hostIdentity, hostMessage, hostRoom, makeRoom, manualClock, offerPayload, signal, startLobby,
} from "./lobbyHelpers.js";
import { CLOSED } from "./fakeDurableObject.js";

const listed = async (lobby) => {
  const browser = await lobby.connect({ address: "198.51.100.250" });
  const reply = await browser.request({ t: "list" }, "rooms");
  await browser.close();
  return reply.rooms.map((room) => room.roomId);
};

test("a room stays listed through the grace after its host drops, refusing offers, then goes on the alarm", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, timing: { graceMs: 400 } });
  const { client: host, room } = await hostRoom(lobby);
  assert.equal(lobby.storage.alarm, null);
  await host.close();
  assert.equal(lobby.storage.alarm, clock.now() + 400);
  assert.deepEqual(await listed(lobby), [room.roomId]);
  const joiner = await lobby.connect();
  assert.equal((await joiner.request(signal(room.roomId, "host", offerPayload()), "error")).code, "host-away");

  clock.advance(399);
  assert.equal(await lobby.fireAlarm(), false);
  clock.advance(1);
  assert.equal(await lobby.fireAlarm(), true);
  assert.deepEqual(await listed(lobby), []);
  assert.equal((await joiner.request(signal(room.roomId, "host", offerPayload()), "error")).code, "unknown-room");
  assert.equal(lobby.storage.data.has(`room:${room.roomId}`), false);
  // Nothing is left to wait for, so no alarm is set again.
  assert.equal(lobby.storage.alarm, null);
});

test("the same host key takes its room back from a new connection within the grace", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, timing: { graceMs: 300 } });
  const identity = hostIdentity();
  const registeredAt = clock.now();
  const { client: first, room } = await hostRoom(lobby, identity, {}, { ts: registeredAt });
  await first.close();

  // Another key cannot, even now: the id is not its to use.
  const thief = hostIdentity();
  const intruder = await lobby.connect();
  assert.equal((await intruder.request(hostMessage(thief, { ...room, hostKey: thief.hostKey }, clock.now() + 1), "hosted")).code, "invalid");
  // Nor can the first registration, played back: well signed and still
  // fresh, but not later than what the room already has.
  const replayed = await lobby.connect();
  assert.equal((await replayed.request(hostMessage(identity, room, registeredAt), "hosted")).code, "stale");

  const second = await lobby.connect({ name: "Back again" });
  assert.equal((await second.request(hostMessage(identity, { ...room, open: 5 }, clock.now() + 2), "hosted")).t, "hosted");
  clock.advance(500);
  // The alarm set for the grace fires, finds the room held, and leaves it.
  assert.equal(await lobby.fireAlarm(), true);
  assert.deepEqual(await listed(lobby), [room.roomId]);
  const joiner = await lobby.connect();
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  assert.equal(second.next("signal").from, offer.session);
  // The room now names the account that took it back.
  const browser = await lobby.connect();
  assert.deepEqual((await browser.request({ t: "list" }, "rooms")).rooms[0].host, { id: second.account, name: "Back again" });
});

test("a room taken down on purpose goes at once", async () => {
  const lobby = startLobby({ timing: { graceMs: 60_000 } });
  const { client: host, room } = await hostRoom(lobby);
  await host.request({ t: "unhost", roomId: room.roomId }, "unhosted");
  await host.close();
  assert.deepEqual(await listed(lobby), []);
  assert.equal(lobby.storage.alarm, null);
  assert.equal(lobby.storage.data.size, 0);
});

test("one alarm, at the earliest grace end, set again for the next", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, timing: { graceMs: 1000 } });
  const a = await hostRoom(lobby);
  const b = await hostRoom(lobby);
  await a.client.close();
  const firstEnd = clock.now() + 1000;
  clock.advance(400);
  await b.client.close();
  const secondEnd = clock.now() + 1000;
  assert.equal(lobby.storage.alarm, firstEnd);
  assert.equal(lobby.storage.stats.alarmsSet, 1);
  clock.advance(600);
  assert.equal(await lobby.fireAlarm(), true);
  assert.deepEqual(await listed(lobby), [b.room.roomId]);
  assert.equal(lobby.storage.alarm, secondEnd);
  clock.advance(400);
  assert.equal(await lobby.fireAlarm(), true);
  assert.deepEqual(await listed(lobby), []);
  assert.equal(lobby.storage.stats.alarmsSet, 2);
});

test("storage is written only when a room changes: never per message, offer, answer, listing or credential", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, timing: { graceMs: 1000 }, vars: { OH_TURN_MODE: "coturn", OH_TURN_SECRET: "s".repeat(40), OH_TURN_URLS: "turn:turn.example.org:3478" } });
  const writes = () => lobby.storage.stats.writes;
  const { client: host, room, identity } = await hostRoom(lobby);
  assert.equal(writes(), 1, "registering is one write");
  await host.request(hostMessage(identity, { ...room, open: 5 }, clock.now() + 1), "hosted");
  assert.equal(writes(), 2, "an update is one write");

  const joiner = await lobby.connect();
  await joiner.request({ t: "list" }, "rooms");
  await lobby.http("/rooms");
  await joiner.request({ t: "turn", roomId: room.roomId }, "turn");
  await host.request({ t: "turn" }, "turn");
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  host.next("signal");
  await host.send(signal(room.roomId, offer.session, answerPayload(offer.session)));
  joiner.next("signal");
  await joiner.request({ t: "ping", n: 1 }, "pong");
  await joiner.send("ping");
  await joiner.send("{not json");
  await joiner.close();
  assert.equal(writes(), 2, "none of that wrote anything");

  await host.close();
  assert.equal(writes(), 4, "the grace: the room's grace end, and the alarm");
  clock.advance(1000);
  await lobby.fireAlarm();
  assert.equal(writes(), 5, "expiry: the room's key deleted");
  assert.equal(lobby.storage.data.size, 0);
});

test("rooms, sessions, owners and offers survive the object's hibernation", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { offersPerSession: 3 } });
  const { client: host, room, identity } = await hostRoom(lobby, hostIdentity(), {}, { connect: { name: "Arkniem" } });
  const joiner = await lobby.connect({ name: "Joan" });
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  const delivered = host.next("signal");
  assert.equal(delivered.account.name, "Joan");
  clock.advance(5000);
  const before = await listed(lobby);

  const readsBefore = lobby.storage.stats.reads;
  lobby.hibernate();
  // The answer to an offer made before the sleep reaches its joiner: the
  // session, its owner and the one answer it was owed came back.
  await host.send(signal(room.roomId, offer.session, answerPayload(offer.session)));
  assert.equal(joiner.next("signal").from, "host");
  assert.ok(lobby.storage.stats.reads > readsBefore, "the wake read the rooms back");
  // Only one was owed.
  lobby.hibernate();
  assert.equal((await host.request(signal(room.roomId, offer.session, answerPayload(offer.session)), "error")).code, "no-offer");

  // The listing is as it was, ages and all.
  lobby.hibernate();
  assert.deepEqual(await listed(lobby), before);
  const browser = await lobby.connect();
  const [row] = (await browser.request({ t: "list" }, "rooms")).rooms;
  assert.deepEqual(row.host, { id: host.account, name: "Arkniem" });
  assert.equal(row.ageSeconds, 5);

  // The room is still bound to its connection: another cannot take it, the
  // owner can update it, and the session's offer count carried over.
  lobby.hibernate();
  const other = await lobby.connect();
  assert.equal((await other.request(hostMessage(identity, { ...room, open: 0 }, clock.now() + 1), "hosted")).code, "room-in-use");
  assert.equal((await other.request({ t: "unhost", roomId: room.roomId }, "unhosted")).code, "not-your-room");
  lobby.hibernate();
  assert.equal((await host.request(hostMessage(identity, { ...room, open: 4 }, clock.now() + 2), "hosted")).t, "hosted");
  for (let index = 0; index < 2; index += 1) {
    lobby.hibernate();
    clock.advance(5000);
    await joiner.send(signal(room.roomId, "host", offer));
    host.next("signal");
  }
  lobby.hibernate();
  assert.equal((await joiner.request(signal(room.roomId, "host", offer), "error")).code, "session-spent");
  // A host closing after a sleep still starts its room's grace.
  lobby.hibernate();
  await host.close();
  assert.equal((await joiner.request(signal(room.roomId, "host", offerPayload()), "error")).code, "host-away");
});

test("a grace that runs out while the object sleeps ends on the alarm all the same", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, timing: { graceMs: 30_000 } });
  const { client: host, room } = await hostRoom(lobby);
  await host.close();
  lobby.hibernate();
  clock.advance(30_000);
  assert.equal(await lobby.fireAlarm(), true);
  lobby.hibernate();
  assert.deepEqual(await listed(lobby), []);
  assert.equal(lobby.storage.data.has(`room:${room.roomId}`), false);
});

test("after a restart that lost the sockets, rooms wait out a grace for their hosts to come back", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, timing: { graceMs: 30_000 } });
  const identity = hostIdentity();
  const { client: host, room } = await hostRoom(lobby, identity);
  const gone = await hostRoom(lobby);
  // A deploy: every socket is dropped and the object starts afresh.
  for (const ws of lobby.state.sockets) {
    ws.readyState = CLOSED;
    ws.client.closed = { code: 1001, reason: "" };
  }
  lobby.state.sockets.clear();
  assert.equal(host.closed.code, 1001);
  lobby.hibernate();

  clock.advance(1000);
  assert.deepEqual((await listed(lobby)).sort(), [room.roomId, gone.room.roomId].sort());
  const joiner = await lobby.connect();
  assert.equal((await joiner.request(signal(room.roomId, "host", offerPayload()), "error")).code, "host-away");
  // The host reconnects and takes its room back; the other never does.
  const back = await lobby.connect();
  assert.equal((await back.request(hostMessage(identity, room, clock.now()), "hosted")).t, "hosted");
  clock.advance(30_000);
  assert.equal(await lobby.fireAlarm(), true);
  assert.deepEqual(await listed(lobby), [room.roomId]);
});

test("a socket's attachment stays within the runtime's 2 KB, however full", async () => {
  const lobby = startLobby({ limits: { maxRoomsPerIp: 20, maxConnectionsPerIp: 40 } });
  const rooms = [];
  for (let index = 0; index < 9; index += 1) rooms.push(await hostRoom(lobby));
  const joiner = await lobby.connect({ name: "Ж".repeat(40), mute: 9_999_999_999 });
  for (const { room, client } of rooms) {
    await joiner.send(signal(room.roomId, "host", offerPayload()));
    client.next("signal");
  }
  assert.ok(lobby.state.stats.largestAttachment < 2048, `largest attachment ${lobby.state.stats.largestAttachment} bytes`);
  // Eight sessions at most, the oldest gone.
  const saved = joiner.server.deserializeAttachment();
  assert.equal(saved.s.length, 8);
  assert.ok(!saved.s.some(([roomId]) => roomId === rooms[0].room.roomId));
});

test("unhosting after a hibernation clears the room from every joiner's attachment", async () => {
  const lobby = startLobby();
  const { client: host, room, identity } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  assert.equal(joiner.server.deserializeAttachment().s.length, 1);
  lobby.hibernate();
  await host.request({ t: "unhost", roomId: room.roomId }, "unhosted");
  assert.equal(joiner.server.deserializeAttachment().s.length, 0);
  assert.equal(host.server.deserializeAttachment().r, null);
  // The same key registers the same room again (same nonce, same id), and
  // after another sleep no session from before rides along into it.
  assert.equal(makeRoom(identity, { nonce: room.nonce }).roomId, room.roomId);
  assert.equal((await host.request(hostMessage(identity, room, lobby.clock.now() + 1), "hosted")).t, "hosted");
  lobby.hibernate();
  assert.equal((await host.request(signal(room.roomId, offer.session, answerPayload(offer.session)), "error")).code, "unknown-session");
});
