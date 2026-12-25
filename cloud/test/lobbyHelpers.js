/*! Open Historia — helpers for the public lobby's tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The lobby's Durable Object, constructed over the fake runtime
// (fakeDurableObject.js), and clients that talk to it the way a game would:
// an upgrade with the headers the Worker adds, then JSON text frames. Each
// send resolves once the object has handled the message (and any close it
// started has been answered, as a client would), so a reply is in the
// client's inbox when it does; nothing here waits on a timer.
//
// Room signatures are made here by hand with node:crypto, from the
// documented recipe ("oh-mp/v1/room", roomId, ts, sha256 of the canonical
// JSON; Ed25519 by the host key), not with the lobby's WebCrypto code, so a
// slip in the lobby's recipe fails the tests instead of agreeing with itself.

import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { LobbyDO } from "../src/lobby/LobbyDO.js";
import { canonicalJson } from "../src/lobby/signatures.js";
import { CLOSING, createFakeState, createSocketPair, installWorkersGlobals } from "./fakeDurableObject.js";

export const VERSION = "0.0.51-alpha";
export const SECRET = "lobby-test-secret-".padEnd(48, "x");
export const APPEAL = "appeals@openhistoria.example";
export const ADDRESS = "192.0.2.10";

// A clock the test moves by hand.
export const manualClock = (start = Date.now()) => {
  const clock = { at: start, now: () => clock.at, advance: (ms) => { clock.at += ms; } };
  return clock;
};

export const randomHex = (bytes) => randomBytes(bytes).toString("hex");
export const newAccount = () => `a${randomHex(12)}`;

// A client: what the far end of a socket has received, parsed, in `inbox`.
const wrap = (lobby, socket) => {
  const inbox = [];
  let seen = 0;
  // Everything received since the last look, parsed ("pong" stays text).
  const sync = () => {
    for (; seen < socket.received.length; seen += 1) {
      const data = socket.received[seen];
      inbox.push(typeof data === "string" && data.startsWith("{") ? JSON.parse(data) : data);
    }
  };
  const matcher = (match) => (typeof match === "string" ? (message) => message?.t === match : match ?? (() => true));
  const client = {
    socket,
    server: socket.server,
    get inbox() {
      sync();
      return inbox;
    },
    get closed() {
      return socket.closed;
    },
    // Resolves once the object has handled it.
    async send(message) {
      if (socket.closed) throw new Error("send on a closed socket");
      const data = typeof message === "string" || message instanceof ArrayBuffer ? message : JSON.stringify(message);
      const auto = lobby.state.autoResponse;
      if (auto && data === auto.request) {
        // Answered by the runtime: the object is not woken.
        lobby.autoResponses += 1;
        socket.receive(auto.response);
        return;
      }
      await lobby.object.webSocketMessage(socket.server, data);
      await lobby.settle();
    },
    // The first message received (and not yet taken) that matches, taken.
    next(match) {
      sync();
      const index = inbox.findIndex(matcher(match));
      if (index < 0) throw new Error(`no ${typeof match === "string" ? match : "matching"} message (inbox: ${JSON.stringify(inbox).slice(0, 300)})`);
      return inbox.splice(index, 1)[0];
    },
    // Send, then take the reply of that type, or an error.
    async request(message, type) {
      await client.send(message);
      return client.next((incoming) => incoming?.t === type || incoming?.t === "error");
    },
    // The next message received, or null.
    quiet() {
      sync();
      return inbox.shift() ?? null;
    },
    // The client closes: the runtime tells the object.
    async close(code = 1000, reason = "") {
      const server = socket.server;
      socket.closed = { code, reason, byClient: true };
      server.peerClosed = true;
      server.readyState = CLOSING;
      lobby.state.sockets.delete(server);
      await lobby.object.webSocketClose(server, code, reason, true);
    },
  };
  return client;
};

// A lobby over a fake runtime. `vars` are the Worker's settings; `limits`,
// `timing` and `fetch` go to the object as test hooks.
export const startLobby = ({ vars = {}, clock = manualClock(), limits, timing, fetch, env: extraEnv = {} } = {}) => {
  installWorkersGlobals();
  // A server with accounts on has both secrets (config.js accountsEnabled).
  const env = { OH_SESSION_SECRET: SECRET, OH_PEPPER: "lobby-test-pepper-".padEnd(48, "y"), OH_APPEAL_CONTACT: APPEAL, ...vars, ...extraEnv };
  const state = createFakeState();
  const hooks = {
    now: clock.now,
    limits,
    timing,
    fetch,
    socketPair: () => {
      const { client, server } = createSocketPair(state);
      return [client, server];
    },
    upgradeResponse: (webSocket, headers) => ({ status: 101, webSocket, headers: new Headers(headers) }),
  };
  const lobby = {
    env,
    state,
    storage: state.storage,
    clock,
    hooks,
    autoResponses: 0,
    object: new LobbyDO(state, env, hooks),
    // The runtime evicts the object; the next event builds a new one over the
    // same sockets and storage.
    hibernate() {
      lobby.object = new LobbyDO(state, env, hooks);
      return lobby.object;
    },
    // Closes the object started, answered by their clients.
    async settle() {
      while (state.serverCloses.length) {
        const { ws, code, reason } = state.serverCloses.shift();
        await lobby.object.webSocketClose(ws, code, reason, true);
      }
    },
    // Runs the alarm if it is due by the clock; whether it ran.
    async fireAlarm() {
      const due = state.storage.alarm;
      if (due === null || due > clock.now()) return false;
      state.storage.takeAlarm();
      await lobby.object.alarm();
      return true;
    },
    // An upgrade as the Worker forwards it. Rejects with { status } when it
    // is refused with an HTTP status.
    async connect({ account = newAccount(), name = "Arkniem", mute = 0, address = ADDRESS } = {}) {
      const headers = new Headers({
        Upgrade: "websocket",
        "X-OH-Account": account,
        "X-OH-Name": encodeURIComponent(name),
        "X-OH-Mute": String(mute),
        "X-OH-Address": address,
      });
      const response = await lobby.object.fetch(new Request("https://lobby.internal/ws", { headers }));
      if (response.status !== 101) {
        const body = await response.json().catch(() => null);
        throw Object.assign(new Error(`upgrade refused: ${response.status}`), { status: response.status, body });
      }
      const client = wrap(lobby, response.webSocket);
      client.account = account;
      client.name = name;
      client.response = response;
      return client;
    },
    // A request to the object's HTTP side, from `address`.
    async http(path, { method = "GET", address = ADDRESS, body } = {}) {
      const init = { method, headers: { "X-OH-Address": address } };
      if (body !== undefined) {
        init.body = typeof body === "string" ? body : JSON.stringify(body);
        init.headers["Content-Type"] = "application/json";
      }
      const response = await lobby.object.fetch(new Request(`https://lobby.internal${path}`, init));
      await lobby.settle();
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: response.status, headers: response.headers, text, json };
    },
    ban: (account, until, reason = "Spamming the lobby.") => lobby.http("/internal/ban", { method: "POST", body: { account, until, reason } }),
    unban: (account) => lobby.http("/internal/unban", { method: "POST", body: { account } }),
  };
  return lobby;
};

// A host key as the game has one: Ed25519, the public key as base64url.
export const hostIdentity = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const hostKey = publicKey.export({ format: "jwk" }).x;
  return { hostKey, privateKey };
};

// A room's id, from the recipe: the first 32 hex digits of the SHA-256 of
// "oh-mp/v1/room-id" \n hostKey \n nonce.
export const deriveRoomId = (hostKey, nonce) =>
  createHash("sha256").update(["oh-mp/v1/room-id", hostKey, nonce].join("\n"), "utf8").digest("hex").slice(0, 32);

export const makeRoom = (identity, overrides = {}) => {
  const hostKey = overrides.hostKey ?? identity.hostKey;
  const nonce = overrides.nonce ?? randomHex(16);
  return {
    roomId: deriveRoomId(hostKey, nonce),
    hostKey,
    nonce,
    name: "The Cold War, 1962",
    scenario: { id: "cold-war-1962", name: "Cold War", hash: "ab".repeat(32) },
    seats: 8,
    open: 6,
    round: { minutes: 30, readyThreshold: 0.66, countdownSeconds: 60 },
    payment: "host",
    fog: true,
    cheats: "off",
    language: "en",
    version: VERSION,
    password: false,
    visibility: "public",
    ...overrides,
  };
};

// The signature, from the recipe.
export const signRoom = (identity, room, ts) => {
  const digest = createHash("sha256").update(canonicalJson(room), "utf8").digest("hex");
  const message = Buffer.from(["oh-mp/v1/room", room.roomId, String(ts), digest].join("\n"), "utf8");
  return sign(null, message, identity.privateKey).toString("base64url");
};

export const hostMessage = (identity, room, ts = Date.now()) => ({ t: "host", v: 1, room, ts, sig: signRoom(identity, room, ts) });

// Register a room from a new connection; resolves with { client, room, identity }.
export const hostRoom = async (lobby, identity = hostIdentity(), overrides = {}, { ts = lobby.clock.now(), connect } = {}) => {
  const client = await lobby.connect(connect);
  const room = makeRoom(identity, overrides);
  const reply = await client.request(hostMessage(identity, room, ts), "hosted");
  if (reply.t !== "hosted") throw new Error(`could not host: ${JSON.stringify(reply)}`);
  return { client, room, identity };
};

// An SDP of the shape a browser writes, with the candidate lines given (none
// by default). RELAY is what a relay-only browser writes; the others are what
// the lobby refuses once TURN is on.
export const sdpWith = (...candidates) => [
  "v=0", "o=- 4611731400430051336 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
  ...candidates.map((candidate) => `a=candidate:${candidate}`),
  "a=ice-ufrag:x7Qf", "a=ice-pwd:0123456789abcdef01234567",
  "a=fingerprint:sha-256 AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89",
  "a=setup:actpass", "a=mid:0", "a=sctp-port:5000", "",
].join("\r\n");
export const CANDIDATES = Object.freeze({
  relay: "2361932024 1 udp 41885695 203.0.113.10 50000 typ relay raddr 0.0.0.0 rport 0 generation 0",
  relayNamingClient: "2361932024 1 udp 41885695 203.0.113.10 50000 typ relay raddr 198.51.100.7 rport 53211 generation 0",
  host: "1467250027 1 udp 2122260223 192.168.1.20 54321 typ host generation 0",
  srflx: "842163049 1 udp 1686052607 198.51.100.7 53211 typ srflx raddr 192.168.1.20 rport 54321 generation 0",
});
const SDP = sdpWith();

export const offerPayload = (session = randomHex(16), extra = {}) => ({
  t: "offer", v: 1, session, sdp: SDP, device: randomBytes(32).toString("base64url"),
  name: "Arkniem", version: VERSION, ts: Date.now(), sig: randomBytes(64).toString("base64url"), ...extra,
});

// The lobby does not check an answer's or a deny's signature (the joiner
// does), so any well-formed one will do here.
export const answerPayload = (session, extra = {}) => ({
  t: "answer", v: 1, session, sdp: SDP, ts: Date.now(), sig: randomBytes(64).toString("base64url"), ...extra,
});

export const denyPayload = (session, reason = "full") => ({
  t: "deny", v: 1, session, reason, ts: Date.now(), sig: randomBytes(64).toString("base64url"),
});

export const signal = (roomId, to, payload) => ({ t: "signal", roomId, to, payload });
