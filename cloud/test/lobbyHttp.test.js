/*! Open Historia — tests for the lobby Durable Object's HTTP side © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyHttp.test.js
//
// GET /rooms (what the Worker's GET /v1/lobby/rooms asks on a miss) is the
// socket's listing, with the same filters spelled as a query string; a query
// that is not one is a 400; anything the object does not serve is a 404.
// (Ported from server-mp/test/http.test.js; the CORS and the bearer token are
// the Worker's, in lobbyRoutes.test.js.)

import test from "node:test";
import assert from "node:assert/strict";
import { listingQueryString, parseListingQuery } from "../src/lobby/schemas.js";
import { hostIdentity, hostRoom, manualClock, startLobby } from "./lobbyHelpers.js";

test("GET /rooms is the socket's listing, with the same filters", async () => {
  // A still clock, so both listings are taken at the same moment.
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { maxRoomsPerIp: 10 } });
  const foggy = (await hostRoom(lobby, hostIdentity(), { name: "Foggy Bottom", open: 2 })).room;
  const clear = (await hostRoom(lobby, hostIdentity(), { name: "Clear Skies", fog: false, cheats: "host", open: 7 })).room;
  await hostRoom(lobby, hostIdentity(), { visibility: "unlisted" });

  const all = await lobby.http("/rooms");
  assert.equal(all.status, 200);
  assert.match(all.headers.get("Content-Type"), /^application\/json/);
  const socketListing = await (await lobby.connect()).request({ t: "list" }, "rooms");
  assert.deepEqual(all.json, socketListing);
  assert.equal(all.json.total, 2);
  assert.deepEqual(all.json.rooms.map((room) => room.roomId), [foggy.roomId, clear.roomId]);

  const filtered = await lobby.http("/rooms?fog=false&cheats=host&minOpen=5&q=CLEAR&page=0");
  assert.deepEqual(filtered.json.rooms.map((room) => room.roomId), [clear.roomId]);
  assert.equal((await lobby.http("/rooms?fog=true")).json.rooms[0].roomId, foggy.roomId);
  assert.equal((await lobby.http("/rooms?page=1")).json.rooms.length, 0);
  assert.equal((await lobby.http("/rooms?language=en&password=false")).json.total, 2);
  assert.equal((await lobby.http(`/rooms?scenario=${encodeURIComponent("cold-war-1962")}`)).json.total, 2);
});

test("a listing query that is not one is a 400", async () => {
  const lobby = startLobby({ limits: { requestBurst: 100 } });
  for (const [query, why] of [
    ["fog=yes", /fog must be true or false/],
    ["fog=1", /fog must be true or false/],
    ["minOpen=-1", /minOpen must be a whole number/],
    ["minOpen=99", /outside 0\.\.64/],
    ["page=101", /outside 0\.\.100/],
    ["page=x", /page must be a whole number/],
    ["hostKey=abc", /unknown filter "hostKey"/],
    ["__proto__=1", /unknown filter "__proto__"/],
    ["fog=true&fog=false", /given more than once/],
    ["cheats=all", /not an allowed value/],
    ["language=english", /does not match its pattern/],
    [`q=${"x".repeat(61)}`, /longer than 60/],
    ["q=%00", /does not match its pattern/],
  ]) {
    const response = await lobby.http(`/rooms?${query}`);
    assert.equal(response.status, 400, query);
    assert.equal(response.json.error, "invalid");
    assert.match(response.json.message, why, query);
  }
});

test("everything else is a 404", async () => {
  const lobby = startLobby({ limits: { requestBurst: 100 } });
  for (const [method, path] of [
    ["GET", "/"], ["GET", "/api/rooms"], ["GET", "/rooms/"], ["GET", "/rooms/abc"], ["GET", "/.env"],
    ["POST", "/rooms"], ["GET", "/internal/ban"], ["GET", "/internal/unban"], ["PUT", "/internal/ban"],
  ]) {
    const response = await lobby.http(path, { method });
    assert.equal(response.status, 404, `${method} ${path}`);
    assert.equal(response.json.error, "not-found");
  }
});

test("one spelling per question: the Worker's cache key reads back to the same filters", () => {
  const spelled = [
    "fog=true&page=0", "page=0&fog=true", "q=&fog=true", "fog=true",
  ].map((query) => {
    const parsed = parseListingQuery(new URLSearchParams(query));
    assert.ok(parsed.ok, query);
    return listingQueryString(parsed.filters, parsed.page);
  });
  assert.deepEqual(new Set(spelled), new Set(["fog=true&page=0"]));
  const full = { scenario: "cold war", language: "pt-BR", version: "0.0.51-alpha", fog: false, cheats: "vote", payment: "cycle", password: true, minOpen: 3, q: "Berlin & Bonn" };
  const key = listingQueryString(full, 7);
  const back = parseListingQuery(new URLSearchParams(key));
  assert.deepEqual(back, { ok: true, filters: full, page: 7 });
});
