/*! Open Historia — tests for what the public lobby does with hostile clients © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyAbuse.test.js
//
// What a modified client or a script could throw at the lobby: messages too
// big, text that is not JSON, JSON that reaches for a prototype, messages
// nobody defined, floods, and more sockets than one address or one account
// should have. Each is refused, and the refusals add up to a closed socket,
// even across a hibernation. The keepalive is answered without waking the
// object. (Ported from server-mp/test/abuse.test.js; the Origin checks are the
// Worker's now, in lobbyRoutes.test.js.)

import test from "node:test";
import assert from "node:assert/strict";
import { hostRoom, manualClock, newAccount, startLobby } from "./lobbyHelpers.js";

test("a message over 64 KiB closes the socket (1009) before it is read", async () => {
  const lobby = startLobby();
  const client = await lobby.connect();
  await client.send(JSON.stringify({ t: "ping", n: 1, pad: "x".repeat(70_000) }));
  assert.equal(client.closed.code, 1009);
  // Counted in bytes: 30,000 three-byte characters are 90,000 bytes.
  const other = await lobby.connect();
  await other.send(JSON.stringify({ t: "ping", n: 1, pad: "€".repeat(30_000) }));
  assert.equal(other.closed.code, 1009);
  const binary = await lobby.connect();
  await binary.send(new ArrayBuffer(70_000));
  assert.equal(binary.closed.code, 1009);
});

test("malformed text, prototype keys, unknown types, invalid messages and binary frames: an error and a strike each, then 1008", async () => {
  const lobby = startLobby();
  const client = await lobby.connect();
  const replies = [];
  for (const frame of [
    "{not json",
    '{"t":"ping","n":1,"__proto__":{"polluted":true}}',
    '{"t":"host","v":1,"room":{"constructor":{"prototype":{"polluted":true}}},"ts":1,"sig":"x"}',
    '{"t":"admin","grant":"everything"}',
    '{"t":"ping","n":1,"extra":true}',
  ]) {
    await client.send(frame);
    replies.push(client.next("error"));
  }
  assert.deepEqual(replies.map((reply) => reply.code), ["bad-json", "bad-json", "bad-json", "unknown-type", "invalid"]);
  // The keys that reach a prototype are refused by name, at parsing, before
  // any schema or handler could copy them anywhere.
  assert.match(replies[1].message, /forbidden key "__proto__"/);
  assert.match(replies[2].message, /forbidden key "(constructor|prototype)"/);
  assert.equal(client.closed.code, 1008);
  assert.equal(({}).polluted, undefined);

  // Binary frames, deep nesting and a non-object each count too.
  const second = await lobby.connect();
  const more = [];
  for (const frame of [new Uint8Array([1, 2, 3]).buffer, `${"[".repeat(40)}${"]".repeat(40)}`, "[1,2,3]", '"ping"', '{"t":"toString"}']) {
    await second.send(frame);
    more.push(second.next("error").code);
  }
  assert.deepEqual(more, ["bad-frame", "bad-json", "unknown-type", "unknown-type", "unknown-type"]);
  assert.equal(second.closed.code, 1008);
});

test("the error names what was wrong, and a good message after a bad one still works", async () => {
  const lobby = startLobby();
  const client = await lobby.connect();
  const reply = await client.request({ t: "list", filters: { secret: 1 } }, "rooms");
  assert.equal(reply.code, "invalid");
  assert.match(reply.message, /unexpected key "secret"/);
  assert.deepEqual(await client.request({ t: "ping", n: 7 }, "pong"), { t: "pong", n: 7 });
});

test("more than 20 messages a second (bursts of 40) earns strikes, and the fifth closes the socket", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const client = await lobby.connect();
  for (let n = 0; n < 60 && !client.closed; n += 1) await client.send({ t: "ping", n });
  assert.equal(client.closed.code, 1008);
  const received = client.inbox;
  assert.equal(received.filter((message) => message.t === "pong").length, 40);
  const errors = received.filter((message) => message.t === "error");
  assert.equal(errors.length, 5);
  assert.ok(errors.every((error) => error.code === "rate-limited"));
  // Nothing after the close was answered.
  assert.equal(received.length, 45);
});

test("the bucket refills at 20 a second", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const client = await lobby.connect();
  for (let n = 0; n < 40; n += 1) await client.send({ t: "ping", n });
  assert.ok(client.inbox.splice(0).every((message) => message.t === "pong"));
  assert.equal((await client.request({ t: "ping", n: 40 }, "pong")).code, "rate-limited");
  clock.advance(100);
  assert.deepEqual(await client.request({ t: "ping", n: 41 }, "pong"), { t: "pong", n: 41 });
  assert.deepEqual(await client.request({ t: "ping", n: 42 }, "pong"), { t: "pong", n: 42 });
  assert.equal((await client.request({ t: "ping", n: 43 }, "pong")).code, "rate-limited");
});

test("strikes are kept across a hibernation: waiting for the object to sleep wipes nothing", async () => {
  const lobby = startLobby();
  const client = await lobby.connect();
  for (let index = 0; index < 4; index += 1) {
    await client.send("{not json");
    lobby.hibernate();
  }
  assert.equal(client.closed, null);
  await client.send("{not json");
  assert.equal(client.closed.code, 1008);
});

test("the literal ping is answered pong by the runtime, without waking the object", async () => {
  const lobby = startLobby();
  const client = await lobby.connect();
  assert.equal(lobby.state.autoResponse.request, "ping");
  assert.equal(lobby.state.autoResponse.response, "pong");
  let woken = 0;
  const handle = lobby.object.webSocketMessage.bind(lobby.object);
  lobby.object.webSocketMessage = async (...args) => {
    woken += 1;
    return handle(...args);
  };
  for (let index = 0; index < 100; index += 1) await client.send("ping");
  assert.equal(woken, 0);
  assert.equal(lobby.autoResponses, 100);
  assert.deepEqual(client.inbox.slice(0, 2), ["pong", "pong"]);
  // Not a strike, not a message: the socket's budgets are untouched.
  client.inbox.splice(0);
  assert.deepEqual(await client.request({ t: "ping", n: 1 }, "pong"), { t: "pong", n: 1 });
  // A runtime without the auto-response still gets its pong, from the object.
  lobby.state.autoResponse = null;
  await client.send("ping");
  assert.equal(client.quiet(), "pong");
  assert.equal(woken, 2);
});

test("sockets per address, per IPv6 /48, per account and in all are capped at the upgrade", async () => {
  const lobby = startLobby({ limits: { maxConnectionsPerIp: 2, maxConnections: 100 } });
  const first = await lobby.connect();
  await lobby.connect();
  await assert.rejects(lobby.connect(), { status: 429 });
  // A closed socket frees its place.
  await first.close();
  await lobby.connect();
  // One IPv6 /64 is one address; a /48 holds four addresses' worth.
  await lobby.connect({ address: "2001:db8:1:2::1" });
  await lobby.connect({ address: "2001:db8:1:2:ffff::9" });
  await assert.rejects(lobby.connect({ address: "2001:db8:1:2::77" }), { status: 429 });
  for (const subnet of ["3", "4", "5"]) {
    await lobby.connect({ address: `2001:db8:1:${subnet}::1` });
    await lobby.connect({ address: `2001:db8:1:${subnet}::2` });
  }
  await assert.rejects(lobby.connect({ address: "2001:db8:1:6::1" }), { status: 429 });
  await lobby.connect({ address: "2001:db8:2:1::1" });

  const perAccount = startLobby({ limits: { maxConnectionsPerAccount: 2 } });
  const account = newAccount();
  await perAccount.connect({ account, address: "198.51.100.1" });
  await perAccount.connect({ account, address: "198.51.100.2" });
  const refused = await perAccount.connect({ account, address: "198.51.100.3" }).catch((error) => error);
  assert.equal(refused.status, 429);
  assert.match(refused.body.message, /account/);

  const small = startLobby({ limits: { maxConnections: 2 } });
  await small.connect({ address: "198.51.100.1" });
  await small.connect({ address: "198.51.100.2" });
  await assert.rejects(small.connect({ address: "198.51.100.3" }), { status: 503 });
});

test("upgrades and listings from one address are rate-limited", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { maxConnectionsPerIp: 100, requestBurst: 3 } });
  for (let index = 0; index < 3; index += 1) await lobby.connect();
  await assert.rejects(lobby.connect(), { status: 429 });
  assert.equal((await lobby.http("/rooms")).status, 429);
  clock.advance(1000);
  await lobby.connect();
  // Another address is another budget.
  await lobby.connect({ address: "198.51.100.200" });
});

test("an upgrade without an account, or that is not an upgrade, is refused", async () => {
  const lobby = startLobby();
  await assert.rejects(lobby.connect({ account: "" }), { status: 401 });
  await assert.rejects(lobby.connect({ account: "../../etc" }), { status: 401 });
  const plain = await lobby.object.fetch(new Request("https://lobby.internal/ws", { headers: { "X-OH-Account": newAccount() } }));
  assert.equal(plain.status, 426);
  assert.equal((await lobby.http("/elsewhere")).status, 404);
  assert.equal((await lobby.http("/internal/ban")).status, 404);
});

test("a display name is plain text of a sane length, however it was sent", async () => {
  const lobby = startLobby();
  const { room } = await hostRoom(lobby, undefined, {}, { connect: { name: `\u0007Bell${"x".repeat(80)}` } });
  const browser = await lobby.connect();
  const [row] = (await browser.request({ t: "list" }, "rooms")).rooms;
  assert.equal(row.roomId, room.roomId);
  assert.equal(row.host.name, `Bell${"x".repeat(36)}`);
  const empty = await hostRoom(lobby, undefined, {}, { connect: { name: "", address: "198.51.100.9" } });
  const rows = (await browser.request({ t: "list" }, "rooms")).rooms;
  assert.equal(rows.find((item) => item.roomId === empty.room.roomId).host.name, "Player");
});
