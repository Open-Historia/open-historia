/*! Open Historia — the public lobbies, from the game's side: one socket to the cloud's lobby © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Private games are found with an invite code, over public Nostr relays
// (signaling/nostr.js). Public games are found in a listing kept by the cloud
// (cloud/, a Cloudflare Worker and one Durable Object, the protocol of
// server-mp/README.md), and their WebRTC offers and answers pass through it.
// Only a signed-in account may list, host or join there, and an account banned
// from public lobbies may not (src/account/session.js).
//
// This file is the game's end of it:
//   - createLobbyConnection: one WebSocket to <cloud>/v1/lobby/ws, the access
//     token riding in its subprotocols (a browser cannot set headers on a
//     socket). It asks the account for a fresh token at every (re)connection,
//     comes back after a drop with a growing wait, and sends a literal "ping"
//     every 50 s or so while open, which the lobby answers "pong" without
//     waking (the Durable Object's auto-response): a hibernated socket costs
//     the free plan nothing, and the pong is how a silently dead network is
//     noticed here. Requests that have an answer go one at a time, because the
//     protocol's answers and errors carry no request id; offers and answers
//     go at once, and have no answer.
//   - lobbyHostChannel / lobbyJoinChannel: the `channelFactory` the session
//     code takes (session/host.js, session/client.js), so a public game uses
//     the very session a private one does, with the lobby in the relays' place.
//   - lobbyPeerFactory: with TURN on, each connection is relay-only and needs a
//     credential of its own before its offer or answer is made.
//   - createPublicHosting: the host's room in the listing, kept current.
//   - listPublicLobbies: the listing over HTTP, which the Worker keeps for a
//     few seconds at the edge, so browsing wakes nothing.
// A ban reaches an open socket at once ({ t: "error", code: "banned" }, then
// close 4003); it is said with its reason and end, and nothing is tried again.

import { accountSnapshot, cloudBaseUrl, getAccessToken } from "../../account/session.js";
import { createPeer } from "../transport/peer.js";
import { canonicalJson, signedRoomMessage } from "../publicRoom.js";
import { ACCOUNT_ID, ACCOUNT_NAME, FILTER_KEYS, checkListing, listingQuery } from "./publicServers.js";
import { HEX_ID, bool, int, json, list, literal, obj, safeParse, str, validate } from "../protocol/validate.js";

export const LOBBY_PROTOCOL = "oh-lobby.v1";

// The account, as the lobby needs it. Injected in tests.
const ACCOUNT = Object.freeze({ getAccessToken, cloudBaseUrl, accountSnapshot });

export const SIGNED_OUT = "Sign in to play in public lobbies.";
export const NOT_OFFERED = "Public lobbies are not offered by this version of the game.";

// A ban's end that means "for good": cloud/src/tokens.js PERMANENT
// (9999-12-31), which the client does not import (the cloud is its own package).
const FOR_GOOD = 253_402_300_799;

const oneLine = (value, max = 300) => String(value ?? "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

const nowSeconds = () => Math.floor(Date.now() / 1000);
const inForce = (until, at = nowSeconds()) => until === undefined || until === null || Number(until) > at;

// When a ban ends, in the player's own way of writing dates. `until` is unix
// seconds, as the token's `mb` claim and the lobby's error give it.
const banEnd = (until, { locale, timeZone } = {}) => {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(Number(until) * 1000));
  } catch {
    return new Date(Number(until) * 1000).toUTCString();
  }
};

// "You can't play in public lobbies until <date>: <reason>." or "… for good: <reason>."
export const banWords = ({ until, reason } = {}, options = {}) => {
  const why = oneLine(reason).replace(/[.\s]+$/, "");
  const end = Number(until);
  const when = until === undefined || until === null || !Number.isFinite(end) || end >= FOR_GOOD ? "for good" : `until ${banEnd(end, options)}`;
  return `You can't play in public lobbies ${when}${why ? `: ${why}` : ""}.`;
};

// Why this device may not use the public lobbies now, in words; "" when it may.
// Asked before hosting or joining publicly, so nothing is opened only to be
// refused (the lobby and the Worker refuse the same things again).
export const publicLobbyRefusal = ({ snapshot = accountSnapshot(), baseUrl = cloudBaseUrl(), ...dateOptions } = {}) => {
  if (!String(baseUrl || "")) return NOT_OFFERED;
  if (!snapshot?.signedIn) return SIGNED_OUT;
  if (snapshot.ban && inForce(snapshot.ban.until)) return banWords(snapshot.ban, dateOptions);
  return "";
};

export class LobbyError extends Error {
  constructor(code, message, detail = {}) {
    super(message || "The public lobbies refused that.");
    this.name = "LobbyError";
    this.code = String(code || "error");
    if (detail.until !== undefined) this.until = detail.until;
    if (detail.reason !== undefined) this.reason = detail.reason;
    if (detail.appeal !== undefined) this.appeal = detail.appeal;
  }
}

// What a hosting problem is told as, on the host's screen.
export const lobbyProblemWords = (error, options = {}) => {
  switch (error?.code) {
    case "banned": return banWords(error, options);
    case "signed-out": return SIGNED_OUT;
    case "off": return NOT_OFFERED;
    case "stale": return "The public lobbies refused this game because this computer's clock is wrong. Set the clock, then host again.";
    case "too-many-rooms": return "This account, or this network, already hosts as many public games as it may.";
    case "server-full": return "The public lobbies are full just now. Try again later.";
    case "room-taken":
    case "one-room": return "This game is already listed from another window or computer.";
    case "room-in-use": return "Taking the game's place in the public lobbies back after a lost connection…";
    case "disconnected":
    case "timeout":
    case "busy":
    case "rate-limited": return "The public lobbies cannot be reached just now. Trying again…";
    default: return "The public lobbies refused this game.";
  }
};

export const lobbySocketUrl = (baseUrl) => `${String(baseUrl).replace(/\/+$/, "").replace(/^http/, "ws")}/v1/lobby/ws`;
export const lobbyRoomsUrl = (baseUrl, query = "") => `${String(baseUrl).replace(/\/+$/, "")}/v1/lobby/rooms${query ? `?${query}` : ""}`;

// --- What the lobby sends --------------------------------------------------------
// Each message is checked against a closed schema like everything else that
// comes from another machine; only the fields read here are taken from it
// (pick), so a lobby that adds one later does not make every message unreadable.

const TURN_URL = /^(?:stuns?|turns?):[^\s]{1,250}$/;
const SIGNAL_FROM = str(32, { min: 4, pattern: /^(?:host|[0-9a-f]{32})$/ });
const UNTIL = { ...int(0, 2 ** 53), nullable: true };
const LOBBY_MESSAGES = {
  hosted: obj({ t: literal("hosted"), roomId: HEX_ID(16) }),
  unhosted: obj({ t: literal("unhosted"), roomId: HEX_ID(16) }),
  turn: obj({ t: literal("turn"), iceServers: list(json(3), 8), ttl: int(0, 30 * 86_400) }),
  signal: obj({
    t: literal("signal"), roomId: HEX_ID(16), from: SIGNAL_FROM, payload: json(8),
    account: obj({ id: ACCOUNT_ID, name: ACCOUNT_NAME, muted: bool() }),
  }, ["account"]),
  error: obj({
    t: literal("error"), code: str(40, { min: 1, pattern: /^[a-z0-9-]+$/ }), message: str(2000),
    until: UNTIL, reason: str(2000), appeal: str(2000),
  }, ["message", "until", "reason", "appeal"]),
};
const pick = (value, node) => {
  const out = {};
  for (const key of Object.keys(node.props)) {
    if (Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined && !(value[key] === null && !node.props[key].nullable)) out[key] = value[key];
  }
  return out;
};
const read = (type, value) => validate(LOBBY_MESSAGES[type], pick(value, LOBBY_MESSAGES[type]));

// ICE servers as RTCPeerConnection takes them, each URL a stun/turn one, or
// null when the list is not that.
const iceServersOf = (servers) => {
  const out = [];
  for (const server of servers) {
    if (!server || typeof server !== "object" || Array.isArray(server)) return null;
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (!urls.length || urls.length > 8 || !urls.every((url) => typeof url === "string" && TURN_URL.test(url))) return null;
    const entry = { urls: [...urls] };
    for (const key of ["username", "credential"]) {
      if (server[key] === undefined) continue;
      if (typeof server[key] !== "string" || server[key].length > 512) return null;
      entry[key] = server[key];
    }
    out.push(entry);
  }
  return out;
};

// Which errors can answer which request (server-mp/README.md "Errors"). The
// protocol's errors name no request, so an error goes to the request waiting
// for its answer when it is one that request can meet; one only a signal can
// meet goes to whoever listens for signal problems.
const REQUEST_CODES = Object.freeze({
  host: ["rate-limited", "stale", "invalid", "one-room", "room-taken", "room-in-use", "too-many-rooms", "server-full", "bad-signature", "busy", "not-eligible"],
  unhost: ["not-your-room", "invalid"],
  list: ["rate-limited", "invalid", "busy"],
  turn: ["not-eligible", "busy", "unknown-room", "own-room", "host-away", "rate-limited", "invalid"],
});
const SIGNAL_CODES = new Set(["wrong-payload", "bad-sdp", "unknown-room", "own-room", "host-away", "session-taken", "session-spent",
  "session-mismatch", "unknown-session", "no-offer", "not-host", "busy", "rate-limited"]);

// What a refused HTTP answer from the Worker says: banned (403 with the ban),
// a token it does not take (401), accounts off (503), or another status.
const refusalOf = async (response) => {
  if (response.ok) return null;
  let body = null;
  try {
    const parsed = safeParse(await response.text(), { maxLength: 8192, maxDepth: 4 });
    body = parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value) ? parsed.value : null;
  } catch {
    body = null;
  }
  if (response.status === 403 && body?.error === "banned") {
    const ban = validate(obj({ until: UNTIL, reason: str(2000), appeal: str(2000) }, ["until", "reason", "appeal"]), {
      ...(Number.isInteger(body.until) ? { until: body.until } : {}),
      ...(typeof body.reason === "string" ? { reason: body.reason } : {}),
      ...(typeof body.appeal === "string" ? { appeal: body.appeal } : {}),
    });
    return { code: "banned", ...(ban.ok ? ban.value : {}) };
  }
  if (response.status === 401) return { code: "signed-out" };
  if (response.status === 503 && body?.error === "accounts-off") return { code: "off" };
  return { code: "http", status: response.status };
};

// A fetch that gives up after `ms`, on the given timers (AbortSignal.timeout's
// timer is unref'd in Node, and is not the page's to clear).
const fetchWithin = async (fetchImpl, url, init, ms, timers) => {
  const controller = new AbortController();
  const timer = timers.setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    timers.clearTimeout(timer);
  }
};

// --- The connection ----------------------------------------------------------------

// One socket to the lobby, made at once and kept until close().
//   on("open", fn)      each time the socket opens (a host registers again then)
//   on("signal", fn)    { roomId, from, payload, account? } as the lobby passed it
//   on("problem", fn)   a LobbyError no request was waiting for (a signal refused)
//   on("status", fn)    status(): { state, code?, error?, ban? }, on each change
// state: connecting | open | waiting (between tries) | signed-out | banned | off | closed
export const createLobbyConnection = ({
  account = ACCOUNT,
  WebSocketImpl = globalThis.WebSocket,
  fetchImpl = (...args) => globalThis.fetch(...args),
  log = () => {},
  timers = globalThis,
  random = Math.random,
  pingIntervalMs = 50_000,
  // Less than the ping interval: a ping not answered by the next is a dead socket.
  pongTimeoutMs = 20_000,
  requestTimeoutMs = 15_000,
  reconnectDelaysMs = [1000, 2000, 5000, 10_000, 30_000],
  maxQueued = 64,
  dateOptions = {},
} = {}) => {
  const listeners = { open: new Set(), signal: new Set(), problem: new Set(), status: new Set() };
  const emit = (name, value) => {
    for (const listener of [...listeners[name]]) {
      try {
        listener(value);
      } catch (error) {
        log(`a lobby listener failed: ${error?.message || error}`);
      }
    }
  };

  let socket = null;
  let state = "connecting";
  let closed = false;
  // Why the connection ended for good (signed out, banned, not offered).
  let ended = null;
  let attempts = 0;
  // Each try to connect, so one overtaken by close() or a later try goes quiet.
  let generation = 0;
  let retryTimer = null;
  let pingTimer = null;
  let pongTimer = null;
  // Whether this run of failed upgrades has asked the Worker why (probe).
  let probed = false;
  // The lobby said TURN is off ({ iceServers: [], ttl: 0 }): no need to ask
  // again for each connection until the socket is made anew.
  let turnOff = false;
  const queue = [];
  let inFlight = null;

  const status = () => ({
    state,
    ...(ended ? { code: ended.code, error: ended.message } : {}),
    ...(ended?.code === "banned" ? { ban: { until: ended.until ?? null, reason: ended.reason ?? "", appeal: ended.appeal ?? "" } } : {}),
  });
  const setState = (next) => {
    if (state === next) return;
    state = next;
    emit("status", status());
  };
  const snapshot = () => {
    try {
      return account.accountSnapshot?.() ?? { signedIn: true, ban: null };
    } catch {
      return { signedIn: true, ban: null };
    }
  };
  const tokenNow = async () => {
    try {
      return String((await account.getAccessToken()) || "");
    } catch {
      return "";
    }
  };

  const detach = (ws) => {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
  };
  const stopPing = () => {
    timers.clearInterval(pingTimer);
    timers.clearTimeout(pongTimer);
    pingTimer = null;
    pongTimer = null;
  };

  const settle = (entry, error, value) => {
    timers.clearTimeout(entry.timer);
    if (error) entry.reject(error);
    else entry.resolve(value);
  };
  const failAll = (error) => {
    const waiting = [...(inFlight ? [inFlight] : []), ...queue.splice(0)];
    inFlight = null;
    for (const entry of waiting) settle(entry, error);
  };

  // Ended for good: nothing is tried again, and every request is told why.
  const finish = (error) => {
    ended = error;
    generation += 1;
    timers.clearTimeout(retryTimer);
    stopPing();
    const ws = socket;
    socket = null;
    detach(ws);
    try {
      ws?.close(1000);
    } catch {
      // already closed
    }
    failAll(error);
    setState({ banned: "banned", "signed-out": "signed-out", off: "off" }[error.code] ?? "closed");
  };
  const banned = (ban = {}) => {
    log("this account is banned from the public lobbies");
    finish(new LobbyError("banned", banWords(ban, dateOptions), {
      until: ban.until ?? null, reason: oneLine(ban.reason, 2000), appeal: oneLine(ban.appeal, 2000),
    }));
  };

  const pump = () => {
    if (inFlight || !socket || state !== "open") return;
    const next = queue.shift();
    if (!next) return;
    inFlight = next;
    try {
      socket.send(JSON.stringify(next.message));
    } catch {
      inFlight = null;
      settle(next, new LobbyError("disconnected", "The connection to the public lobbies was lost."));
      pump();
    }
  };

  const request = (type, message, expects) => new Promise((resolve, reject) => {
    if (closed) return reject(new LobbyError("closed", "The connection to the public lobbies is closed."));
    if (ended) return reject(ended);
    if (queue.length >= maxQueued) return reject(new LobbyError("busy", "Too much is waiting for the public lobbies."));
    const entry = { type, message, expects, resolve, reject };
    entry.timer = timers.setTimeout(() => {
      const at = queue.indexOf(entry);
      if (at >= 0) queue.splice(at, 1);
      if (inFlight === entry) inFlight = null;
      reject(new LobbyError("timeout", "The public lobbies did not answer in time."));
      pump();
    }, requestTimeoutMs);
    queue.push(entry);
    pump();
    return undefined;
  });

  // An answer of `type`, for the request waiting for one; a late one (its
  // request timed out) or one nobody asked for is dropped.
  const answer = (type, value) => {
    const entry = inFlight;
    if (!entry || entry.expects !== type) return;
    inFlight = null;
    if (value) settle(entry, null, value);
    else settle(entry, new LobbyError("unreadable", "The public lobbies answered something this version of the game cannot read."));
    pump();
  };

  const refused = (error) => {
    if (error.code === "banned") return banned(error);
    const entry = inFlight;
    const theirs = entry && (REQUEST_CODES[entry.type].includes(error.code) || !SIGNAL_CODES.has(error.code));
    const problem = new LobbyError(error.code, oneLine(error.message, 500));
    if (!theirs) return emit("problem", problem);
    inFlight = null;
    settle(entry, problem);
    pump();
    return undefined;
  };

  const receive = (data) => {
    if (typeof data !== "string") return undefined;
    if (data === "pong") {
      timers.clearTimeout(pongTimer);
      pongTimer = null;
      return undefined;
    }
    const parsed = safeParse(data, { maxLength: 512 * 1024, maxDepth: 16 });
    const value = parsed.ok ? parsed.value : null;
    if (!value || typeof value !== "object" || Array.isArray(value)) return log("the lobby sent something unreadable");
    switch (value.t) {
      case "signal": {
        const checked = read("signal", value);
        if (!checked.ok) return log(`the lobby passed a malformed signal (${checked.error})`);
        return emit("signal", checked.value);
      }
      case "rooms":
        return answer("rooms", checkListing(value));
      case "turn": {
        const checked = read("turn", value);
        const iceServers = checked.ok ? iceServersOf(checked.value.iceServers) : null;
        return answer("turn", iceServers ? { iceServers, ttl: checked.value.ttl } : null);
      }
      case "hosted":
      case "unhosted": {
        const checked = read(value.t, value);
        return answer(value.t, checked.ok ? { roomId: checked.value.roomId } : null);
      }
      case "error": {
        const checked = read("error", value);
        if (!checked.ok) return log(`the lobby sent a malformed error (${checked.error})`);
        return refused(checked.value);
      }
      default:
        return undefined;
    }
  };

  const scheduleReconnect = () => {
    if (closed || ended) return;
    const base = reconnectDelaysMs[Math.min(attempts, reconnectDelaysMs.length - 1)];
    attempts += 1;
    // Spread a little, so the sockets a lobby restart dropped do not all come back in the same instant.
    const delay = Math.round(base * (0.8 + 0.4 * random()));
    setState("waiting");
    timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(() => void connect(), delay);
  };

  // A socket that never opened was refused at the upgrade, or never reached
  // the Worker. A browser is told nothing of why, so the Worker is asked once
  // over HTTP, where it says so: a ban made since the token was, accounts off.
  const probe = async () => {
    const base = String(account.cloudBaseUrl?.() || "");
    const token = base ? await tokenNow() : "";
    if (!token || closed || ended) return false;
    try {
      const response = await fetchWithin(fetchImpl, lobbyRoomsUrl(base, "page=0"), { headers: { Authorization: `Bearer ${token}` }, credentials: "omit" }, requestTimeoutMs, timers);
      const why = await refusalOf(response);
      if (closed || ended || !why) return false;
      if (why.code === "banned") {
        banned(why);
        return true;
      }
      if (why.code === "off") {
        finish(new LobbyError("off", "Public lobbies are not open yet."));
        return true;
      }
      log(`the lobby refused the socket (${why.status ?? why.code})`);
    } catch {
      // unreachable: tried again as any drop is
    }
    return false;
  };

  const dropped = async (wasOpen, event) => {
    socket = null;
    stopPing();
    if (inFlight) {
      const entry = inFlight;
      inFlight = null;
      settle(entry, new LobbyError("disconnected", "The connection to the public lobbies was lost."));
    }
    if (closed || ended) return;
    log(`the lobby's socket closed (${event?.code ?? "no code"})`);
    if (!wasOpen && !probed) {
      probed = true;
      if (await probe()) return;
    }
    scheduleReconnect();
  };

  const silent = () => {
    const ws = socket;
    if (!ws) return;
    log("the lobby did not answer a ping: the socket is taken for dead");
    detach(ws);
    try {
      ws.close(4000);
    } catch {
      // already gone
    }
    void dropped(true, { code: 4000 });
  };
  const startPing = () => {
    stopPing();
    pingTimer = timers.setInterval(() => {
      if (!socket || state !== "open") return;
      try {
        socket.send("ping");
      } catch {
        return;
      }
      timers.clearTimeout(pongTimer);
      pongTimer = timers.setTimeout(silent, pongTimeoutMs);
    }, pingIntervalMs);
  };

  const connect = async () => {
    if (closed || ended) return;
    const mine = ++generation;
    setState("connecting");
    const base = String(account.cloudBaseUrl?.() || "");
    if (!base) return finish(new LobbyError("off", NOT_OFFERED));
    const token = await tokenNow();
    if (mine !== generation || closed || ended) return;
    const who = snapshot();
    if (!token) {
      if (!who?.signedIn) return finish(new LobbyError("signed-out", SIGNED_OUT));
      // Signed in, and the token could not be renewed just now (offline).
      log("the account's token could not be renewed: the lobby is tried again in a moment");
      return scheduleReconnect();
    }
    if (who?.ban && inForce(who.ban.until)) return banned(who.ban);
    let ws;
    try {
      ws = new WebSocketImpl(lobbySocketUrl(base), [LOBBY_PROTOCOL, `bearer.${token}`]);
    } catch (error) {
      log(`could not open the lobby's socket: ${error?.message || error}`);
      return scheduleReconnect();
    }
    socket = ws;
    let opened = false;
    ws.onopen = () => {
      if (socket !== ws) return;
      opened = true;
      attempts = 0;
      probed = false;
      turnOff = false;
      setState("open");
      startPing();
      pump();
      emit("open");
    };
    ws.onmessage = (event) => {
      if (socket === ws) receive(event?.data);
    };
    ws.onclose = (event) => {
      if (socket === ws) void dropped(opened, event);
    };
    ws.onerror = () => {
      // onclose follows, and does the rest
    };
    return undefined;
  };

  void connect();

  return {
    on(name, listener) {
      listeners[name].add(listener);
      return () => listeners[name].delete(listener);
    },
    status,

    // One page of the listing over this socket (listPublicLobbies asks over
    // HTTP, which the edge keeps a few seconds and which wakes nothing).
    list({ filters = {}, page = 0 } = {}) {
      const kept = {};
      for (const key of FILTER_KEYS) {
        const value = filters?.[key];
        if (value !== undefined && value !== null && value !== "") kept[key] = value;
      }
      return request("list", { t: "list", ...(Object.keys(kept).length ? { filters: kept } : {}), ...(page ? { page } : {}) }, "rooms");
    },
    // A `host` message (publicRoom.js signedRoomMessage): { roomId } once listed.
    host: (message) => request("host", message, "hosted"),
    unhost: (roomId) => request("unhost", { t: "unhost", roomId }, "unhosted"),
    // A TURN credential for one connection: a joiner names the room, a host does not.
    turn(roomId) {
      if (turnOff) return Promise.resolve({ iceServers: [], ttl: 0 });
      return request("turn", roomId ? { t: "turn", roomId } : { t: "turn" }, "turn").then((answered) => {
        if (!answered.iceServers.length && answered.ttl === 0) turnOff = true;
        return answered;
      });
    },
    // An offer to a room's host (to "host"), or the host's answer or deny to a
    // joiner's session. False when the socket is not open: offers are repeated
    // until answered, and a repeated offer has its answer sent again.
    signal({ roomId, to, payload }) {
      if (!socket || state !== "open") return false;
      try {
        socket.send(JSON.stringify({ t: "signal", roomId, to, payload }));
        return true;
      } catch {
        return false;
      }
    },
    // After signing in again: a connection that ended signed out (or with no
    // cloud set up) tries anew. A ban is not tried again.
    retry() {
      if (closed || state === "banned" || !ended) return;
      ended = null;
      attempts = 0;
      void connect();
    },
    close() {
      if (closed) return;
      closed = true;
      generation += 1;
      timers.clearTimeout(retryTimer);
      stopPing();
      const ws = socket;
      socket = null;
      detach(ws);
      try {
        ws?.close(1000);
      } catch {
        // already closed
      }
      failAll(new LobbyError("closed", "The connection to the public lobbies is closed."));
      setState("closed");
      for (const set of Object.values(listeners)) set.clear();
    },
  };
};

// --- The session's channels -----------------------------------------------------

// The host's: offers for its room come in with the account that sent them
// (session/host.js puts it on the player), answers and denies go back to the
// joiner's session. Beacons are not sent: a public room is found through the
// listing, which says what a beacon would (createPublicHosting). `roomId` may
// be a function, for a host that makes a new room (session rotate).
export const lobbyHostChannel = ({ lobby, roomId }) => ({ onPayload = () => {}, onStatus = () => {}, log = () => {} } = {}) => {
  const room = typeof roomId === "function" ? roomId : () => roomId;
  let closedHere = false;
  const offs = [
    lobby.on("signal", (message) => {
      if (message.roomId !== room() || message.from === "host") return;
      // The lobby ties a session to the socket whose offer opened it, by the
      // id the offer carries: one that names another is not that joiner's.
      if (message.payload?.session !== message.from) return log("the lobby passed an offer under another session's id");
      onPayload(message.payload, message.account ? { account: message.account } : {});
    }),
    lobby.on("status", () => onStatus()),
  ];
  return {
    publish(payload) {
      if (closedHere || (payload?.t !== "answer" && payload?.t !== "deny")) return 0;
      return lobby.signal({ roomId: room(), to: payload.session, payload }) ? 1 : 0;
    },
    close() {
      if (closedHere) return;
      closedHere = true;
      for (const off of offs) off();
    },
    status: () => ({ connected: lobby.status().state === "open" ? 1 : 0, total: 1 }),
  };
};

// A joiner's: its offers go to the room's host, and only the host's answers
// and denies come back. `onProblem` hears what the lobby refused (the room
// gone: "unknown-room") and an account that can no longer use the lobby
// (banned, signed out). With `closeLobby`, the lobby connection is the
// session's own and closes with it.
export const lobbyJoinChannel = ({ lobby, roomId, onProblem = () => {}, closeLobby = false }) => ({ onPayload = () => {} } = {}) => {
  let closedHere = false;
  const offs = [
    lobby.on("signal", (message) => {
      if (message.roomId === roomId && message.from === "host") onPayload(message.payload, {});
    }),
    lobby.on("problem", (error) => onProblem(error)),
    lobby.on("status", (status) => {
      if (["banned", "signed-out", "off"].includes(status.state)) onProblem(new LobbyError(status.code, status.error, status.ban ?? {}));
    }),
  ];
  return {
    publish(payload) {
      if (closedHere || payload?.t !== "offer") return 0;
      return lobby.signal({ roomId, to: "host", payload }) ? 1 : 0;
    },
    close() {
      if (closedHere) return;
      closedHere = true;
      for (const off of offs) off();
      if (closeLobby) lobby.close();
    },
    status: () => ({ connected: lobby.status().state === "open" ? 1 : 0, total: 1 }),
  };
};

// The session's `peerFactory` for a public room. Each connection asks the
// lobby for a TURN credential of its own just before it makes its offer (a
// joiner, naming the room) or its answer (the host, after every check of the
// offer has passed, so a refused offer costs no credential), and is then
// relay-only: neither end learns the other's address, and the lobby refuses
// an SDP with any other candidate. With TURN off the lobby says so
// ({ iceServers: [] }) and the connection is made as a private game's is.
// The session code is unchanged: it makes the peer at once and calls
// createOffer / answerOffer, which wait here for the credential.
export const lobbyPeerFactory = ({ lobby, roomId = null, peerFactory = (options) => createPeer(options), onProblem = () => {} }) => (options = {}) => {
  let real = null;
  let closedHere = false;
  const make = async () => {
    let credential;
    try {
      credential = await lobby.turn(roomId || undefined);
    } catch (error) {
      onProblem(error);
      throw error;
    }
    if (closedHere) throw new Error("The connection was closed before it was made.");
    real = peerFactory(credential.iceServers.length ? { ...options, iceServers: credential.iceServers, relayOnly: true } : options);
    return real;
  };
  return {
    createOffer: async () => (await make()).createOffer(),
    answerOffer: async (sdp) => (await make()).answerOffer(sdp),
    acceptAnswer: async (sdp) => {
      if (!real) throw new Error("No offer was made on this connection.");
      return real.acceptAnswer(sdp);
    },
    send: (frame) => real?.send(frame) ?? false,
    sendAll: (frames, sendOptions) => (real ? real.sendAll(frames, sendOptions) : Promise.resolve(false)),
    fingerprints: () => real?.fingerprints() ?? { local: "", remote: "" },
    get open() {
      return Boolean(real?.open);
    },
    close: () => {
      if (closedHere) return;
      closedHere = true;
      // As transport/peer.js's close: the session hears "closed here".
      if (real) real.close();
      else options.onClose?.("closed here");
    },
  };
};

// --- The host's room in the listing ----------------------------------------------

// Keeps a hosted game listed: registered when the socket opens (and again on
// every reopening, which takes the room back from its 30 s grace), sent again
// when it changes (refresh: a player came or went), a moment after the change
// so a lobby filling at once is one update, and taken down by stop(). A room
// with a new id (a new nonce) takes the old one down first: a socket hosts
// one room. `roomOf()`: the room as it stands (publicRoom.js publicRoomFrom).
// Every `host` message costs the lobby a signature check and a write, so one
// that would say nothing new is not sent.
export const createPublicHosting = ({
  lobby,
  identity,
  roomOf,
  now = () => Date.now(),
  timers = globalThis,
  log = () => {},
  onStatus = () => {},
  settleMs = 2000,
  retryDelaysMs = [2000, 5000, 15_000, 30_000, 60_000],
  dateOptions = {},
}) => {
  let stopped = false;
  let listedId = "";
  let roomId = "";
  let sentText = "";
  let lastTs = 0;
  let busy = false;
  let again = false;
  let settleTimer = null;
  let retryTimer = null;
  let attempts = 0;
  let problem = null;

  // { roomId, listed, state (the socket's), code?, error? }: plain JSON, for
  // the host's screen. The socket's own end (banned, signed out) comes first.
  const status = () => {
    const link = lobby.status();
    const trouble = link.error ? { code: link.code, error: link.error }
      : problem ? { code: problem.code, error: lobbyProblemWords(problem, dateOptions) } : {};
    return { roomId, listed: Boolean(listedId) && link.state === "open", state: link.state, ...trouble };
  };
  const report = () => onStatus(status());

  const retryLater = () => {
    timers.clearTimeout(retryTimer);
    const delay = retryDelaysMs[Math.min(attempts, retryDelaysMs.length - 1)];
    attempts += 1;
    retryTimer = timers.setTimeout(() => void register(), delay);
  };

  async function register() {
    if (stopped) return;
    if (busy) {
      again = true;
      return;
    }
    let room;
    try {
      room = roomOf();
    } catch (error) {
      problem = new LobbyError("invalid", String(error?.message || error));
      report();
      return;
    }
    if (!room) return;
    roomId = room.roomId;
    // What the lobby already holds is not sent again (a reopened socket
    // forgets what it held: sentText is emptied then).
    if (room.roomId === listedId && canonicalJson(room) === sentText) return;
    busy = true;
    try {
      if (listedId && listedId !== room.roomId) {
        const old = listedId;
        listedId = "";
        sentText = "";
        await lobby.unhost(old).catch((error) => log(`the old room could not be taken down: ${error?.message || error}`));
      }
      // Later than the last one the lobby took, whatever this clock did meanwhile.
      const ts = Math.max(Math.trunc(now()), lastTs + 1);
      lastTs = ts;
      await lobby.host(signedRoomMessage(identity, room, ts));
      if (stopped) {
        await lobby.unhost(room.roomId).catch(() => {});
        return;
      }
      if (!listedId) log("the game is listed in the public lobbies");
      listedId = room.roomId;
      sentText = canonicalJson(room);
      attempts = 0;
      problem = null;
    } catch (error) {
      const code = error?.code || "";
      // Gone with the socket: the next opening registers again.
      if (code === "disconnected" || code === "closed") return;
      problem = error instanceof LobbyError ? error : new LobbyError("error", String(error?.message || error));
      log(`the public lobbies refused the room: ${problem.code}`);
      // The old socket still holds the room on the lobby's side (it has not
      // seen it close yet), or the lobby is busy: asked again in a while. A
      // clock that is off is tried again too, in case it is set meanwhile.
      if (["room-in-use", "busy", "rate-limited", "timeout", "stale"].includes(code)) retryLater();
    } finally {
      busy = false;
      report();
      if (again && !stopped) {
        again = false;
        void register();
      }
    }
  }

  try {
    roomId = roomOf()?.roomId ?? "";
  } catch {
    roomId = "";
  }
  const offs = [
    lobby.on("open", () => {
      sentText = "";
      timers.clearTimeout(retryTimer);
      void register();
    }),
    lobby.on("status", () => report()),
  ];
  if (lobby.status().state === "open") void register();

  return {
    // The room may have changed: sent again in a moment, if it has.
    refresh() {
      if (stopped || settleTimer) return;
      let room;
      try {
        room = roomOf();
      } catch {
        return;
      }
      if (!room || (room.roomId === listedId && canonicalJson(room) === sentText)) return;
      settleTimer = timers.setTimeout(() => {
        settleTimer = null;
        void register();
      }, settleMs);
    },
    status,
    async stop() {
      if (stopped) return;
      stopped = true;
      timers.clearTimeout(settleTimer);
      timers.clearTimeout(retryTimer);
      for (const off of offs) off();
      const id = listedId;
      listedId = "";
      if (id) await lobby.unhost(id).catch(() => {});
      report();
    },
  };
};

// --- Browsing ----------------------------------------------------------------------

// One page of public lobbies, for a signed-in player: { rooms, total, page }
// with every row checked (signaling/publicServers.js), or { error, code } in
// words a player can act on (code: off | signed-out | banned | unreachable |
// refused | unreadable), with `ban` ({ until, reason, appeal }) when banned.
export const listPublicLobbies = async ({
  filters = {},
  page = 0,
  account = ACCOUNT,
  fetchImpl = (...args) => globalThis.fetch(...args),
  timeoutMs = 10_000,
  timers = globalThis,
  dateOptions = {},
} = {}) => {
  const base = String(account.cloudBaseUrl?.() || "");
  if (!base) return { error: NOT_OFFERED, code: "off" };
  const who = account.accountSnapshot?.() ?? { signedIn: false };
  if (!who.signedIn) return { error: SIGNED_OUT, code: "signed-out" };
  if (who.ban && inForce(who.ban.until)) return { error: banWords(who.ban, dateOptions), code: "banned", ban: who.ban };
  let token = "";
  try {
    token = String((await account.getAccessToken()) || "");
  } catch {
    token = "";
  }
  if (!token) return { error: "Your account could not be checked just now. Try again in a moment.", code: "unreachable" };
  try {
    const response = await fetchWithin(fetchImpl, lobbyRoomsUrl(base, listingQuery(filters, page)), { headers: { Authorization: `Bearer ${token}` }, credentials: "omit" }, timeoutMs, timers);
    const why = await refusalOf(response);
    if (why?.code === "banned") {
      const ban = { until: why.until ?? null, reason: why.reason ?? "", appeal: why.appeal ?? "" };
      return { error: banWords(ban, dateOptions), code: "banned", ban };
    }
    if (why?.code === "signed-out") return { error: "Your sign-in has run out. Sign in again to play in public lobbies.", code: "signed-out" };
    if (why?.code === "off") return { error: "Public lobbies are not open yet.", code: "off" };
    if (why) return { error: why.status === 429 ? "Too many listings were asked for. Wait a moment." : `The public lobbies answered ${why.status}.`, code: "refused" };
    const parsed = safeParse(await response.text(), { maxLength: 512 * 1024, maxDepth: 12 });
    const listing = parsed.ok ? checkListing(parsed.value) : null;
    return listing ?? { error: "The public lobbies' answer was not a listing.", code: "unreadable" };
  } catch (error) {
    return { error: error?.name === "AbortError" ? "The public lobbies did not answer." : "The public lobbies could not be reached.", code: "unreachable" };
  }
};
