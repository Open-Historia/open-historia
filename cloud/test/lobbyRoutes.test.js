/*! Open Historia — tests for the Worker's doors to the public lobby © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyRoutes.test.js
//
// An account is needed to open the lobby's socket or read its listing: no
// valid token is a 401, a token carrying a lobby ban in force is a 403 that
// says until when and why, and neither wakes the Durable Object. A good token
// is forwarded as who the socket is (and nothing the client wrote can say
// otherwise). The listing is kept five seconds, in the isolate and then in the
// data centre's cache, so the same question asked again does not reach the
// object. And pushBan / pushUnban reach the object.

import test from "node:test";
import assert from "node:assert/strict";
import { PERMANENT, signJwt } from "../src/tokens.js";
import { LISTING_TTL_MS, handleLobby, pushBan, pushUnban } from "../src/lobbyRoutes.js";
import { APPEAL, SECRET, hostRoom, newAccount, startLobby } from "./lobbyHelpers.js";

const ORIGIN = "https://openhistoria.com";
const BASE = "https://api.openhistoria.example";

// A lobby whose env is also the Worker's, with the LOBBY binding: every
// request that reaches the object is counted.
const worker = (options = {}) => {
  const lobby = startLobby(options);
  const reached = [];
  lobby.env.LOBBY = {
    idFromName: (name) => ({ name }),
    get: (id) => ({
      fetch: async (request) => {
        reached.push({ id: id.name, request });
        return lobby.object.fetch(request);
      },
    }),
  };
  const waits = [];
  const ctx = { waitUntil: (promise) => waits.push(promise) };
  const call = async (request, env = lobby.env) => {
    const response = await handleLobby(request, env, ctx, new URL(request.url));
    await Promise.all(waits.splice(0));
    return response;
  };
  return { lobby, reached, call, ctx };
};

const token = (claims = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return signJwt(SECRET, { sub: newAccount(), name: "Arkniem", role: "user", tv: 1, iat: now, exp: now + 1800, ...claims });
};

const socketRequest = (bearer, headers = {}) => new Request(`${BASE}/v1/lobby/ws`, {
  headers: {
    Upgrade: "websocket",
    "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
    "Sec-WebSocket-Version": "13",
    "CF-Connecting-IP": "203.0.113.7",
    ...(bearer === null ? {} : { "Sec-WebSocket-Protocol": `oh-lobby.v1, bearer.${bearer}` }),
    ...headers,
  },
});

const roomsRequest = (bearer, query = "", headers = {}) => new Request(`${BASE}/v1/lobby/rooms${query}`, {
  headers: { "CF-Connecting-IP": "203.0.113.7", ...(bearer === null ? {} : { Authorization: `Bearer ${bearer}` }), ...headers },
});

test("paths that are not the lobby's are left to the rest of the Worker", async () => {
  const { call } = worker();
  assert.equal(await call(new Request(`${BASE}/v1/accounts/me`)), null);
  assert.equal(await call(new Request(`${BASE}/v1/lobbyist`)), null);
  assert.equal((await call(new Request(`${BASE}/v1/lobby/elsewhere`))).status, 404);
});

test("with no session secret, accounts are off and so is the lobby (503)", async () => {
  const { call, reached } = worker({ env: { OH_SESSION_SECRET: "" } });
  for (const request of [socketRequest(await token()), roomsRequest(await token())]) {
    const response = await call(request);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "accounts-off");
  }
  assert.equal(reached.length, 0);
});

test("the socket needs a valid token: none, a forged one or an expired one is a 401, and the object is not woken", async () => {
  const { call, reached } = worker();
  const now = Math.floor(Date.now() / 1000);
  const forged = await signJwt("another-secret-".padEnd(48, "y"), { sub: newAccount(), name: "X", exp: now + 60 });
  const expired = await token({ exp: now - 1 });
  for (const bearer of [null, "", "not-a-token", forged, expired]) {
    const response = await call(socketRequest(bearer));
    assert.equal(response.status, 401, String(bearer).slice(0, 20));
    assert.equal((await response.json()).error, "unauthorized");
  }
  // The bearer only counts beside the lobby's protocol.
  const good = await token();
  assert.equal((await call(socketRequest(null, { "Sec-WebSocket-Protocol": `bearer.${good}` }))).status, 401);
  // Not an upgrade at all.
  assert.equal((await call(new Request(`${BASE}/v1/lobby/ws`, { headers: { "Sec-WebSocket-Protocol": `oh-lobby.v1, bearer.${good}` } }))).status, 426);
  assert.equal(reached.length, 0);
});

test("a token carrying a lobby ban in force is a 403 that says until when, why, and where to appeal", async () => {
  const { call, reached } = worker();
  const until = Math.floor(Date.now() / 1000) + 86_400;
  for (const request of [
    socketRequest(await token({ mb: until, mbr: "Harassment." })),
    roomsRequest(await token({ mb: until, mbr: "Harassment." })),
  ]) {
    const response = await call(request);
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.equal(body.error, "banned");
    assert.equal(body.until, until);
    assert.equal(body.reason, "Harassment.");
    assert.equal(body.appeal, APPEAL);
  }
  const forGood = await call(socketRequest(await token({ mb: PERMANENT })));
  assert.equal((await forGood.json()).until, PERMANENT);
  assert.equal(reached.length, 0);
  // A ban that has ended is no ban.
  const over = await call(socketRequest(await token({ mb: Math.floor(Date.now() / 1000) - 10, mbr: "Old." })));
  assert.equal(over.status, 101);
});

test("a good token opens the socket as its account: the object hears who it is, and nothing the client claimed", async () => {
  const { lobby, call, reached } = worker();
  const sub = newAccount();
  const mute = Math.floor(Date.now() / 1000) + 600;
  const bearer = await token({ sub, name: "Émilie du Châtelet 李", mm: mute });
  const response = await call(socketRequest(bearer, {
    "X-OH-Account": "a-forged-account",
    "x-oh-name": "Someone Else",
    "X-OH-Extra": "1",
    "X-OH-Address": "1.1.1.1",
  }));
  assert.equal(response.status, 101);
  assert.equal(response.headers.get("Sec-WebSocket-Protocol"), "oh-lobby.v1");
  assert.equal(reached.length, 1);
  assert.equal(reached[0].id, "global");
  const forwarded = reached[0].request.headers;
  assert.equal(forwarded.get("X-OH-Account"), sub);
  assert.equal(decodeURIComponent(forwarded.get("X-OH-Name")), "Émilie du Châtelet 李");
  assert.equal(forwarded.get("X-OH-Mute"), String(mute));
  assert.equal(forwarded.get("X-OH-Address"), "203.0.113.7");
  assert.equal(forwarded.get("X-OH-Extra"), null);
  assert.equal(forwarded.get("Upgrade"), "websocket");
  // The token goes no further than the Worker.
  assert.equal(forwarded.get("Sec-WebSocket-Protocol"), null);
  assert.ok(![...forwarded.values()].some((value) => value.includes(bearer)));

  // And the object took it so: the socket is that account's, muted, at that address.
  const saved = response.webSocket.server.deserializeAttachment();
  assert.equal(saved.a, sub);
  assert.equal(saved.n, "Émilie du Châtelet 李");
  assert.equal(saved.m, mute);
  assert.equal(saved.ip, "203.0.113.7");
  assert.equal(lobby.state.getWebSockets().length, 1);
});

test("with app origins configured, only the game's pages may open the socket", async () => {
  const { call } = worker({ vars: { OH_APP_ORIGINS: `${ORIGIN},http://localhost:*` } });
  const bearer = await token();
  assert.equal((await call(socketRequest(bearer, { Origin: "https://evil.example" }))).status, 403);
  assert.equal((await call(socketRequest(bearer))).status, 403);
  assert.equal((await call(socketRequest(bearer, { Origin: ORIGIN }))).status, 101);
  assert.equal((await call(socketRequest(await token(), { Origin: "http://localhost:5173" }))).status, 101);
});

test("a ban pushed while connected closes the socket the Worker opened; the push says what it did", async () => {
  const { lobby, call } = worker();
  const sub = newAccount();
  const response = await call(socketRequest(await token({ sub })));
  const until = Math.floor(lobby.clock.now() / 1000) + 3600;
  assert.deepEqual(await pushBan(lobby.env, { account: sub, until, reason: "Spam." }), { ok: true, closed: 1, rooms: 0 });
  await lobby.settle();
  const socket = response.webSocket;
  assert.equal(socket.closed.code, 4003);
  assert.equal(JSON.parse(socket.received.at(-1)).code, "banned");
  assert.deepEqual(await pushUnban(lobby.env, { account: sub }), { ok: true, lifted: true });
  // Without the binding, or with a bad request, the push says so and never throws.
  assert.deepEqual(await pushBan({}, { account: sub, until, reason: "" }), { ok: false, error: "no-lobby" });
  assert.equal((await pushBan(lobby.env, { account: "", until })).ok, false);
});

test("the listing needs a bearer token, checks its query before the object, and carries CORS for the game's pages", async () => {
  const { lobby, call, reached } = worker({ vars: { OH_APP_ORIGINS: ORIGIN } });
  await hostRoom(lobby);
  assert.equal((await call(roomsRequest(null))).status, 401);
  assert.equal((await call(roomsRequest("garbage"))).status, 401);
  const bad = await call(roomsRequest(await token(), "?fog=yes", { Origin: ORIGIN }));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).message, /fog must be true or false/);
  assert.equal(bad.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.equal(reached.length, 0);

  const response = await call(roomsRequest(await token(), "?fog=true", { Origin: ORIGIN }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.equal(response.headers.get("Cache-Control"), "private, max-age=5");
  const body = await response.json();
  assert.equal(body.t, "rooms");
  assert.equal(body.total, 1);
  assert.ok(body.rooms[0].host.id);
  // Another site's page gets the answer but no CORS header, so its browser keeps it from the page.
  const foreign = await call(roomsRequest(await token(), "?page=1", { Origin: "https://evil.example" }));
  assert.equal(foreign.status, 200);
  assert.equal(foreign.headers.get("Access-Control-Allow-Origin"), null);
  // The preflight.
  const preflight = await call(new Request(`${BASE}/v1/lobby/rooms`, { method: "OPTIONS", headers: { Origin: ORIGIN } }));
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  assert.equal((await call(new Request(`${BASE}/v1/lobby/rooms`, { method: "POST" }))).status, 405);
});

// A data centre's cache, for a Node without one: entries by URL, kept for
// the max-age their Cache-Control gives.
const fakeEdgeCache = () => {
  const entries = new Map();
  return {
    entries,
    async match(request) {
      const entry = entries.get(request.url);
      if (!entry || entry.expires <= Date.now()) return undefined;
      return new Response(entry.text, { headers: { "Content-Type": "application/json" } });
    },
    async put(request, response) {
      const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control") || "")?.[1] ?? 0);
      entries.set(request.url, { text: await response.text(), expires: Date.now() + maxAge * 1000 });
    },
  };
};

test("a listing is kept five seconds: the same question, however spelled, reaches the object once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { lobby, call, reached } = worker();
  await hostRoom(lobby, undefined, { name: "First" });
  const ask = async (query) => (await call(roomsRequest(await token(), query))).json();

  const first = await ask("?fog=true&page=0");
  assert.equal(reached.length, 1);
  assert.equal(new URL(reached[0].request.url).search, "?fog=true&page=0");
  // The same query in another order, with an empty search: the same copy.
  assert.deepEqual(await ask("?q=&page=0&fog=true"), first);
  assert.deepEqual(await ask("?fog=true"), first);
  assert.equal(reached.length, 1);
  // Another question is another trip.
  await ask("?fog=false");
  assert.equal(reached.length, 2);

  // A change in the lobby shows within five seconds.
  await hostRoom(lobby, undefined, { name: "Second" });
  assert.equal((await ask("?fog=true")).total, 1);
  t.mock.timers.tick(LISTING_TTL_MS);
  assert.equal((await ask("?fog=true")).total, 2);
  assert.equal(reached.length, 3);
});

test("without the isolate's copy, the data centre's cache answers; refusals are kept by neither", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const edge = fakeEdgeCache();
  globalThis.caches = { default: edge };
  t.after(() => {
    delete globalThis.caches;
  });
  const { lobby, call, reached } = worker({ limits: { listsAddressPerSecond: 0.001, listAddressBurst: 2 } });
  await hostRoom(lobby);
  const bearer = await token();
  const ask = (env, query = "") => call(roomsRequest(bearer, query), env);

  assert.equal((await ask(lobby.env)).status, 200);
  assert.equal(reached.length, 1);
  assert.equal(edge.entries.size, 1);
  const [cachedUrl] = edge.entries.keys();
  assert.equal(new URL(cachedUrl).origin, BASE);
  // Another isolate (another env object) has no copy of its own, but the
  // data centre does.
  const otherIsolate = { ...lobby.env };
  const fromEdge = await ask(otherIsolate);
  assert.equal(fromEdge.status, 200);
  assert.equal((await fromEdge.json()).total, 1);
  assert.equal(reached.length, 1);
  // Five seconds on, both copies are stale.
  t.mock.timers.tick(LISTING_TTL_MS);
  assert.equal((await ask(otherIsolate)).status, 200);
  assert.equal(reached.length, 2);

  // The object's refusal (this address has used its listing budget) is
  // passed on, and asked again next time rather than kept.
  const refused = await ask(lobby.env, "?page=3");
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("Retry-After"), "1");
  assert.equal((await ask(lobby.env, "?page=3")).status, 429);
  assert.equal(reached.length, 4);
  assert.ok(![...edge.entries.keys()].some((url) => url.includes("page=3")));
});

test("requests for the same page that arrive together share one trip to the object", async () => {
  const { lobby, call, reached } = worker();
  await hostRoom(lobby);
  const bearer = await token();
  const answers = await Promise.all(Array.from({ length: 5 }, () => call(roomsRequest(bearer, "?minOpen=1"))));
  assert.ok(answers.every((response) => response.status === 200));
  assert.equal(reached.length, 1);
});
