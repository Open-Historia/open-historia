/*! Open Historia — what a connection to the public lobby may ask for © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The lobby has two jobs: a listing of public games, and a meeting place
// where a player's WebRTC offer reaches a game's host and the host's answer
// comes back. It never sees a game. Once the two ends are connected (through
// the TURN relay when a TURN mode is on), everything goes between them,
// sealed with DTLS.
//
//   host     register or update this connection's room (signed by its host key)
//   unhost   take it down
//   list     one page of public rooms, filtered
//   signal   an offer to a room's host, or the host's answer or deny to one joiner
//   turn     short-lived TURN credentials for one connection: a host's, or a
//            joiner's for the room it is joining
//   ping     pong
//
// Who may do what:
//   - Every connection is an account's (the Worker let it in with a valid
//     access token), and the lobby says which: a listed room names the account
//     hosting it, and an offer reaches the host stamped with the joining
//     account, so either side can report the other by name.
//   - A room is changed only by the connection that registered it, only with
//     a fresh signature by the room's host key, and only under an id derived
//     from that key (rooms.js keeps the rest).
//   - An offer goes only to the room's host connection. An answer or a deny
//     goes only from it, only to the connection whose offer opened that
//     session, and only one per offer: a joiner cannot read another joiner's
//     answer, nobody but the host can send one, and the two cannot use the
//     relay as a pipe for anything but signaling.
//   - The lobby does not check the answer's signature. The joiner does,
//     against the host key it took from the listing. What that key is worth is
//     what the listing is worth: the lobby could list a room of its own and
//     answer as its host, but nobody else can take over a room that someone
//     else's key registered, or register one under its id.
//
// Ported from server-mp/src/lobby.js. The differences are the account stamp,
// the per-account room limit (rooms.js), async signature and TURN work
// (WebCrypto, Cloudflare's TURN API), and saveConn: whatever a connection
// must remember across the object's hibernation (its room, its sessions with
// their offer counts) is written back to its socket's attachment the moment
// it changes (LobbyDO.js). Sessions expire when they are next looked at, not
// on a sweep: there is no heartbeat to sweep with.
//
// Each handler returns (or resolves to) { reply } to send back, { error,
// strike } to refuse (strike: a correct client would never have sent it), or
// nothing.

import { inForce } from "../tokens.js";
import { createBucket } from "./bucket.js";
import { isFresh } from "./schemas.js";
import { sdpProblem } from "./sdp.js";
import { roomIdFor, verifyRoom } from "./signatures.js";
import { NO_TURN, cloudflareCredentials, coturnCredentials, turnModeOf } from "./turn.js";

const NOTHING = Object.freeze({});
const reply = (message) => ({ reply: message });
const refuse = (code, message, strike = false) => ({ error: { t: "error", code, message }, strike });

export const sessionKey = (roomId, session) => `${roomId}:${session}`;

// `tables` holds the per-address buckets the lobby shares with its HTTP side
// (listings) or keeps for this protocol alone (turnJoins). `deliver` sends to
// another connection and says whether it went; `saveConn` writes a
// connection's attachment; `fetch` is the Worker's, for Cloudflare TURN.
export const createLobby = ({ config, registry, now, timing, limits, deliver, saveConn, tables, fetch: fetchImpl }) => {
  const turnMode = turnModeOf(config.turn);
  const ttlSeconds = config.turn.ttlSeconds;
  // With a TURN mode on, every connection is relay-only, and SDPs are held to it.
  const relayOnly = turnMode !== "none";

  // A budget that grows with the room: a host needs one TURN credential per
  // player connection (and again for each renewal), and its joiners one each.
  // Twice the seats, and two more, every credential lifetime.
  const seatBudget = (record, name, at) => {
    const burst = 2 * record.data.seats + 2;
    const rate = burst / ttlSeconds;
    record[name] ??= { burst, bucket: createBucket({ rate, burst, at }) };
    if (record[name].burst !== burst) {
      record[name].bucket.resize(at, { rate, burst });
      record[name].burst = burst;
    }
    return record[name].bucket;
  };

  // A joiner's session is one entry, held in two places: on the room (session
  // → entry, for the host's answer to find) and on the joiner's connection (for
  // its cap, its attachment, and to clean up when it closes). Maps keep
  // insertion order, so the first entry of either is the oldest, which is the
  // one evicted. `offers` counts the offers the session has carried,
  // `credits` the ones the host has not yet answered or denied.
  const forgetSession = (conn, key) => {
    const entry = conn.sessions.get(key);
    if (!entry) return;
    conn.sessions.delete(key);
    const record = registry.get(entry.roomId);
    if (record?.sessions.get(entry.session) === entry) record.sessions.delete(entry.session);
  };

  const rememberSession = (conn, record, session, held, at) => {
    const entry = held ?? { conn, roomId: record.id, session, offers: 0, credits: 0, expires: 0 };
    entry.expires = at + timing.sessionTtlMs;
    record.sessions.delete(session);
    record.sessions.set(session, entry);
    while (record.sessions.size > limits.sessionsPerRoom) {
      const [oldest, evicted] = record.sessions.entries().next().value;
      record.sessions.delete(oldest);
      evicted.conn.sessions.delete(sessionKey(record.id, oldest));
      if (evicted.conn !== conn) saveConn(evicted.conn);
    }
    const key = sessionKey(record.id, session);
    conn.sessions.delete(key);
    conn.sessions.set(key, entry);
    while (conn.sessions.size > limits.sessionsPerConnection) forgetSession(conn, conn.sessions.keys().next().value);
    return entry;
  };

  // A room gone (unhosted, expired, its account banned): its joiners forget
  // their sessions in it, and its owner, if it still has one, hosts nothing.
  const dropRoom = (roomId) => {
    const record = registry.remove(roomId);
    if (!record) return null;
    for (const entry of record.sessions.values()) {
      if (entry.conn.sessions.get(sessionKey(roomId, entry.session)) !== entry) continue;
      entry.conn.sessions.delete(sessionKey(roomId, entry.session));
      saveConn(entry.conn);
    }
    record.sessions.clear();
    if (record.owner && record.owner.roomId === roomId) {
      record.owner.roomId = null;
      saveConn(record.owner);
    }
    return record;
  };

  // Checking a signature is the costliest thing a client can ask of the
  // lobby, so room messages have a budget of their own (a host updates its
  // room when a player comes or goes, not many times a second), and every
  // check that does not need the signature comes before it.
  const host = async (conn, { room, ts, sig }) => {
    const at = now();
    // A muted account may join a public game, not host one: a host's room
    // name is public, and in its own game its chat reaches everyone.
    if (inForce(conn.muted, Math.floor(at / 1000))) {
      return refuse("muted", "A muted account cannot host a public game while the mute lasts.");
    }
    conn.hostBucket ??= createBucket({ rate: limits.hostMessagesPerSecond, burst: limits.hostMessageBurst, at });
    if (!conn.hostBucket.take(at)) {
      return refuse("rate-limited", `Too many room updates: at most ${limits.hostMessagesPerSecond} a second.`, true);
    }
    if (!isFresh(ts, at)) {
      return refuse("stale", `ts is more than 5 minutes from the server's clock (${at}): check this device's clock.`);
    }
    if (room.open > room.seats) return refuse("invalid", "open is more than seats.", true);
    if (room.roomId !== await roomIdFor(room.hostKey, room.nonce)) {
      return refuse("invalid", "roomId is not the one derived from hostKey and nonce.", true);
    }
    if (conn.roomId !== null && conn.roomId !== room.roomId) {
      return refuse("one-room", "This connection already hosts a room: unhost it first.");
    }
    const request = { owner: conn, address: conn.address, account: { id: conn.account, name: conn.name }, room, ts };
    const refusal = registry.check(request);
    if (refusal) return refuse(refusal.code, refusal.message);
    if (!(await verifyRoom({ room, ts, sig }))) return refuse("bad-signature", "The room is not signed by its host key.", true);
    // Other messages may have been handled while the signature was checked:
    // the connection may be gone, or may host another room by now; register
    // decides again from what is true now.
    if (conn.closing) return NOTHING;
    if (conn.roomId !== null && conn.roomId !== room.roomId) {
      return refuse("one-room", "This connection already hosts a room: unhost it first.");
    }
    const result = registry.register(request);
    if (!result.ok) return refuse(result.code, result.message);
    if (conn.roomId !== room.roomId) {
      conn.roomId = room.roomId;
      saveConn(conn);
    }
    return reply({ t: "hosted", roomId: room.roomId });
  };

  const unhost = (conn, { roomId }) => {
    if (conn.roomId !== roomId) return refuse("not-your-room", "This connection does not host that room.");
    dropRoom(roomId);
    conn.roomId = null;
    saveConn(conn);
    return reply({ t: "unhosted", roomId });
  };

  // A joiner's offer, on its way to the host, stamped with the joining account.
  const offer = (conn, { roomId, payload }) => {
    if (payload.t !== "offer") return refuse("wrong-payload", "Only an offer goes to a host.", true);
    const problem = sdpProblem(payload.sdp, { relayOnly });
    if (problem) return refuse("bad-sdp", `The offer's SDP has ${problem}.`, true);
    const record = registry.get(roomId);
    if (!record) return refuse("unknown-room", "No room with that id is registered here.");
    if (record.owner === conn) return refuse("own-room", "A host cannot join its own room.");
    if (record.owner === null) return refuse("host-away", "The host is reconnecting: try again in a moment.");
    const at = now();
    const current = record.sessions.get(payload.session);
    const live = current && current.expires > at ? current : null;
    if (live && live.conn !== conn) return refuse("session-taken", "That session id belongs to another connection.");
    // A joiner repeats its offer until the host answers, a few times at most;
    // a session that goes on and on is a pipe, not a join.
    if (live && live.offers >= limits.offersPerSession) {
      return refuse("session-spent", `A session carries at most ${limits.offersPerSession} offers: start a new one.`, true);
    }
    // Three budgets, so that no one socket or address can use up a room: this
    // connection's offers into the room, its address's, and the room's as a
    // whole (the backstop against many addresses at once).
    let own = conn.offerBuckets.get(roomId);
    if (!own) {
      own = createBucket({ rate: limits.offersPerConnectionPerSecond, burst: limits.offerConnectionBurst, at });
      conn.offerBuckets.set(roomId, own);
    }
    record.offerAddresses ??= tables.offerAddresses();
    const fromAddress = record.offerAddresses.get(conn.address, at);
    record.offers ??= createBucket({ rate: limits.offersPerSecond, burst: limits.offerBurst, at });
    if (!own.ready(at)) {
      return refuse("rate-limited", `Too many offers into this room: one every ${1 / limits.offersPerConnectionPerSecond} seconds at most.`, true);
    }
    if (!fromAddress.ready(at)) return refuse("busy", "Too many offers into this room from this address: try again in a moment.");
    if (!record.offers.ready(at)) return refuse("busy", "The room is getting too many offers: try again in a moment.");
    own.take(at);
    fromAddress.take(at);
    record.offers.take(at);
    const entry = rememberSession(conn, record, payload.session, live, at);
    const account = { id: conn.account, name: conn.name, muted: inForce(conn.muted, Math.floor(at / 1000)) };
    if (!deliver(record.owner, { t: "signal", roomId, from: payload.session, payload, account })) {
      saveConn(conn);
      return refuse("busy", "The host is not keeping up: try again in a moment.");
    }
    entry.offers += 1;
    // One answer or deny may come back for each offer that went out.
    entry.credits += 1;
    saveConn(conn);
    return NOTHING;
  };

  // The host's answer or deny, on its way back to one joiner.
  const answer = (conn, { roomId, to, payload }) => {
    const record = registry.get(roomId);
    if (!record) return refuse("unknown-room", "No room with that id is registered here.");
    if (record.owner !== conn) return refuse("not-host", "Only the room's host connection can answer its joiners.");
    if (payload.t === "offer") return refuse("wrong-payload", "A host sends an answer or a deny.", true);
    if (payload.session !== to) return refuse("session-mismatch", "The payload is for another session.", true);
    if (payload.t === "answer") {
      const problem = sdpProblem(payload.sdp, { relayOnly });
      if (problem) return refuse("bad-sdp", `The answer's SDP has ${problem}.`, true);
    }
    const entry = record.sessions.get(to);
    if (!entry || entry.expires <= now()) return refuse("unknown-session", "No joiner is waiting on that session.");
    if (entry.credits < 1) return refuse("no-offer", "Every offer on that session has had its answer: one answer or deny per offer.", true);
    if (!deliver(entry.conn, { t: "signal", roomId, from: "host", payload })) {
      return refuse("busy", "That joiner is not keeping up.");
    }
    entry.credits -= 1;
    saveConn(entry.conn);
    return NOTHING;
  };

  const credentials = async (at) => {
    if (turnMode === "coturn") {
      return reply(await coturnCredentials({ secret: config.turn.secret, urls: config.turn.urls, ttlSeconds, now: at }));
    }
    const issued = await cloudflareCredentials({
      keyId: config.turn.cfKeyId, apiToken: config.turn.cfApiToken, ttlSeconds, fetch: fetchImpl,
    });
    return issued ? reply(issued) : refuse("busy", "The relay did not hand out credentials just now: try again in a moment.");
  };

  // TURN credentials cover one connection each, and they go only where a game
  // needs them, never to whoever asks:
  //   - a host, with no roomId, from the connection that hosts the room: one
  //     for each player connection it answers or renews, within a budget
  //     sized by its seats;
  //   - a joiner, naming the room it is joining, as long as that room has a
  //     host to answer: before its offer, since a relay-only offer must
  //     already hold its relay candidates. Limited per connection, per
  //     address, and per room (by its seats).
  // Every budget is spent before Cloudflare is asked, so a client cannot make
  // the lobby call Cloudflare's API faster than its budget allows. A
  // credential lasts OH_TURN_TTL_SECONDS. A connection that must outlive it
  // asks again the same way and restarts ICE with the new one.
  const turn = async (conn, { roomId }) => {
    if (turnMode === "none") return reply(NO_TURN);
    const at = now();
    if (roomId === undefined) {
      const record = conn.roomId === null ? null : registry.get(conn.roomId);
      if (!record || record.owner !== conn) {
        return refuse("not-eligible", "Credentials without a roomId are for the connection that hosts a room; a joiner names the room it is joining.");
      }
      if (!seatBudget(record, "hostTurn", at).take(at)) {
        return refuse("busy", "This room has had as many TURN credentials as its seats need for now: try again in a moment.");
      }
      return credentials(at);
    }
    const record = registry.get(roomId);
    if (!record) return refuse("unknown-room", "No room with that id is registered here.");
    if (record.owner === conn) return refuse("own-room", "A host asks for credentials without a roomId.");
    if (record.owner === null) return refuse("host-away", "The host is reconnecting: try again in a moment.");
    conn.turnBucket ??= createBucket({ rate: limits.turnPerSecond, burst: limits.turnBurst, at });
    const fromAddress = tables.turnJoins.get(conn.address, at);
    const forRoom = seatBudget(record, "joinerTurn", at);
    if (!conn.turnBucket.ready(at) || !fromAddress.ready(at)) {
      return refuse("rate-limited", "Too many TURN credentials asked for from here: try again in a moment.");
    }
    if (!forRoom.ready(at)) {
      return refuse("busy", "This room has handed out as many TURN credentials as its seats need for now: try again in a moment.");
    }
    conn.turnBucket.take(at);
    fromAddress.take(at);
    forRoom.take(at);
    return credentials(at);
  };

  // A page of the listing, as the cached text that goes out (rooms.js). A
  // page is up to fifty rooms, so asking for pages has a budget of its own,
  // per connection and per address (shared with GET /rooms).
  const list = (conn, { filters = {}, page = 0 }) => {
    const at = now();
    conn.listBucket ??= createBucket({ rate: limits.listsPerSecond, burst: limits.listBurst, at });
    const fromAddress = tables.listings.get(conn.address, at);
    if (!conn.listBucket.ready(at) || !fromAddress.ready(at)) {
      return refuse("rate-limited", `Too many listings asked for: at most ${limits.listsPerSecond} a second.`);
    }
    conn.listBucket.take(at);
    fromAddress.take(at);
    return reply(registry.listingText(filters, page));
  };

  const handlers = {
    host,
    unhost,
    list,
    signal: (conn, message) => (message.to === "host" ? offer(conn, message) : answer(conn, message)),
    turn,
    ping: (conn, { n }) => reply({ t: "pong", n }),
  };

  return {
    relayOnly,
    turnMode,

    // `message` is a validated CLIENT_MESSAGE, so its type is one of these.
    handle: async (conn, message) => handlers[message.t](conn, message),

    // A connection closed: its room starts its grace, and its sessions go.
    closed(conn) {
      if (conn.roomId !== null) {
        registry.release(conn, conn.roomId);
        conn.roomId = null;
      }
      for (const key of [...conn.sessions.keys()]) forgetSession(conn, key);
    },

    dropRoom,

    // The sessions a connection had when the object last slept, back on their
    // rooms: [roomId, session, expires, offers, credits] each, from every
    // connection's attachment. Put back oldest first, so the room's eviction
    // order is what it was. Expired ones, and ones for rooms gone since, stay
    // gone.
    adoptSessions(conns, at) {
      const entries = [];
      for (const conn of conns) {
        for (const [roomId, session, expires, offers, credits] of conn.savedSessions ?? []) {
          const record = registry.get(roomId);
          if (!record || expires <= at || record.owner === conn) continue;
          entries.push({ conn, roomId, session, offers, credits, expires });
        }
        delete conn.savedSessions;
      }
      entries.sort((a, b) => a.expires - b.expires);
      for (const entry of entries) {
        const record = registry.get(entry.roomId);
        const taken = record.sessions.get(entry.session);
        if (taken && taken.expires > entry.expires) continue;
        if (taken) taken.conn.sessions.delete(sessionKey(entry.roomId, entry.session));
        record.sessions.set(entry.session, entry);
        entry.conn.sessions.set(sessionKey(entry.roomId, entry.session), entry);
      }
    },

    // What a connection's attachment holds of its sessions: the live ones.
    savedSessionsOf(conn, at) {
      const saved = [];
      for (const entry of conn.sessions.values()) {
        if (entry.expires <= at || registry.get(entry.roomId)?.sessions.get(entry.session) !== entry) continue;
        saved.push([entry.roomId, entry.session, entry.expires, entry.offers, entry.credits]);
      }
      return saved;
    },
  };
};
