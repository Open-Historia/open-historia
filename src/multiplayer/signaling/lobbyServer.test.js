/*! Open Historia — the public lobbies, from the game's side: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/multiplayer/signaling/lobbyServer.test.js
//
// Against an in-memory lobby that speaks the protocol of server-mp/README.md
// as the cloud's Durable Object does (an account on every socket, the account
// stamped on each offer passed to a host, `host` on listing rows, bans), and
// the in-memory WebRTC of testing/fakeRtc.js. The game's own session code
// (session/host.js, session/client.js) runs unchanged over it: a public game
// is hosted, listed, found, joined with a TURN credential per connection, and
// the host knows which account each player is.

import test from "node:test";
import assert from "node:assert/strict";
import { sha256 } from "@noble/hashes/sha2.js";
import { toHex, utf8 } from "../bytes.js";
import { createIdentity, verifyFields } from "../identity.js";
import { createHostSession } from "../session/host.js";
import { createClientSession } from "../session/client.js";
import { createPeer } from "../transport/peer.js";
import { createFakeRtcNetwork } from "../testing/fakeRtc.js";
import { normalizeSettings } from "../host/settings.js";
import { canonicalJson, newRoomNonce, publicInviteFor, publicRoomFrom, roomIdFor, signedRoomMessage } from "../publicRoom.js";
import {
  LOBBY_PROTOCOL, NOT_OFFERED, SIGNED_OUT, banWords, createLobbyConnection, createPublicHosting, listPublicLobbies,
  lobbyHostChannel, lobbyJoinChannel, lobbyPeerFactory, lobbyProblemWords, publicLobbyRefusal,
} from "./lobbyServer.js";

const BASE = "https://cloud.test";
const VERSION = "18";
const SCENARIO = { id: "fault-lines", name: "Fault Lines", hash: "cd".repeat(32) };
const HOSTESS = { id: "ahost0000000000000000000001", name: "Hostess" };
const ANA = { id: "aana00000000000000000000001", name: "Ana" };
const BEN = { id: "aben00000000000000000000001", name: "Ben" };
const TOKENS = new Map([["token-host", HOSTESS], ["token-ana", ANA], ["token-ben", BEN]]);
const DAY = 86_400;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, ms = 20_000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await wait(5);
  }
  return check();
};
const later = (fn) => setTimeout(fn, 0);

// --- An in-memory lobby ----------------------------------------------------------

const createFakeLobby = ({ turn = "none" } = {}) => {
  const sockets = new Set();
  const rooms = new Map();
  const bans = new Map();
  const upgrades = [];
  const sent = [];
  const turnAsked = [];
  const fetched = [];
  let silent = false;
  let up = true;
  const credential = () => (turn === "relay"
    ? { iceServers: [{ urls: "stun:turn.test:3478" }, { urls: ["turn:turn.test:3478?transport=udp", "turns:turn.test:5349"], username: "900:abc", credential: "secret==" }], ttl: 900 }
    : { iceServers: [], ttl: 0 });
  const error = (socket, code, extra = {}) => socket.deliver({ t: "error", code, message: `refused: ${code}`, ...extra });
  const listingRow = (record) => ({ ...record.room, players: record.room.seats - record.room.open, ageSeconds: 3, host: { id: record.account.id, name: record.account.name } });
  const listing = () => {
    const found = [...rooms.values()].filter((record) => record.room.visibility === "public").map(listingRow);
    return { t: "rooms", rooms: found, total: found.length, page: 0 };
  };

  const handle = (socket, text) => {
    // A banned socket is closed at once: nothing it sent after counts.
    if (socket.banned) return;
    if (text === "ping") {
      if (!silent) socket.deliver("pong");
      return;
    }
    const message = JSON.parse(text);
    sent.push({ account: socket.account.id, message });
    switch (message.t) {
      case "host": {
        const { room, ts, sig } = message;
        if (roomIdFor(room.hostKey, room.nonce) !== room.roomId) return error(socket, "invalid");
        const digest = toHex(sha256(utf8(canonicalJson(room))));
        if (!verifyFields(room.hostKey, "room", [room.roomId, ts, digest], sig)) return error(socket, "bad-signature");
        if (socket.roomId && socket.roomId !== room.roomId) return error(socket, "one-room");
        const record = rooms.get(room.roomId);
        if (record?.owner && record.owner !== socket) return error(socket, "room-in-use");
        if (record && ts <= record.ts) return error(socket, "stale");
        rooms.set(room.roomId, { room, ts, owner: socket, account: socket.account, sessions: record?.sessions ?? new Map() });
        socket.roomId = room.roomId;
        return socket.deliver({ t: "hosted", roomId: room.roomId });
      }
      case "unhost":
        if (socket.roomId !== message.roomId) return error(socket, "not-your-room");
        rooms.delete(message.roomId);
        socket.roomId = null;
        return socket.deliver({ t: "unhosted", roomId: message.roomId });
      case "list":
        return socket.deliver(listing());
      case "turn": {
        turnAsked.push({ account: socket.account.id, roomId: message.roomId ?? null });
        if (message.roomId) {
          const record = rooms.get(message.roomId);
          if (!record) return error(socket, "unknown-room");
          if (!record.owner) return error(socket, "host-away");
        } else if (!socket.roomId) return error(socket, "not-eligible");
        return socket.deliver({ t: "turn", ...credential() });
      }
      case "signal": {
        const record = rooms.get(message.roomId);
        if (!record) return error(socket, "unknown-room");
        if (message.to === "host") {
          if (!record.owner) return error(socket, "host-away");
          record.sessions.set(message.payload.session, socket);
          return record.owner.deliver({
            t: "signal", roomId: message.roomId, from: message.payload.session, payload: message.payload,
            account: { id: socket.account.id, name: socket.account.name, muted: false },
          });
        }
        if (record.owner !== socket) return error(socket, "not-host");
        const joiner = record.sessions.get(message.to);
        if (!joiner) return error(socket, "unknown-session");
        return joiner.deliver({ t: "signal", roomId: message.roomId, from: "host", payload: message.payload });
      }
      default:
        return error(socket, "unknown-type");
    }
  };

  // The host's socket closed: its room keeps its place (the grace), with no host.
  const gone = (socket) => {
    sockets.delete(socket);
    for (const record of rooms.values()) if (record.owner === socket) record.owner = null;
  };

  class FakeLobbySocket {
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.readyState = 0;
      upgrades.push({ url, protocols });
      const bearer = String(protocols?.[1] ?? "").startsWith("bearer.") ? protocols[1].slice(7) : "";
      const account = TOKENS.get(bearer);
      later(() => {
        if (this.readyState !== 0) return;
        // A refused upgrade: the browser hears only that the socket closed.
        if (!up || !account || protocols?.[0] !== LOBBY_PROTOCOL || url !== "wss://cloud.test/v1/lobby/ws" || bans.has(account.id)) {
          this.readyState = 3;
          this.onclose?.({ code: 1006 });
          return;
        }
        this.account = account;
        this.readyState = 1;
        sockets.add(this);
        this.onopen?.({});
      });
    }

    send(text) {
      if (this.readyState !== 1) throw new Error("socket not open");
      later(() => {
        if (this.readyState === 1) handle(this, text);
      });
    }

    deliver(message) {
      later(() => {
        if (this.readyState === 1) this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
      });
    }

    close(code = 1000) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      gone(this);
      later(() => this.onclose?.({ code }));
    }
  }

  // The Worker's GET /v1/lobby/rooms, as fetch answers it.
  const fetchImpl = async (url, init = {}) => {
    fetched.push({ url, init });
    const bearer = String(init.headers?.Authorization ?? "").replace(/^Bearer /, "");
    const account = TOKENS.get(bearer);
    if (!account) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    if (bans.has(account.id)) return new Response(JSON.stringify({ error: "banned", ...bans.get(account.id) }), { status: 403 });
    return new Response(JSON.stringify(listing()), { status: 200 });
  };

  return {
    WebSocket: FakeLobbySocket,
    fetchImpl,
    rooms,
    sockets,
    upgrades,
    sent,
    turnAsked,
    fetched,
    socketsOf: (account) => [...sockets].filter((socket) => socket.account.id === account.id),
    // A moderator's ban, pushed while connected: said, then the socket closed (4003).
    ban(account, ban) {
      bans.set(account.id, ban);
      for (const socket of [...sockets]) {
        if (socket.account.id !== account.id) continue;
        socket.banned = true;
        for (const [id, record] of rooms) if (record.owner === socket) rooms.delete(id);
        later(() => {
          socket.onmessage?.({ data: JSON.stringify({ t: "error", code: "banned", message: "Banned.", ...ban }) });
          socket.close(4003);
        });
      }
    },
    // A network that drops: the socket is gone on both ends, without a word.
    drop(socket) {
      socket.readyState = 3;
      gone(socket);
      later(() => socket.onclose?.({ code: 1006 }));
    },
    // The 30 s grace run out.
    expire(roomId) {
      if (!rooms.get(roomId)?.owner) rooms.delete(roomId);
    },
    silence: (on = true) => { silent = on; },
    down: (on = true) => { up = !on; },
  };
};

// The account as session.js gives it, for one of TOKENS (or signed out).
const accountOf = (token, { ban = null, signedIn = Boolean(token), base = BASE } = {}) => {
  const asked = { tokens: 0 };
  return {
    asked,
    getAccessToken: async () => {
      asked.tokens += 1;
      return token;
    },
    cloudBaseUrl: () => base,
    accountSnapshot: () => ({ signedIn, id: TOKENS.get(token)?.id ?? "", name: TOKENS.get(token)?.name ?? "", ban }),
  };
};

// Every connection and session a test opens is closed when it ends.
const opened = [];
const track = (thing) => {
  opened.push(thing);
  return thing;
};
test.afterEach(async () => {
  for (const thing of opened.splice(0).reverse()) {
    try {
      if (typeof thing.stop === "function") await thing.stop();
      else if (typeof thing.leave === "function") thing.leave();
      else thing.close?.();
    } catch {
      // already closed
    }
  }
});

const connect = (lobby, token, options = {}) => track(createLobbyConnection({
  account: accountOf(token), WebSocketImpl: lobby.WebSocket, fetchImpl: lobby.fetchImpl,
  reconnectDelaysMs: [10, 20], random: () => 0.5, ...options,
}));

// --- The connection --------------------------------------------------------------

test("the socket carries the access token in its subprotocols, asks for a fresh one at each reconnection, and pings while open", async () => {
  const lobby = createFakeLobby();
  const account = accountOf("token-ana");
  const link = connect(lobby, "token-ana", { account, pingIntervalMs: 25 });
  assert.ok(await until(() => link.status().state === "open"));
  assert.deepEqual(lobby.upgrades[0], { url: "wss://cloud.test/v1/lobby/ws", protocols: ["oh-lobby.v1", "bearer.token-ana"] });
  // A literal "ping", which the lobby answers "pong" without waking.
  const [socket] = lobby.socketsOf(ANA);
  let pings = 0;
  const send = socket.send.bind(socket);
  socket.send = (text) => {
    if (text === "ping") pings += 1;
    send(text);
  };
  assert.ok(await until(() => pings >= 2));
  assert.equal(link.status().state, "open", "each ping was answered");

  lobby.drop(socket);
  assert.ok(await until(() => lobby.upgrades.length === 2 && link.status().state === "open"));
  assert.equal(account.asked.tokens, 2, "a new socket, a token asked for again");
});

test("a socket whose ping goes unanswered is taken for dead and made anew", async () => {
  const lobby = createFakeLobby();
  const link = connect(lobby, "token-ana", { pingIntervalMs: 30, pongTimeoutMs: 15 });
  assert.ok(await until(() => link.status().state === "open"));
  lobby.silence();
  assert.ok(await until(() => lobby.upgrades.length >= 2), "no pong: a new socket");
  lobby.silence(false);
  assert.ok(await until(() => link.status().state === "open"));
});

test("signed out, or no cloud in this build: no socket is opened, and whatever is asked is refused in words", async () => {
  const lobby = createFakeLobby();
  const out = connect(lobby, "", { account: accountOf("") });
  assert.ok(await until(() => out.status().state === "signed-out"));
  await assert.rejects(out.turn("0".repeat(32)), (error) => error.code === "signed-out" && error.message === SIGNED_OUT);
  const none = connect(lobby, "token-ana", { account: accountOf("token-ana", { base: "" }) });
  assert.ok(await until(() => none.status().state === "off"));
  await assert.rejects(none.host({}), (error) => error.message === NOT_OFFERED);
  assert.equal(lobby.upgrades.length, 0);
});

test("a ban pushed while connected ends the connection with its reason and end, and nothing is tried again", async () => {
  const lobby = createFakeLobby();
  const link = connect(lobby, "token-ana", { dateOptions: { locale: "en-US", timeZone: "UTC" } });
  const states = [];
  link.on("status", (status) => states.push(status));
  assert.ok(await until(() => link.status().state === "open"));
  const until2027 = Date.UTC(2027, 0, 15, 12, 0) / 1000;
  lobby.ban(ANA, { until: until2027, reason: "Harassing other players.", appeal: "appeals@openhistoria.test" });
  assert.ok(await until(() => link.status().state === "banned"));
  const status = link.status();
  assert.equal(status.error, "You can't play in public lobbies until January 15, 2027 at 12:00 PM: Harassing other players.");
  assert.deepEqual(status.ban, { until: until2027, reason: "Harassing other players.", appeal: "appeals@openhistoria.test" });
  await assert.rejects(link.turn(), (error) => error.code === "banned" && error.appeal === "appeals@openhistoria.test");
  await wait(80);
  assert.equal(lobby.upgrades.length, 1, "a banned account's socket is not made again");
  assert.equal(states.filter((entry) => entry.state === "banned").length, 1);
});

test("an upgrade the Worker refused is explained by asking it once over HTTP: a ban made since the token was", async () => {
  const lobby = createFakeLobby();
  lobby.ban(BEN, { until: 253_402_300_799, reason: "Cheating", appeal: "" });
  const link = connect(lobby, "token-ben");
  assert.ok(await until(() => link.status().state === "banned"));
  assert.equal(link.status().error, "You can't play in public lobbies for good: Cheating.");
  assert.equal(lobby.fetched.length, 1);
  assert.equal(lobby.fetched[0].url, "https://cloud.test/v1/lobby/rooms?page=0");
  assert.equal(lobby.fetched[0].init.headers.Authorization, "Bearer token-ben");
});

test("a lobby that cannot be reached is tried again, with a fresh token each time, until it can", async () => {
  const lobby = createFakeLobby();
  lobby.down();
  const account = accountOf("token-ana");
  const link = connect(lobby, "token-ana", { account });
  assert.ok(await until(() => lobby.upgrades.length >= 3));
  assert.notEqual(link.status().state, "open");
  lobby.down(false);
  assert.ok(await until(() => link.status().state === "open"));
  // Each socket asked for a token, and so did the one look over HTTP at why the first was refused.
  assert.equal(account.asked.tokens, lobby.upgrades.length + lobby.fetched.length);
  assert.equal(lobby.fetched.length, 1, "asked why once in a run of refusals, not at each");
});

test("requests go one at a time and each error reaches what it answers: a request, or a signal's problem listener", async () => {
  const lobby = createFakeLobby({ turn: "relay" });
  const link = connect(lobby, "token-ana");
  assert.ok(await until(() => link.status().state === "open"));
  const problems = [];
  link.on("problem", (error) => problems.push(error.code));
  // Two at once: the second waits for the first's answer.
  const [first, second] = await Promise.allSettled([link.turn("1".repeat(32)), link.list()]);
  assert.equal(first.status, "rejected");
  assert.equal(first.reason.code, "unknown-room");
  assert.equal(second.status, "fulfilled");
  assert.deepEqual(second.value, { rooms: [], total: 0, page: 0 });
  // An offer has no answer; a refusal of one goes to whoever listens for problems.
  assert.equal(link.signal({ roomId: "2".repeat(32), to: "host", payload: { t: "offer" } }), true);
  assert.ok(await until(() => problems.length === 1));
  assert.deepEqual(problems, ["unknown-room"]);
});

// --- A public game, end to end ------------------------------------------------------

const publicGame = async ({ seats = 4, password = "", turn = "relay" } = {}) => {
  const lobby = createFakeLobby({ turn });
  const rtc = createFakeRtcNetwork();
  const rtcPeer = (options) => createPeer({ ...options, RTCPeerConnectionImpl: rtc.RTCPeerConnection });
  const identity = createIdentity();
  const nonce = newRoomNonce();
  const settings = normalizeSettings({ name: "Baltic Crisis", seats, visibility: "public", password }).settings;
  const invite = publicInviteFor({ roomId: roomIdFor(identity.id, nonce), hostKey: identity.id, password });
  const hostLink = connect(lobby, "token-host");
  const joins = [];
  let hosting = null;
  const host = track(createHostSession({
    invite, host: identity, room: { name: settings.name, seats, version: VERSION },
    channelFactory: lobbyHostChannel({ lobby: hostLink, roomId: invite.roomId }),
    peerFactory: lobbyPeerFactory({ lobby: hostLink, peerFactory: rtcPeer }),
    onJoin: (player) => joins.push(player),
    onStatus: () => hosting?.refresh(),
    limits: { beaconIntervalMs: 50, pingIntervalMs: 100_000 },
  }));
  const seated = () => host.players().filter((player) => player.status === "connected").length;
  hosting = track(createPublicHosting({
    lobby: hostLink, identity, settleMs: 10, retryDelaysMs: [20],
    roomOf: () => publicRoomFrom({ hostKey: identity.id, nonce, settings, scenario: SCENARIO, open: seats - seated(), version: VERSION }),
  }));
  host.start();
  const join = (token, name, { row, typed = password } = {}) => {
    const link = connect(lobby, token);
    const states = [];
    const listed = row ?? [...lobby.rooms.values()][0].room;
    const client = track(createClientSession({
      token: publicInviteFor({ roomId: listed.roomId, hostKey: listed.hostKey, nonce: listed.nonce, password: typed }).token,
      device: createIdentity(), name, version: VERSION,
      channelFactory: lobbyJoinChannel({ lobby: link, roomId: listed.roomId, closeLobby: true }),
      peerFactory: lobbyPeerFactory({ lobby: link, roomId: listed.roomId, peerFactory: rtcPeer }),
      offerIntervalMs: 100, findTimeoutMs: 20_000,
      onState: (state, detail) => states.push({ state, ...detail }),
    }));
    client.connect();
    return { client, link, states };
  };
  return { lobby, rtc, identity, host, hosting, hostLink, joins, join, invite, nonce };
};

test("a public game is listed, found and joined through the lobby, each connection relay-only on its own credential, and the host knows each player's account", async () => {
  const game = await publicGame({ seats: 4 });
  assert.ok(await until(() => game.lobby.rooms.size === 1 && game.hosting.status().listed), "listed once the socket opened");
  assert.equal(game.hosting.status().roomId, game.invite.roomId);

  // Found as any signed-in player finds it: over HTTP, with the bearer token.
  const page = await listPublicLobbies({ account: accountOf("token-ana"), fetchImpl: game.lobby.fetchImpl, filters: { q: "baltic", fog: false } });
  assert.equal(page.rooms.length, 1);
  const [row] = page.rooms;
  assert.deepEqual(row.host, { id: HOSTESS.id, name: "Hostess" });
  assert.equal(row.open, 4);
  assert.equal(row.name, "Baltic Crisis");
  assert.equal(game.lobby.fetched.at(-1).url, "https://cloud.test/v1/lobby/rooms?q=baltic&fog=false");
  assert.equal(game.lobby.fetched.at(-1).init.headers.Authorization, "Bearer token-ana");

  const ana = game.join("token-ana", "Ana", { row });
  assert.ok(await until(() => ana.client.state === "connected"), JSON.stringify(ana.states.map((entry) => entry.state)));
  assert.deepEqual(game.joins[0].account, { id: ANA.id, name: "Ana", muted: false });
  assert.deepEqual(game.host.players()[0].account, { id: ANA.id, name: "Ana", muted: false });

  // One credential for the joiner's connection (before its offer) and one for
  // the host's (before its answer), and both connections relay-only on them.
  assert.deepEqual(game.lobby.turnAsked.map((entry) => entry.account).sort(), [ANA.id, HOSTESS.id].sort());
  assert.deepEqual(game.lobby.turnAsked.find((entry) => entry.account === ANA.id).roomId, row.roomId);
  const configs = [...game.rtc.connections.values()].map((connection) => connection.config);
  assert.equal(configs.length, 2);
  for (const config of configs) {
    assert.equal(config.iceTransportPolicy, "relay");
    assert.deepEqual(config.iceServers[1].urls, ["turn:turn.test:3478?transport=udp", "turns:turn.test:5349"]);
  }
  // No beacon went through the lobby: the listing says what a beacon would.
  assert.equal(game.lobby.sent.filter((entry) => entry.message.t === "signal" && entry.message.payload.t === "beacon").length, 0);
  // And the listing follows the seats.
  assert.ok(await until(() => [...game.lobby.rooms.values()][0].room.open === 3));
  const hosts = game.lobby.sent.filter((entry) => entry.message.t === "host");
  assert.equal(hosts.length, 2, "registered once, updated once for the player who came in");
});

test("TURN off: the lobby says so once, and connections are made as a private game's are", async () => {
  const game = await publicGame({ seats: 3, turn: "none" });
  assert.ok(await until(() => game.hosting.status().listed));
  const ana = game.join("token-ana", "Ana");
  assert.ok(await until(() => ana.client.state === "connected"));
  for (const connection of game.rtc.connections.values()) {
    assert.equal(connection.config.iceTransportPolicy, undefined);
    assert.ok(connection.config.iceServers[0].urls.some((url) => url.startsWith("stun:")), "the default STUN servers");
  }
  const ben = game.join("token-ben", "Ben");
  assert.ok(await until(() => ben.client.state === "connected"));
  assert.equal(game.lobby.turnAsked.filter((entry) => entry.account === HOSTESS.id).length, 1, "the host asked once, and was told TURN is off");
});

test("a password room lets in who has the password, and tells who has not that it is wrong", async () => {
  const game = await publicGame({ seats: 4, password: "open sesame" });
  assert.ok(await until(() => game.hosting.status().listed));
  const [record] = game.lobby.rooms.values();
  assert.equal(record.room.password, true);
  assert.equal(JSON.stringify(game.lobby.sent).includes("sesame"), false, "the lobby never sees the password");
  const wrong = game.join("token-ben", "Ben", { typed: "open sesamE" });
  assert.ok(await until(() => wrong.client.state === "rejected"));
  assert.equal(wrong.states.at(-1).reason, "bad-hello");
  const right = game.join("token-ana", "Ana", { typed: " open sesame " });
  assert.ok(await until(() => right.client.state === "connected"));
});

test("a host's dropped socket takes its room back from the grace; Stop takes it down", async () => {
  const game = await publicGame({ seats: 2 });
  assert.ok(await until(() => game.hosting.status().listed));
  const [socket] = game.lobby.socketsOf(HOSTESS);
  const firstTs = [...game.lobby.rooms.values()][0].ts;
  game.lobby.drop(socket);
  assert.ok(await until(() => [...game.lobby.rooms.values()][0]?.owner === null), "in its grace");
  assert.ok(await until(() => {
    const record = [...game.lobby.rooms.values()][0];
    return record?.owner && record.owner !== socket;
  }), "reclaimed by the new socket");
  assert.ok([...game.lobby.rooms.values()][0].ts > firstTs, "with a later ts");
  // A player can still join after it.
  const ana = game.join("token-ana", "Ana");
  assert.ok(await until(() => ana.client.state === "connected"));
  await game.hosting.stop();
  assert.equal(game.lobby.rooms.size, 0);
  assert.equal(game.hosting.status().listed, false);
});

test("a new room id takes the old room down first: a socket hosts one room", async () => {
  const lobby = createFakeLobby();
  const link = connect(lobby, "token-host");
  const identity = createIdentity();
  let nonce = newRoomNonce();
  const settings = normalizeSettings({ name: "Cold War" }).settings;
  const hosting = track(createPublicHosting({
    lobby: link, identity, settleMs: 5,
    roomOf: () => publicRoomFrom({ hostKey: identity.id, nonce, settings, scenario: SCENARIO, open: 2, version: VERSION }),
  }));
  assert.ok(await until(() => hosting.status().listed));
  const first = [...lobby.rooms.keys()][0];
  nonce = newRoomNonce();
  hosting.refresh();
  assert.ok(await until(() => lobby.rooms.size === 1 && [...lobby.rooms.keys()][0] !== first && hosting.status().listed));
  assert.deepEqual(lobby.sent.map((entry) => entry.message.t), ["host", "unhost", "host"]);
  // Nothing new: nothing sent.
  hosting.refresh();
  await wait(40);
  assert.equal(lobby.sent.length, 3);
});

test("a room the lobby refuses is said in words, and the host's next change tries again", async () => {
  const lobby = createFakeLobby();
  const link = connect(lobby, "token-host");
  const identity = createIdentity();
  const nonce = newRoomNonce();
  const settings = normalizeSettings({ name: "Cold War" }).settings;
  // Another socket already holds this room id (another window of the same host).
  const other = connect(lobby, "token-host");
  assert.ok(await until(() => other.status().state === "open"));
  const room = publicRoomFrom({ hostKey: identity.id, nonce, settings, scenario: SCENARIO, open: 2, version: VERSION });
  await other.host(signedRoomMessage(identity, room, Date.now() + 60_000));
  const statuses = [];
  const hosting = track(createPublicHosting({
    lobby: link, identity, settleMs: 5, retryDelaysMs: [30_000],
    roomOf: () => publicRoomFrom({ hostKey: identity.id, nonce, settings, scenario: SCENARIO, open: 2, version: VERSION }),
    onStatus: (status) => statuses.push(status),
  }));
  assert.ok(await until(() => statuses.some((status) => status.code === "room-in-use")));
  assert.equal(hosting.status().listed, false);
  assert.match(hosting.status().error, /taking the game's place/i);
});

test("a ban on the host's account takes its room down and is told to the host's screen", async () => {
  const game = await publicGame({ seats: 2 });
  assert.ok(await until(() => game.hosting.status().listed));
  game.lobby.ban(HOSTESS, { until: 253_402_300_799, reason: "Spam", appeal: "" });
  assert.ok(await until(() => game.hosting.status().state === "banned"));
  assert.equal(game.hosting.status().listed, false);
  assert.equal(game.hosting.status().error, "You can't play in public lobbies for good: Spam.");
  assert.equal(game.lobby.rooms.size, 0);
});

test("a joiner whose room is gone hears it at once; one banned meanwhile hears why", async () => {
  const game = await publicGame({ seats: 2 });
  assert.ok(await until(() => game.hosting.status().listed));
  const row = [...game.lobby.rooms.values()][0].room;
  await game.hosting.stop();
  const problems = [];
  const link = connect(game.lobby, "token-ana");
  const channel = lobbyJoinChannel({ lobby: link, roomId: row.roomId, onProblem: (error) => problems.push(error) })({});
  const peer = lobbyPeerFactory({ lobby: link, roomId: row.roomId, onProblem: (error) => problems.push(error) })({});
  await assert.rejects(peer.createOffer(), (error) => error.code === "unknown-room");
  assert.equal(problems[0].code, "unknown-room");
  assert.ok(await until(() => link.status().state === "open"));
  game.lobby.ban(ANA, { until: Math.floor(Date.now() / 1000) + DAY, reason: "Spam", appeal: "" });
  assert.ok(await until(() => problems.some((error) => error.code === "banned")));
  assert.match(problems.find((error) => error.code === "banned").message, /^You can't play in public lobbies until .+: Spam\.$/);
  channel.close();
});

// --- Browsing and the words --------------------------------------------------------

test("browsing the lobbies asks the account first, and says each refusal in words", async () => {
  const lobby = createFakeLobby();
  assert.deepEqual(await listPublicLobbies({ account: accountOf("", { signedIn: false }), fetchImpl: lobby.fetchImpl }), { error: SIGNED_OUT, code: "signed-out" });
  assert.deepEqual(await listPublicLobbies({ account: accountOf("token-ana", { base: "" }), fetchImpl: lobby.fetchImpl }), { error: NOT_OFFERED, code: "off" });
  const banned = await listPublicLobbies({ account: accountOf("token-ana", { ban: { until: 253_402_300_799, reason: "Spam", appeal: "x" } }), fetchImpl: lobby.fetchImpl });
  assert.equal(banned.code, "banned");
  assert.equal(banned.error, "You can't play in public lobbies for good: Spam.");
  assert.equal(lobby.fetched.length, 0, "nothing is asked of the cloud that it would refuse");
  // What the Worker says, said.
  const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });
  assert.equal((await listPublicLobbies({ account: accountOf("token-ana"), fetchImpl: answer(401, {}) })).code, "signed-out");
  const late = await listPublicLobbies({ account: accountOf("token-ana"), fetchImpl: answer(403, { error: "banned", until: 253_402_300_799, reason: "Cheating", appeal: "mods@test" }) });
  assert.deepEqual(late, { error: "You can't play in public lobbies for good: Cheating.", code: "banned", ban: { until: 253_402_300_799, reason: "Cheating", appeal: "mods@test" } });
  assert.equal((await listPublicLobbies({ account: accountOf("token-ana"), fetchImpl: answer(503, { error: "accounts-off" }) })).code, "off");
  assert.equal((await listPublicLobbies({ account: accountOf("token-ana"), fetchImpl: answer(200, { nope: true }) })).code, "unreadable");
  assert.equal((await listPublicLobbies({ account: accountOf("token-ana"), fetchImpl: async () => { throw new TypeError("offline"); } })).code, "unreachable");
});

test("a ban is told with its end and its reason, and an account may host or join only when signed in and not banned", () => {
  const options = { locale: "en-US", timeZone: "UTC" };
  assert.equal(banWords({ until: Date.UTC(2027, 2, 1, 9, 30) / 1000, reason: "Insults" }, options), "You can't play in public lobbies until March 1, 2027 at 9:30 AM: Insults.");
  assert.equal(banWords({ until: 253_402_300_799, reason: "Cheating." }, options), "You can't play in public lobbies for good: Cheating.");
  assert.equal(banWords({ until: 253_402_300_799, reason: "" }, options), "You can't play in public lobbies for good.");
  const soon = Math.floor(Date.now() / 1000) + DAY;
  assert.equal(publicLobbyRefusal({ snapshot: { signedIn: false }, baseUrl: BASE }), SIGNED_OUT);
  assert.equal(publicLobbyRefusal({ snapshot: { signedIn: true, ban: null }, baseUrl: "" }), NOT_OFFERED);
  assert.match(publicLobbyRefusal({ snapshot: { signedIn: true, ban: { until: soon, reason: "Spam" } }, baseUrl: BASE }), /^You can't play in public lobbies until .+: Spam\.$/);
  assert.equal(publicLobbyRefusal({ snapshot: { signedIn: true, ban: { until: 1000, reason: "Old" } }, baseUrl: BASE }), "", "a ban that has ended refuses nothing");
  assert.equal(publicLobbyRefusal({ snapshot: { signedIn: true, ban: null }, baseUrl: BASE }), "");
  assert.match(lobbyProblemWords({ code: "stale" }), /clock/);
  assert.match(lobbyProblemWords({ code: "something-new" }), /refused this game/);
});
