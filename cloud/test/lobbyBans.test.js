/*! Open Historia — tests for lobby bans pushed to the Durable Object © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyBans.test.js
//
// A moderator's ban reaches a player already in the lobby at once: each of
// the account's sockets is told why ({ t: "error", code: "banned", message,
// until, reason, appeal }) and closed with 4003, its rooms go without a
// grace, and its next upgrades get the same answer. Nobody else is touched.
// The list of bans is stored (it survives hibernation), lifted by an unban,
// forgotten when a ban ends, and kept no longer than an access token made
// before the ban could live.

import test from "node:test";
import assert from "node:assert/strict";
import { PERMANENT } from "../src/tokens.js";
import { APPEAL, hostRoom, manualClock, newAccount, offerPayload, signal, startLobby } from "./lobbyHelpers.js";

const seconds = (clock) => Math.floor(clock.now() / 1000);

test("a ban closes the account's sockets with the reason, drops its rooms at once, and leaves everyone else be", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { maxRoomsPerIp: 10 } });
  const banned = newAccount();
  const { client: bannedHost, room: bannedRoom } = await hostRoom(lobby, undefined, { name: "Spam Room" }, { connect: { account: banned } });
  const bannedJoiner = await lobby.connect({ account: banned });
  const { client: host, room } = await hostRoom(lobby);
  await bannedJoiner.send(signal(room.roomId, "host", offerPayload()));
  host.next("signal");
  const bystander = await lobby.connect();

  const until = seconds(clock) + 7 * 86_400;
  const answer = await lobby.ban(banned, until, "Spamming the lobby.");
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.json, { ok: true, closed: 2, rooms: 1 });

  for (const client of [bannedHost, bannedJoiner]) {
    const error = client.next("error");
    assert.equal(error.code, "banned");
    assert.equal(error.until, until);
    assert.equal(error.reason, "Spamming the lobby.");
    assert.equal(error.appeal, APPEAL);
    assert.match(error.message, new RegExp(new Date(until * 1000).toISOString().slice(0, 10)));
    assert.equal(client.closed.code, 4003);
  }
  // The room is gone from the listing and from storage, with no grace.
  const listing = await bystander.request({ t: "list" }, "rooms");
  assert.deepEqual(listing.rooms.map((row) => row.roomId), [room.roomId]);
  assert.equal(lobby.storage.data.has(`room:${bannedRoom.roomId}`), false);
  assert.equal(lobby.storage.alarm, null);
  // Its sessions went with it; the host and the bystander are still here.
  assert.equal(host.closed, null);
  assert.deepEqual(await host.request({ t: "ping", n: 1 }, "pong"), { t: "pong", n: 1 });
  assert.equal(bystander.closed, null);
  // The ban is stored.
  assert.equal(lobby.storage.data.get("bans")[banned].until, until);
});

test("a banned account's next upgrade gets a socket that says why and closes, and holds no place", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const account = newAccount();
  await lobby.ban(account, PERMANENT, "Hate speech.");
  const client = await lobby.connect({ account });
  assert.equal(client.response.headers.get("Sec-WebSocket-Protocol"), "oh-lobby.v1");
  const error = client.next("error");
  assert.equal(error.code, "banned");
  assert.equal(error.until, PERMANENT);
  assert.equal(error.reason, "Hate speech.");
  assert.match(error.message, /no longer/);
  assert.equal(client.closed.code, 4003);
  assert.equal(lobby.state.getWebSockets().length, 0);
  // Others still come in.
  await lobby.connect();
  assert.equal(lobby.state.getWebSockets().length, 1);
});

test("bans survive hibernation, and an unban lifts one at once", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const account = newAccount();
  await lobby.ban(account, seconds(clock) + 3600, "Cheating.");
  lobby.hibernate();
  assert.equal((await lobby.connect({ account })).next("error").code, "banned");
  const lifted = await lobby.unban(account);
  assert.deepEqual(lifted.json, { ok: true, lifted: true });
  assert.deepEqual(lobby.storage.data.get("bans"), {});
  lobby.hibernate();
  const client = await lobby.connect({ account });
  assert.equal(client.closed, null);
  assert.deepEqual(await client.request({ t: "ping", n: 1 }, "pong"), { t: "pong", n: 1 });
  // Lifting what is not there changes nothing, and writes nothing.
  const writes = lobby.storage.stats.writes;
  assert.deepEqual((await lobby.unban(newAccount())).json, { ok: true, lifted: false });
  assert.equal(lobby.storage.stats.writes, writes);
});

test("a ban ends when it says; one already over is a lift", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const account = newAccount();
  await lobby.ban(account, seconds(clock) + 60, "Cool off.");
  assert.equal((await lobby.connect({ account })).next("error").code, "banned");
  clock.advance(61_000);
  const writes = lobby.storage.stats.writes;
  const client = await lobby.connect({ account });
  assert.equal(client.closed, null);
  // Forgotten in memory; storage is rewritten only at the next change.
  assert.equal(lobby.storage.stats.writes, writes);

  const other = newAccount();
  await lobby.ban(other, seconds(clock) + 600, "Again.");
  assert.deepEqual((await lobby.ban(other, seconds(clock) - 1, "Over.")).json, { ok: true, lifted: true });
  assert.equal((await lobby.connect({ account: other })).closed, null);
  assert.deepEqual(Object.keys(lobby.storage.data.get("bans")), []);
});

test("a ban is kept only as long as a token made before it could live; later tokens carry it themselves", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, vars: { OH_ACCESS_TTL_SECONDS: "600" } });
  const account = newAccount();
  await lobby.ban(account, PERMANENT, "For good.");
  clock.advance(600_000);
  assert.equal((await lobby.connect({ account })).next("error").code, "banned");
  // Past the longest-lived token made before the ban (and a margin), the
  // Worker refuses every token this account can have; the object forgets.
  clock.advance(121_000);
  assert.equal((await lobby.connect({ account })).closed, null);
});

test("a ban also drops the account's rooms in their grace", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const account = newAccount();
  const { client, room } = await hostRoom(lobby, undefined, {}, { connect: { account } });
  await client.close();
  assert.equal(lobby.storage.data.get(`room:${room.roomId}`).graceUntil, clock.now() + 30_000);
  assert.deepEqual((await lobby.ban(account, seconds(clock) + 3600)).json, { ok: true, closed: 0, rooms: 1 });
  assert.equal(lobby.storage.data.has(`room:${room.roomId}`), false);
  // The alarm set for that grace finds nothing to do, and is not set again.
  clock.advance(30_000);
  assert.equal(await lobby.fireAlarm(), true);
  assert.equal(lobby.storage.alarm, null);
});

test("a ban or unban that is not one is a 400", async () => {
  const lobby = startLobby();
  for (const body of [
    { account: "", until: 1, reason: "" },
    { account: "../x", until: 1 },
    { account: newAccount(), until: "soon" },
    { account: newAccount(), until: -5 },
    { account: newAccount(), until: 1.5 },
  ]) {
    const answer = await lobby.http("/internal/ban", { method: "POST", body });
    assert.equal(answer.status, 400, JSON.stringify(body));
    assert.equal(answer.json.error, "invalid");
  }
  assert.equal((await lobby.http("/internal/unban", { method: "POST", body: { account: 7 } })).status, 400);
  assert.equal((await lobby.http("/internal/ban", { method: "POST", body: "not json" })).status, 400);
  // A reason is plain text, bounded.
  const account = newAccount();
  await lobby.ban(account, PERMANENT, `Line\u0000one\n${"x".repeat(400)}`);
  const reason = lobby.storage.data.get("bans")[account].reason;
  assert.equal(reason.length, 300);
  assert.ok(!/\p{Cc}/u.test(reason));
});
