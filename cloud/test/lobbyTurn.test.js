/*! Open Historia — tests for the TURN credentials the public lobby hands out © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyTurn.test.js
//
// "coturn": credentials follow coturn's use-auth-secret scheme exactly
// (recomputed here with node:crypto from the secret) and last
// OH_TURN_TTL_SECONDS. "cloudflare": one POST to Cloudflare Realtime TURN per
// credential, with the API token, its answer passed on as TURN servers only.
// "none": an empty list for anyone. Whatever the relay, credentials go only
// where a game needs them: to a host, one per player connection, within a
// budget sized by its seats; and to a joiner that names a room with a host to
// answer it, before any offer, within budgets per socket, per address and per
// room. (Ported from server-mp/test/turn.test.js, plus Cloudflare's.)

import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { hostIdentity, hostRoom, manualClock, randomHex, startLobby } from "./lobbyHelpers.js";

const SECRET = "f".repeat(16) + "0123456789abcdef".repeat(3);
const URLS = ["turn:turn.example.org:3478?transport=udp", "turn:turn.example.org:3478?transport=tcp", "turns:turn.example.org:5349?transport=tcp"];
const COTURN = { OH_TURN_MODE: "coturn", OH_TURN_SECRET: SECRET, OH_TURN_URLS: URLS.join(","), OH_TURN_TTL_SECONDS: "600" };

const checkCredentials = (reply, at, ttl = 600) => {
  assert.equal(reply.t, "turn", JSON.stringify(reply));
  assert.equal(reply.ttl, ttl);
  assert.equal(reply.iceServers.length, 1);
  const [server] = reply.iceServers;
  assert.deepEqual(Object.keys(server).sort(), ["credential", "urls", "username"]);
  assert.deepEqual(server.urls, URLS);
  const match = /^(\d+):([0-9a-f]{32})$/.exec(server.username);
  assert.ok(match, server.username);
  assert.equal(Number(match[1]), Math.floor(at / 1000) + ttl);
  assert.equal(server.credential, createHmac("sha1", SECRET).update(server.username).digest("base64"));
  return server;
};

test("a host gets one credential per player connection, within twice its seats and two per credential lifetime", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, vars: COTURN });
  const { client: host } = await hostRoom(lobby, hostIdentity(), { seats: 2, open: 2 });
  const names = new Set();
  for (let index = 0; index < 6; index += 1) names.add(checkCredentials(await host.request({ t: "turn" }, "turn"), clock.now()).username);
  assert.equal(names.size, 6, "each credential is new");
  assert.equal((await host.request({ t: "turn" }, "turn")).code, "busy");
  // Six more every 600 seconds: one every 100.
  clock.advance(100_000);
  checkCredentials(await host.request({ t: "turn" }, "turn"), clock.now());
  assert.equal((await host.request({ t: "turn" }, "turn")).code, "busy");
  // Still hosting an hour later: renewing works as asking did.
  clock.advance(60 * 60_000);
  checkCredentials(await host.request({ t: "turn" }, "turn"), clock.now());
  // The secret itself never goes out.
  assert.ok(!JSON.stringify([...names]).includes(SECRET));
});

test("a joiner gets credentials for a room with a host to answer it, before any offer", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, vars: COTURN, timing: { graceMs: 60_000 } });
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  checkCredentials(await joiner.request({ t: "turn", roomId: room.roomId }, "turn"), clock.now());

  assert.equal((await joiner.request({ t: "turn", roomId: randomHex(16) }, "turn")).code, "unknown-room");
  assert.equal((await host.request({ t: "turn", roomId: room.roomId }, "turn")).code, "own-room");
  // Naming no room, from a socket that hosts nothing: nothing.
  const idle = await lobby.connect();
  assert.equal((await idle.request({ t: "turn" }, "turn")).code, "not-eligible");
  await idle.request({ t: "list" }, "rooms");
  assert.equal((await idle.request({ t: "turn" }, "turn")).code, "not-eligible");
  // While the host is away (its socket closed, the room in its grace), nobody
  // is there to answer, so no credentials either.
  await host.close();
  assert.equal((await joiner.request({ t: "turn", roomId: room.roomId }, "turn")).code, "host-away");
});

test("a joiner's credentials are limited per socket and per address", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, vars: COTURN });
  const { room } = await hostRoom(lobby, hostIdentity(), { seats: 64, open: 60 }, { connect: { address: "192.0.2.1" } });
  const ask = (socket) => socket.request({ t: "turn", roomId: room.roomId }, "turn");
  const from = (address) => lobby.connect({ address });

  // Three from one socket, then one every twenty seconds.
  const first = await from("198.51.100.1");
  for (let index = 0; index < 3; index += 1) checkCredentials(await ask(first), clock.now());
  assert.equal((await ask(first)).code, "rate-limited");
  // Six from one address, whatever its sockets.
  const second = await from("198.51.100.1");
  for (let index = 0; index < 3; index += 1) checkCredentials(await ask(second), clock.now());
  const third = await from("198.51.100.1");
  assert.equal((await ask(third)).code, "rate-limited");
  // Another address is another budget, and time refills them all.
  checkCredentials(await ask(await from("203.0.113.9")), clock.now());
  clock.advance(20_000);
  checkCredentials(await ask(third), clock.now());
});

test("a room hands its joiners twice its seats and two credentials per lifetime, whoever asks", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, vars: COTURN });
  const { room } = await hostRoom(lobby, hostIdentity(), { seats: 1, open: 1 }, { connect: { address: "192.0.2.1" } });
  const ask = async (address) => (await lobby.connect({ address })).request({ t: "turn", roomId: room.roomId }, "turn");
  for (const address of ["198.51.100.1", "198.51.100.2", "198.51.100.3", "198.51.100.4"]) checkCredentials(await ask(address), clock.now());
  assert.equal((await ask("198.51.100.5")).code, "busy");
  // Four every 600 seconds: one every 150.
  clock.advance(150_000);
  checkCredentials(await ask("198.51.100.5"), clock.now());
});

// 12 hours unless set: a relayed connection ends with its credential, and the
// game does not renew one mid-game, so it must outlast a long session.
test("a credential lasts OH_TURN_TTL_SECONDS, 12 hours unless set", async () => {
  const clock = manualClock();
  const { OH_TURN_TTL_SECONDS: unset, ...vars } = COTURN;
  assert.equal(unset, "600");
  const lobby = startLobby({ clock, vars });
  const { client: host } = await hostRoom(lobby);
  checkCredentials(await host.request({ t: "turn" }, "turn"), clock.now(), 43_200);
});

test("with TURN off, or set up only halfway, the answer is an empty list, for anyone", async () => {
  for (const vars of [{}, { OH_TURN_MODE: "coturn", OH_TURN_SECRET: SECRET }, { OH_TURN_MODE: "cloudflare", OH_CF_TURN_API_TOKEN: "token" }]) {
    const lobby = startLobby({ vars });
    const client = await lobby.connect();
    assert.deepEqual(await client.request({ t: "turn" }, "turn"), { t: "turn", iceServers: [], ttl: 0 });
    assert.deepEqual(await client.request({ t: "turn", roomId: randomHex(16) }, "turn"), { t: "turn", iceServers: [], ttl: 0 });
  }
});

// --- Cloudflare Realtime TURN ---------------------------------------------------

const CLOUDFLARE = { OH_TURN_MODE: "cloudflare", OH_CF_TURN_KEY_ID: "0123abcd-key", OH_CF_TURN_API_TOKEN: "cf-api-token-value", OH_TURN_TTL_SECONDS: "900" };

// The answer Cloudflare documents for generate-ice-servers (201 Created).
const documented = () => ({
  iceServers: [
    { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
    {
      urls: [
        "turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp",
        "turn:turn.cloudflare.com:3478?transport=tcp", "turns:turn.cloudflare.com:5349?transport=tcp",
        "turns:turn.cloudflare.com:443?transport=tcp",
      ],
      username: "bc91b63e2b5d759f8eb9f3b58062439e0a0e15893d76317d833265ad08d6631099ce7c7087caabb31ad3e1c386424e3e",
      credential: "ebd71f1d3edbc2b0edae3cd5a6d82284aeb5c3b8fdaa9b8e3bf9cec683e0d45fe9f5b44e5145db3300f06c250a15b4a0",
    },
  ],
});

const fakeCloudflare = (answer = () => new Response(JSON.stringify(documented()), { status: 201, headers: { "Content-Type": "application/json" } })) => {
  const calls = [];
  const fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method, headers: new Headers(init?.headers), body: init?.body ? JSON.parse(init.body) : null });
    return answer(calls.length);
  };
  return { calls, fetch };
};

test("Cloudflare mode: one POST per credential, with the API token, passed on as TURN servers only", async () => {
  const cloudflare = fakeCloudflare();
  const lobby = startLobby({ vars: CLOUDFLARE, fetch: cloudflare.fetch });
  const { client: host, room } = await hostRoom(lobby);
  const reply = await host.request({ t: "turn" }, "turn");
  assert.equal(reply.t, "turn", JSON.stringify(reply));
  assert.equal(reply.ttl, 900);
  const [turn] = documented().iceServers.slice(1);
  assert.deepEqual(reply.iceServers, [{ urls: turn.urls, username: turn.username, credential: turn.credential }]);

  assert.equal(cloudflare.calls.length, 1);
  const [call] = cloudflare.calls;
  assert.equal(call.url, "https://rtc.live.cloudflare.com/v1/turn/keys/0123abcd-key/credentials/generate-ice-servers");
  assert.equal(call.method, "POST");
  assert.equal(call.headers.get("Authorization"), "Bearer cf-api-token-value");
  assert.deepEqual(call.body, { ttl: 900 });
  // The token is the lobby's alone.
  assert.ok(!JSON.stringify(reply).includes("cf-api-token-value"));

  // A joiner's request asks Cloudflare once more.
  const joiner = await lobby.connect();
  assert.equal((await joiner.request({ t: "turn", roomId: room.roomId }, "turn")).iceServers.length, 1);
  assert.equal(cloudflare.calls.length, 2);
});

test("Cloudflare mode: budgets are spent before Cloudflare is asked, so refusals cost no call", async () => {
  const cloudflare = fakeCloudflare();
  const lobby = startLobby({ vars: CLOUDFLARE, fetch: cloudflare.fetch });
  const { client: host } = await hostRoom(lobby, hostIdentity(), { seats: 1, open: 1 });
  for (let index = 0; index < 4; index += 1) assert.equal((await host.request({ t: "turn" }, "turn")).t, "turn");
  for (let index = 0; index < 3; index += 1) assert.equal((await host.request({ t: "turn" }, "turn")).code, "busy");
  assert.equal(cloudflare.calls.length, 4);
  // Nobody hosting, nothing asked.
  const idle = await lobby.connect();
  assert.equal((await idle.request({ t: "turn" }, "turn")).code, "not-eligible");
  assert.equal(cloudflare.calls.length, 4);
});

test("Cloudflare mode: an error, a malformed answer or one without TURN servers is busy, and the socket stays", async () => {
  const answers = [
    () => new Response(JSON.stringify({ error: "nope" }), { status: 401 }),
    () => new Response("not json", { status: 201 }),
    () => new Response(JSON.stringify({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] }), { status: 201 }),
    () => new Response(JSON.stringify({ iceServers: [{ urls: ["turn:x:3478"], username: "u" }] }), { status: 201 }),
    () => new Response(JSON.stringify({ iceServers: [{ urls: ["javascript:alert(1)"], username: "u", credential: "c" }] }), { status: 201 }),
    () => {
      throw new TypeError("network down");
    },
  ];
  const cloudflare = fakeCloudflare((call) => answers[call - 1]());
  const lobby = startLobby({ vars: CLOUDFLARE, fetch: cloudflare.fetch });
  const { client: host } = await hostRoom(lobby, hostIdentity(), { seats: 8, open: 8 });
  for (let index = 0; index < answers.length; index += 1) {
    const reply = await host.request({ t: "turn" }, "turn");
    assert.equal(reply.code, "busy", `answer ${index}: ${JSON.stringify(reply)}`);
  }
  assert.equal(host.closed, null);
  assert.deepEqual(await host.request({ t: "ping", n: 1 }, "pong"), { t: "pong", n: 1 });
});

test("Cloudflare mode: the older single-object answer is read too, and every entry is bounded", async () => {
  const cloudflare = fakeCloudflare((call) => new Response(JSON.stringify(call === 1
    ? { iceServers: { urls: "turn:turn.cloudflare.com:3478?transport=udp", username: "user", credential: "pass" } }
    : { iceServers: [{ urls: Array.from({ length: 20 }, (_, index) => `turn:t${index}.example:3478`), username: "u", credential: "c", extra: "dropped" }] }), { status: 201 }));
  const lobby = startLobby({ vars: CLOUDFLARE, fetch: cloudflare.fetch });
  const { client: host } = await hostRoom(lobby);
  assert.deepEqual((await host.request({ t: "turn" }, "turn")).iceServers, [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "user", credential: "pass" }]);
  const [many] = (await host.request({ t: "turn" }, "turn")).iceServers;
  assert.equal(many.urls.length, 8);
  assert.deepEqual(Object.keys(many).sort(), ["credential", "urls", "username"]);
});
